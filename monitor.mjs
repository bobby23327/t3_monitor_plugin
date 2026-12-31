// One read-only monitor per plugin host. No disk or network access.
import {agentRows,checkType,conflicts,createReview,gantt,trackWait,workingRoot} from './runs.mjs';
import {createFleet,dashboard} from './fleet.mjs';
import {commandIndex} from './queue-store.mjs';
const activeStates = new Set(['preparing','starting','running','waiting','pending']);
const blockedStates = new Set(['preparing','starting','queued','waiting','pending']);
const live = s => activeStates.has(s);
const stamp = t => t == null ? NaN : typeof t === 'number' ? t : t.epochMilliseconds ?? Date.parse(t);
const num = Number.isFinite;
const tools = new Set(['command_execution','file_change','dynamic_tool','web_search','file_search']);
// Retain only this monitor's current message. A replacement can be longer
// than its predecessor, so verify the prefix before counting just the suffix.
function estimate(item,cache) {
  const text=item.text, id=item.id??item.messageId??item.ordinal;
  const old=cache.text;
  if(old?.id===id&&old?.text===text)return old.value;
  const append=old&&id===old.id&&text.length>=old.text.length&&text.slice(0,old.text.length)===old.text;
  if(old&&!append)cache.reset=true;
  let units=append?old.units:0, offset=append?old.text.length:0;
  // A stream chunk can end in the middle of a UTF-16 surrogate pair.
  if(offset&&text.charCodeAt(offset-1)>=0xd800&&text.charCodeAt(offset-1)<=0xdbff){
    offset--;
    units-=.88;
  }
  for(let i=offset;i<text.length;i++){
    const cp=text.codePointAt(i);
    if(cp>0xffff)i++;
    units += cp < 128 ? .27 : cp >= 0x1f000 ? 2 : cp >= 0x3000 ? .88 : .5;
  }
  const value={id,units};
  cache.text={id,text,units,value};
  return value;
}
function timeInTools(items,now) {
  let end=0, elapsed=0, running=false, settled=true;
  for(const t of items){
    const done=t.completedAt!=null;
    const start=stamp(t.startedAt), stop=done?stamp(t.completedAt):live(t.status)?now:NaN;
    if(!num(start)||!num(stop))continue;
    if(!done)settled=false;
    if(!done&&start<=now)running=true;
    elapsed+=Math.max(0,stop-Math.max(start,end));
    end=Math.max(stop,end);
  }
  return {elapsed,running,settled};
}
// Codex exposes tokenUsage.last for one request, not a rolling counter.
// Keep the next interval boundary separate from the last valid reading.
function observeUsage(previous,turn,boundary) {
  if(!turn?.id || turn.nativeTurnRef?.driver!=='codex') return null;
  const prior=previous?.id===turn.id?previous:null;
  const usage=turn.tokenUsage;
  const started=stamp(turn.startedAt);
  if(!usage){
    const anchor=num(boundary)&&(!num(started)||boundary>started)?boundary:started;
    return prior??{id:turn.id,anchor};
  }
  const at=stamp(usage.updatedAt);
  if(!num(at)||at<=started) return prior;
  if(prior?.at>at||prior?.sample?.at===at) return prior;
  // Never assign an old snapshot's last call the duration of the entire turn.
  const from=prior?.at===at?prior.from:prior?.at??prior?.anchor;
  const output=usage.outputTokens, reasoning=usage.reasoningOutputTokens;
  const valid=num(from)&&at>from&&Number.isSafeInteger(output)&&output>0&&
    Number.isSafeInteger(reasoning)&&reasoning>=0&&reasoning<=output;
  return {id:turn.id,at,from,sample:valid?{from,at,output,reasoning}:prior?.sample};
}

const pauseLimit=64;
function appendPause(timing,now){
  const {pauses}=timing;
  if(pauses.length===pauseLimit){
    const old=pauses.shift();
    const past=timing.folded;
    timing.folded={start:past?.start??old.startedAt,end:old.completedAt,
      ms:(past?.ms??0)+Math.max(0,old.completedAt-old.startedAt)};
  }
  pauses.push({startedAt:now,status:'waiting'});
}

// A projection can reconnect with the same run, turn and last usage report.
// Record request identity before consuming that report as a new boundary.
function observeReport(e,p,clock){
  const run=p&&currentRun(p.runs), turn=p?.providerTurns.at(-1);
  const driver=turn?.nativeTurnRef?.driver;
  const requested=run?.modelSelection?.model??p?.thread.modelSelection?.model;
  const model=turn?.model??requested;
  const provider=run?.providerThreadId??p?.thread.activeProviderThreadId??turn?.providerThreadId;
  const attempt=run?.activeAttemptId??turn?.runAttemptId;
  const old=e.request;
  if(!old||old.run!==run?.id||old.turn!==turn?.id||old.attempt!==attempt||old.model!==model||
    old.requested!==requested||old.provider!==provider||old.driver!==driver||old.connGen!==e.connGen){
    const boundary=turn?.id&&turn.id===e.lastObservedTurn?clock.Date.now():undefined;
    e.request={run:run?.id,turn:turn?.id,attempt,model,requested,provider,driver,connGen:e.connGen,boundary};
    e.report=null;
    e.timing=null;
    e.reportedReading=null;
    clearReading(e);
  }
  if(!turn?.id||driver!=='codex'||turn.runAttemptId!=null&&attempt!==turn.runAttemptId)return;
  e.lastObservedTurn=turn.id;
  const t=e.timing??={pauses:[],version:0};
  const blocked=!!(e.blocked||blockedStates.has(run?.status)||turn.status==='pending'||turn.status==='waiting');
  const ended=!!(run&&!live(run.status)&&run.status!=='queued'||turn.status&&!live(turn.status));
  if(blocked!==t.blocked||ended!==t.ended||t.runEnd!==run?.completedAt||t.turnEnd!==turn.completedAt){
    const now=clock.Date.now();
    const runEnd=stamp(run?.completedAt),turnEnd=stamp(turn.completedAt);
    const stop=Math.min(num(runEnd)?runEnd:Infinity,num(turnEnd)?turnEnd:Infinity);
    t.stop=num(stop)?stop:ended?t.stop??now:undefined;
    if(t.blocked&&!blocked){
      const last=t.pauses.at(-1);
      if(last)last.completedAt=now;
    }
    if(blocked&&!t.blocked)appendPause(t,now);
    t.runEnd=run?.completedAt;t.turnEnd=turn.completedAt;
    t.blocked=blocked;t.ended=ended;t.version++;
  }
  const prior=e.report;
  e.report=observeUsage(prior,turn,e.request.boundary);
  if(e.report!==prior){
    const from=e.report?.sample?.from??e.report?.from;
    while(t.pauses.length&&t.pauses[0].completedAt<=from)t.pauses.shift();
    if(t.folded?.end<=from)t.folded=null;
    if(e.report?.sample&&e.report.sample!==prior?.sample)e.signalAt=clock.Date.now();
  }
}

function mergeRanges(ranges) {
  ranges.sort((a,b)=>a[0]-b[0]);
  let size=0;
  for(const range of ranges){
    const last=ranges[size-1];
    if(last&&range[0]<=last[1])last[1]=Math.max(last[1],range[1]);
    else ranges[size++]=range;
  }
  ranges.length=size;
  return ranges;
}

function reportedSpeed(turn,report,events,timing) {
  if(!report?.sample||turn?.id!==report.id)return null;
  const {from,at,output,reasoning}=report.sample;
  const until=Math.min(at,timing?.stop??Infinity);
  if(until<=from)return null;

  const waits=[],toolSpans=[];
  function add(ranges,start,stop) {
    start=Math.max(from,start);
    stop=Math.min(until,stop);
    if(start<stop)ranges.push([start,stop]);
  }
  for(const t of timing?.pauses??[])add(waits,t.startedAt,t.completedAt??until);
  for(const t of events.calls){
    if(t.providerTurnId!=null&&t.providerTurnId!==turn.id||t.toolNonExecutionKind||t.delivery==='async')continue;
    // An open tool at the report boundary does not establish how
    // long this request had to wait for its result.
    add(toolSpans,stamp(t.startedAt),stamp(t.completedAt));
  }
  for(const t of events.pauses){
    if(t.providerTurnId!=null&&t.providerTurnId!==turn.id)continue;
    add(waits,stamp(t.startedAt),t.completedAt==null&&live(t.status)?until:stamp(t.completedAt));
  }

  const folded=timing?.folded, oldStart=Math.max(from,folded?.start),oldEnd=Math.min(until,folded?.end);
  const truncated=oldStart<oldEnd;
  // Old pauses retain their total. When clipping or merging that prefix,
  // count only time we can still attribute without double counting.
  const foldedMs=truncated?Math.max(0,folded.ms-(oldStart-folded.start)-(folded.end-oldEnd)):0;
  const generation=[];
  if(toolSpans.length){
    for(const text of events.generation){
      if(text.turn!=null&&text.turn!==turn.id)continue;
      add(generation,num(text.start)?text.start:text.live?from:NaN,text.live?until:text.end);
    }
  }
  if(truncated)generation.push([oldStart,oldEnd]);
  mergeRanges(generation);
  let g=0;
  for(const [start,stop] of mergeRanges(toolSpans)){
    let cursor=start;
    while(g<generation.length&&generation[g][1]<=start)g++;
    for(let i=g;i<generation.length&&generation[i][0]<stop;i++){
      const [a,b]=generation[i];
      if(cursor<a)waits.push([cursor,a]);
      cursor=Math.max(cursor,b);
      if(cursor>=stop)break;
    }
    if(cursor<stop)waits.push([cursor,stop]);
  }
  let waitMs=at-until+foldedMs;
  for(const [start,stop] of mergeRanges(waits)){
    const overlap=truncated?Math.max(0,Math.min(stop,oldEnd)-Math.max(start,oldStart)):0;
    waitMs+=stop-start-overlap;
  }
  const ms=at-from-waitMs;
  if(ms<=0)return null;
  return {from,at,ms,waitMs,output,reasoning,rate:output*1000/ms,...(truncated?{waitTruncated:true}:{})};
}
function currentRun(runs) {
  let latest, queued;
  for(let i=runs.length-1;i>=0;i--) {
    const r=runs[i];
    if(live(r.status)) return r;
    if(r.status==='queued') queued??=r;
    else if(r.status!=='rolled_back') latest??=r;
  }
  return latest??queued;
}
const tokenKeys=['inputTokens','cachedInputTokens','outputTokens','reasoningTokens'];
function turnUsage(turns,cache) {
  const tail=turns.at(-1);
  const count=Math.max(0,turns.length-1);
  let history=cache.usageHistory;
  if(!history||count<history.count||history.turns!==turns&&prefixLength(history.turns,turns,history.count)!==history.count){
    history=cache.usageHistory={count:0,complete:true,sums:[0,0,0,0]};
  }
  for(let i=history.count;i<count;i++){
    const t=turns[i],usage=t.turnTokenUsage;
    if(usage?.usageStatus!=='complete')history.complete=false;
    for(let k=0;k<tokenKeys.length;k++){
      const n=usage?.[tokenKeys[k]];
      history.sums[k]=num(n)&&num(history.sums[k])?history.sums[k]+n:null;
    }
    if(t.tokenUsage)history.last=t;
  }
  history.count=count;
  history.turns=turns;
  const last=tail?.tokenUsage??history.last?.tokenUsage;
  const usage=tail?.turnTokenUsage;
  const full=history.complete&&usage?.usageStatus==='complete';
  if(!full)return {last,full,u:last};
  function sum(k){
    const n=usage[tokenKeys[k]];
    return num(n)&&num(history.sums[k])?history.sums[k]+n:null;
  }
  return {last,full,u:{inputTokens:sum(0),cachedInputTokens:sum(1),outputTokens:sum(2),reasoningTokens:sum(3)}};
}

export function checkCommand(item) {
  return checkType(item)!==null;
}

// The desktop sidebar only reads this small in-memory cache. Never open a
// thread projection just to decorate an inactive row.
const hints = new Map(), listeners = new Map();
const threadKey = t => JSON.stringify([t.environmentId,t.threadId??t.id]);
export const activity = {
  key:threadKey,
  read:key=>hints.get(key),
  listen(key,fn) {
    let set=listeners.get(key);
    if(!set) listeners.set(key,set=new Set());
    set.add(fn);
    return ()=>{set.delete(fn); if(!set.size) listeners.delete(key)};
  },
  publish(key,value) {
    const last=hints.get(key);
    if(last?.id===value?.id && last?.phase===value?.phase && last?.stale===value?.stale&&last?.check===value?.check) return;
    hints.delete(key);
    if(value) hints.set(key,value);
    if(hints.size>128){
      const oldest=hints.keys().next().value;
      hints.delete(oldest);
      listeners.get(oldest)?.forEach(fn=>fn());
    }
    listeners.get(key)?.forEach(fn=>fn());
  }
};

// Seed from the selected provider's most recent real reports. Further samples
// are appended only on changes, never on the elapsed-time timer.
function contextSeries(p,id) {
  const points=[];
  const undone=new Set(p.runs.filter(r=>r.status==='rolled_back').map(r=>r.id));
  const skipped=undone.size?new Set(p.attempts.filter(a=>undone.has(a.runId)).map(a=>a.id)):null;
  for(let j=p.providerTurns.length-1;j>=0&&points.length<32;j--){
    const t=p.providerTurns[j],u=t.tokenUsage;
    if((id&&t.providerThreadId!==id)||skipped?.has(t.runAttemptId)||!num(u?.usedTokens)||u.usedTokens<0) continue;
    points.push({used:u.usedTokens,at:stamp(u.updatedAt)});
  }
  return points.reverse();
}

function currentTurns(p,run,providerId,cache) {
  if(!run)return [p.providerTurns.at(-1)];
  const old=cache.selection;
  if(old&&old.id===run.id&&old.attempt===run.activeAttemptId&&old.root===run.rootNodeId&&
    old.providerId===providerId&&old.attempts===p.attempts&&old.nodes===p.nodes&&
    old.source===p.providerTurns&&old.count===p.providerTurns.length)return old.turns;
  const attempts=new Set(p.attempts.filter(a=>a.runId===run.id).map(a=>a.id));
  const nodes=new Set(p.nodes.filter(n=>n.runId===run.id).map(n=>n.id));
  const turns=p.providerTurns.filter(t=>
    t.runAttemptId!=null?attempts.has(t.runAttemptId)||t.runAttemptId===run.activeAttemptId:
    (t.nodeId!=null&&t.nodeId===run.rootNodeId||nodes.has(t.nodeId))&&
      (t.providerThreadId==null||providerId==null||t.providerThreadId===providerId));
  cache.selection={id:run.id,attempt:run.activeAttemptId,root:run.rootNodeId,providerId,
    attempts:p.attempts,nodes:p.nodes,source:p.providerTurns,count:p.providerTurns.length,turns};
  return turns;
}

const visibleCharacter=/\S/;
const visibleText=i=>i.type==='assistant_message'&&i.delivery!=='async'&&!!i.text&&visibleCharacter.test(i.text);
const byStart=(a,b)=>stamp(a.startedAt)-stamp(b.startedAt);
function prefixLength(refs,items,count) {
  let i=0;
  while(i<count&&Object.is(refs[i],items[i]))i++;
  return i;
}
// Streaming stdout changes neither timing nor file/check evidence. Treat
// a command's exit, failure flag, execution kind or input as structural.
function outputOnly(old,next){
  return old.type==='command_execution'&&next.type===old.type&&old.status==='running'&&
    next.status===old.status&&old.id===next.id&&old.runId===next.runId&&
    old.providerTurnId===next.providerTurnId&&old.input===next.input&&old.delivery===next.delivery&&
    old.startedAt===next.startedAt&&old.completedAt===next.completedAt&&old.cwd===next.cwd&&
    old.toolNonExecutionKind===next.toolNonExecutionKind&&old.exitCode===next.exitCode&&
    old.outputIndicatesFailure===next.outputIndicatesFailure;
}
function sameTextEvent(old,next){
  return old.type===next.type&&old.runId===next.runId&&old.providerTurnId===next.providerTurnId&&
    old.id===next.id&&old.status===next.status&&old.streaming===next.streaming&&old.delivery===next.delivery&&
    old.startedAt===next.startedAt&&old.completedAt===next.completedAt&&
    (old.status==='running'||old.completedAt!=null||old.updatedAt===next.updatedAt);
}
function updateText(state,old,next,index){
  if(state.firstText===old)state.firstText=next;
  if(state.lastItem===old)state.lastItem=next;
  if(state.streamItem===old)state.streamItem=next;
  state.refs[index]=next;
}
function updateOutput(state,old,next,index){
  if(state.lastItem===old)state.lastItem=next;
  const key=old.id??old;
  const pos=state.commandPositions.get(key);
  if(state.calls[pos]===old){
    state.calls[pos]=next;
    if(old.id==null){
      state.commandPositions.delete(key);
      state.commandPositions.set(next,pos);
    }
  }
  state.refs[index]=next;
}
// Projection arrays can also carry a middle edit in the same batch. A fresh
// array supplies no changed index, so verify the prefix before reusing it.
function reusePrefix(state,items,filesOnly,checkTail) {
  const {refs}=state,count=refs.length;
  if(items.length<count)return false;
  if(items===state.source&&items.length===count&&!checkTail)return true;
  if(!filesOnly&&count&&items.length===count){
    const index=count-1,old=refs[index],next=items[index];
    if(old!==next&&old===state.streamItem&&sameTextEvent(old,next)&&visibleText(next)&&
      prefixLength(refs,items,index)===index){
      updateText(state,old,next,index);
      return true;
    }
    if(old!==next&&outputOnly(old,next)&&prefixLength(refs,items,index)===index){
      updateOutput(state,old,next,index);
      return true;
    }
  }
  for(let i=prefixLength(refs,items,count);i<count;i++){
    const old=refs[i],next=items[i];
    if(old===next)continue;
    if(filesOnly){
      if(old.type==='file_change'||next.type==='file_change')return false;
      refs[i]=next;
    }else if(outputOnly(old,next))updateOutput(state,old,next,i);
    else{
      if(!['assistant_message','reasoning','proposed_plan'].includes(old.type)||
        !sameTextEvent(old,next)||visibleText(old)!==visibleText(next))return false;
      updateText(state,old,next,i);
    }
  }
  return true;
}

function collectItems(cache,items,run,turnId,providerId,filesOnly=false) {
  const runId=run?.id,attempt=run?.activeAttemptId;
  let s=cache.history;
  const sameRun=s&&s.runId===runId&&s.turnId===turnId&&s.providerId===providerId&&
    s.attempt===attempt&&s.filesOnly===filesOnly;
  const checkTail=cache.checkTail;
  cache.checkTail=false;
  if(!sameRun||!reusePrefix(s,items,filesOnly,checkTail)){
    if(!sameRun||items.length<s.refs.length){
      cache.reset=true;
      cache.text=null;
    }
    s=cache.history={runId,turnId,providerId,attempt,filesOnly,refs:[],ordinal:0,
      audit:createReview(),compactCount:0,compacts:[],calls:[],pauses:[],generation:[]};
  }
  s.source=items;
  for(let index=s.refs.length;index<items.length;index++){
    const i=items[index];
    s.refs.push(i);
    if(filesOnly&&i.type!=='file_change')continue;
    if(i.type==='compaction'&&i.status==='completed'&&(!i.providerThreadId||!providerId||i.providerThreadId===providerId)){
      s.compactCount++;
      const point={before:i.beforeTokenCount,after:i.afterTokenCount,at:stamp(i.completedAt??i.updatedAt)};
      s.compacts=[...s.compacts.slice(-3),point];
    }
    if(run?i.runId!==runId:i.providerTurnId!==turnId)continue;
    if(i.type==='command_execution'||i.type==='file_change'){
      s.audit.visit(i,s.ordinal);
      s.review=null;
    }
    s.ordinal++;
    if(filesOnly)continue;
    if(live(i.status))s.lastItem=i;
    const visible=visibleText(i),streaming=i.status==='running'&&i.streaming!==false;
    if(visible){
      s.firstText??=i;
      // A later tool can be running while this message still receives deltas.
      if(streaming)s.streamItem=i;
    }
    if(visible||i.type==='reasoning'&&i.streaming===true){
      s.generation.push({turn:i.providerTurnId,start:stamp(i.startedAt),
        end:stamp(i.completedAt??i.updatedAt),live:streaming});
      s.lastSample=null;
    }
    if(tools.has(i.type)){
      s.calls.push(i);
      s.commandPositions=null;
      s.commands=null;
      s.lastSample=null;
      s.tool=null;
    }else if(i.type==='compaction'){
      s.pauses.push(i);
      s.lastSample=null;
    }
  }
  s.review??=s.audit.result();
  if(!filesOnly&&!s.commandPositions){
    s.calls.sort(byStart);
    s.commandPositions=new Map();
    for(let i=0;i<s.calls.length;i++){
      const call=s.calls[i];
      if(call.type==='command_execution')s.commandPositions.set(call.id??call,i);
    }
  }
  return s;
}

export function summarize(p,now,report=null,cache={},timing=null) {
  if(!p)return null;
  cache.reset=false;
  const run=currentRun(p.runs);
  // Some provider-native child threads have turn data without a local run.
  const latest=p.providerTurns.at(-1);
  if(!run&&!latest)return null;
  const providerId=run?.providerThreadId??p.thread.activeProviderThreadId??latest?.providerThreadId;
  const turns=currentTurns(p,run,providerId,cache);
  const status=run?.status??latest.status;
  const active=live(status);
  const first=stamp(run?.requestedAt??latest?.startedAt);
  const end=active?now:stamp(run?.completedAt??latest?.completedAt);
  const elapsed=Math.max(0,end-first);
  const events=collectItems(cache,p.turnItems,run,run?null:latest.id,providerId);
  const {firstText,lastItem,compactCount,compacts,review}=events;
  const ttft=stamp(firstText?.startedAt??firstText?.completedAt)-first;
  const {last,full,u:provided}=turnUsage(turns,cache);
  const provider=p.providerThreads.find(t=>t.id===providerId);
  const ctx=last??p.providerTurns.findLast(t=>t.providerThreadId===providerId&&t.tokenUsage)?.tokenUsage??provider?.contextUsage;
  const recent=compacts.at(-1);
  const used=recent&&num(recent.after)&&recent.at>stamp(ctx?.updatedAt??provider?.updatedAt)?recent.after:ctx?.usedTokens;
  const usage={usedTokens:used,maxTokens:ctx?.maxTokens,autoCompactThreshold:ctx?.autoCompactThreshold};
  const u=provided??(!run?provider?.contextUsage:null);
  const input=u?.inputTokens, output=u?.outputTokens, rawCached=u?.cachedInputTokens;
  const cached=rawCached==null?rawCached:num(input)&&input>=0&&num(rawCached)?
    Math.max(0,Math.min(input,rawCached)):undefined;
  const tool=events.tool??timeInTools(events.calls,end);
  if(tool.settled)events.tool=tool;
  const sample=report?.id===turns.at(-1)?.id?report?.sample:null;
  if(events.lastSample!==sample||events.timing!==timing||events.version!==timing?.version){
    events.lastSample=sample;
    events.timing=timing;
    events.version=timing?.version;
    events.reported=sample?reportedSpeed(turns.at(-1),report,events,timing):null;
  }
  const reported=sample?events.reported:null;
  const blocked=status==='waiting'||timing?.blocked;
  const label=active?(blocked?'等待':tools.has(lastItem?.type)?'工具中':
    lastItem?.type==='reasoning'?'推理中':lastItem?.type==='assistant_message'?'输出中':'运行中'):
    ({completed:'已完成',failed:'失败',interrupted:'已中断',cancelled:'已取消',queued:'排队中'}[status]??status);
  // Only sample the current visible message. Historical items, reasoning and
  // completed provider totals cannot establish a live generation rate.
  const item=events.streamItem;
  const stream=status==='running'&&!blocked&&item&&
    (item.providerTurnId==null||!turns.length||item.providerTurnId===turns.at(-1)?.id)
    ? estimate(item,cache) : null;
  if(!stream)cache.text=null;
  const selection=run?.modelSelection??p.thread.modelSelection;
  const thinking=status==='running'&&!blocked&&!timing?.ended&&!num(timing?.stop)&&!tool.running&&
    lastItem?.type==='reasoning'&&lastItem.status==='running'&&
    (lastItem.providerTurnId==null||lastItem.providerTurnId===turns.at(-1)?.id);
  const thinkingRate=thinking&&reported?.reasoning>0?reported.reasoning*1000/reported.ms:null;
  return {id:run?.id??latest.id, active, label, stream, reported, start:first, hasText:!!firstText,
    thinking,thinkingRate,blocked,attemptId:run?.activeAttemptId,
    state:status,executedModel:turns.at(-1)?.model,requestedModel:selection?.model,
    effort:selection?.options?.reasoningEffort??selection?.options?.effort,
    ttft:ttft>=0?ttft:null, elapsed, tool:tool.elapsed, toolRunning:tool.running, input, output, cached, full,
    reasoning:u?.reasoningTokens??u?.reasoningOutputTokens, scope:full?'整轮':last?'最近请求':u?'上下文':'待上报',
    cache:input>0&&num(cached)?100*(cached/input):null,
    context:ctx?.maxTokens>0&&num(used)?100*used/ctx.maxTokens:null,
    providerId,usage,compactCount,compacts,review,stale:review.stale};
}
const windowMs=1000,holdMs=15000;
function clearReading(e){
  e.recent=null;
  e.signalAt=null;
  e.points.length=0;
  e.outputAt=null;
}
// The last reading is per task, never an old aggregate. It is a display
// fallback only and must never re-enter the token or duration samples.
function applyReading(e,m,now){
  const eligible=m.state==='running'&&!m.blocked&&!e.blocked;
  m.held=null;
  if(!eligible){
    clearReading(e);
    m.rate=null;
    m.thinkingRate=null;
  }else if(num(m.rate)&&m.rate>0){
    e.signalAt??=now;
    if(e.recent?.at!==e.outputAt||e.recent?.rate!==m.rate)
      e.recent={rate:m.rate,at:e.outputAt??now};
  }else if(num(m.thinkingRate)&&m.thinkingRate>0){
    e.signalAt??=now;
    if(e.recent?.at!==m.reported.at||e.recent?.rate!==m.thinkingRate)
      e.recent={rate:m.thinkingRate,at:m.reported.at};
  }else{
    if(num(e.signalAt)&&now-e.signalAt>=holdMs)e.recent=null;
    m.held=e.recent??null;
  }
  m.effectiveRate=m.rate??m.thinkingRate??m.held?.rate??null;
}
export function speed(points,now) {
  if(points.length<2) return null;
  const [stop,m]=points.at(-1);
  if(stop!==now||m<=points.at(-2)[1]) return null;
  const cutoff=now-windowMs;
  let i=0;
  while(i+1<points.length && points[i+1][0]<=cutoff) i++;
  let [start,n]=points[i];
  if(start<cutoff){
    // A 500 ms timer can arrive a few ms late. Interpolate the window edge.
    const [t,k]=points[i+1];
    if(t-start>windowMs) return null;
    n+=(k-n)*(cutoff-start)/(t-start);
    start=cutoff;
  }
  return stop-start>=450 && m>n?(m-n)*1000/(stop-start):null;
}
export function agents(p,runId,env) {
  return agentRows(p,runId,env).filter(row=>row.target);
}
const dash='—';
const seconds=n=>num(n)?(n/1000).toFixed(n<10000?2:1)+'s':dash;
function recentCommands(calls) {
  const commands=[];
  for(let i=calls.length-1;i>=0&&commands.length<12;i--){
    const call=calls[i];
    if(call.type==='command_execution'&&typeof call.input==='string'&&call.input){
      commands.push({id:call.id,input:call.input,norm:call.input.toLowerCase()});
    }
  }
  commands.reverse();
  const key=commands.length?JSON.stringify(commands.map(c=>[c.id,c.input])):null;
  return {commands,key};
}
// One subscription per visible thread, shared by its panel, parent and card.
// Stream notifications only replace a reference. The clock samples at most twice a second.
export function createMonitor(observe, page, clock=globalThis, workspace, overview) {
  const entries=new Map();
  let timer=null, visible=0, stopRunning=null,sampling=false;
  const fleet=overview&&workspace?.watchRunning?createFleet(workspace,overview,schedule):null;
  function resetIndexes(e) {
    e.fileRecord=null;
    conflicts.update(e.key,null);
    if(e.cmdSig){
      e.cmdSig=null;
      commandIndex.update(e.target.environmentId,e.target.threadId,null);
    }
  }
  function rootOf(e,p,runId) {
    return workingRoot(p,runId,{projectRoot:id=>workspace?.projectRoot?.(e.target.environmentId,id)});
  }
  function updateFiles(e,p,run,root,files){
    const record={runId:run.id,env:e.target.environmentId,title:p.thread.title||'未命名会话',root,files};
    e.fileRecord=record;
    conflicts.update(e.key,record);
  }
  function refreshRoot(e,prev,p){
    const old=e.fileRecord;
    if(!old?.files.length||!prev||!p||page.hidden)return;
    if(prev.checkpointScopes===p.checkpointScopes&&prev.thread===p.thread&&
      prev.providerThreads===p.providerThreads&&prev.providerSessions===p.providerSessions)return;
    const run=currentRun(p.runs);
    if(run?.id!==old.runId||!live(run.status))return;
    const root=rootOf(e,p,run.id);
    if(root===old.root)return;
    const items=p.turnItems;
    const history=e.cache.history;
    const files=items===history?.source&&items.length===history.refs.length?
      old.files:collectItems({},items,run,null,null,true).review.files;
    updateFiles(e,p,run,root,files);
  }
  function indexFiles(e,summary) {
    const p=e.projection;
    const run=p&&currentRun(p.runs);
    if(!run||!live(run.status)){
      if(!e.listeners.size)e.cache={};
      resetIndexes(e);
      return;
    }
    const files=summary?.review.files??collectItems(e.cache,p.turnItems,run,null,null,true).review.files;
    updateFiles(e,p,run,files.length?rootOf(e,p,run.id):undefined,files);
    const hist=e.cache.history;
    const recent=hist.filesOnly?null:hist.commands??=recentCommands(hist.calls);
    const title=p.thread.title||'未命名会话';
    const parentThreadId=p.thread.delegatedFrom?.threadId??p.thread.lineage?.parentThreadId??null;
    const sig=recent?.key?JSON.stringify([run.id,title,parentThreadId])+recent.key:null;
    if(e.cmdSig!==sig){
      e.cmdSig=sig;
      commandIndex.update(e.target.environmentId,e.target.threadId,
        sig?{title,parentThreadId,sig,commands:recent.commands}:null);
    }
  }
  function sample(e,now,promoting=false) {
    let m=e.snapshot?.info;
    const previous=m?.stream;
    const previousRate=m?.rate;
    if(e.dirty){
      e.dirty=false;
      if(!e.listeners.size&&!fleet){
        indexFiles(e,null);
        return;
      }
      const next=summarize(e.projection,now,e.report,e.cache,e.timing);
      if(!next||next.id!==m?.id||next.attemptId!==m?.attemptId||next.providerId!==m?.providerId||
          (next.executedModel??next.requestedModel)!==(m?.executedModel??m?.requestedModel)){
        clearReading(e);
      }
      if(!next)e.cache={};
      if(e.cache.reset)e.points.length=0;
      if(next?.reported)e.reportedReading=next.reported;
      else if(next&&e.report?.sample?.at>e.reportedReading?.at)next.reported=e.reportedReading;
      else e.reportedReading=null;
      indexFiles(e,next);
      if(next&&e.listeners.size){
        const p=e.projection;
        const previousWorkers=m?.id===next.id?e.workers:null;
        if(!previousWorkers||e.cache.reset||e.snapshot.subagents!==p.subagents){
          e.workers=trackWait(agentRows(p,next.id,e.target.environmentId),previousWorkers,now);
        }
        if(e.workers===previousWorkers){
          next.workers=m.workers;
          next.parallel=m.parallel;
        }else{
          next.workers=[...e.workers.values()];
          next.parallel=next.workers.some(row=>row.active&&(num(row.start)||num(row.queued)));
        }
        const view=next.usage, used=view.usedTokens;
        let points=m?.providerId===next.providerId?m?.points:undefined;
        if(!points||p.providerTurns.length<e.turnCount||p.runs.at(-1)?.status==='rolled_back')
          points=contextSeries(p,next.providerId);
        e.turnCount=p.providerTurns.length;
        if(num(used)&&used>=0&&points.at(-1)?.used!==used)points=[...points.slice(-31),{used,at:now}];
        next.points=points;
        if(m?.chart&&m.points===points&&m.providerId===next.providerId&&m.compacts===next.compacts&&m.usage.usedTokens===used&&
          m.usage.maxTokens===view.maxTokens&&m.usage.autoCompactThreshold===view.autoCompactThreshold)
          next.chart=m.chart;
        else next.chart={usage:view,points,compacts:next.compacts,count:next.compactCount};
      }
      if(e.listeners.size)activity.publish(e.key,next?{id:next.id,phase:next.active?next.label:null,stale:next.stale,check:next.review.status}:null);
      if(next?.id!==m?.id) {
        e.points.length=0;
        e.first=null;
      }
      m=next;
    } else if(m?.active) {
      if(!e.listeners.size&&!m.stream&&(!m.held||now-e.signalAt<holdMs))return;
      const elapsed=Math.max(0,now-m.start);
      if(!m.parallel&&!m.stream&&!m.held&&Object.is(elapsed,m.elapsed))return;
      const tool=m.toolRunning?m.tool+Math.max(0,elapsed-m.elapsed):m.tool;
      m={...m,elapsed,tool};
    } else if(m?.parallel)m={...m};
    else return;
    if(m){
      m.now=now;
      const points=e.points;
      const last=points.at(-1);
      const changed=m.stream&&(!last||last[1]!==m.stream.units||previous?.id!==m.stream.id);
      if(changed)e.signalAt=e.outputAt=now;
      // A view opening between two clock ticks is not another speed sample.
      const hold=promoting&&m.stream&&last&&previous?.id===m.stream.id&&now-last[0]<500;
      // One unchanged 500 ms tick is common with chunked delivery. Keep
      // the preceding baseline so the next delta spans the actual window.
      if(!hold&&(!m.stream || previous?.id!==m.stream.id ||
         (last && (now<=last[0] || now-last[0]>windowMs || m.stream.units<last[1] ||
          (!changed&&now-e.outputAt>=windowMs))))) points.length=0;
      if(m.stream&&!hold){
        while(points.length>1 && points[1][0]<=now-windowMs) points.shift();
        points.push([now,m.stream.units]);
      }
      m.first=num(e.first)?seconds(e.first):num(m.ttft)?'≈'+seconds(m.ttft):dash;
      m.rate=hold?previousRate:speed(points,now);
      applyReading(e,m,now);
    }
    e.snapshot={thread:e.projection?.thread,subagents:e.projection?.subagents,info:m};
    for(const notify of e.listeners) notify();
  }
  function schedule(){
    if(timer!==null||page.hidden||sampling) return;
    if(fleet?.dirty){timer=clock.setTimeout(tick,500);return}
    for(const e of entries.values()) {
      const m=e.snapshot?.info;
      if(!e.dirty&&!m?.active&&!m?.parallel)continue;
      if(!e.dirty&&!e.listeners.size&&(m?.state==='waiting'||m?.state==='pending'))continue;
      timer=clock.setTimeout(tick,500);
      break;
    }
  }
  function tick(){
    timer=null;
    if(page.hidden) return;
    sampling=true;
    const now=clock.Date.now();
    if(fleet?.dirty){
      fleet.reconcile(target=>attach(target,null,true),entries);
      for(const e of entries.values()){
        const blocked=fleet.blocked(e.key);
        if(!!e.blocked===blocked)continue;
        e.blocked=blocked;
        e.dirty=true;
        clearReading(e);
        observeReport(e,e.projection,clock);
      }
    }
    for(const e of entries.values()) sample(e,now);
    if(fleet){
      fleet.publish(now);
      for(const e of entries.values()){
        if(!e.background||fleet.holds(e.key))continue;
        e.background=false;
        if(!e.listeners.size)release(e);
      }
    }
    sampling=false;
    schedule();
  }
  function attach(target,listener,background=false){
    const key=threadKey(target);
    let e=entries.get(key);
    if(e){
      if(background)e.background=true;
      if(listener){
        const first=!e.listeners.size;
        e.listeners.add(listener);
        if(first&&fleet)fleet.invalidate();
        if(first&&e.projection&&!page.hidden){
          observeReport(e,e.projection,clock);
          e.dirty=true;
          sample(e,clock.Date.now(),true);
          schedule();
        }
      }
      return e;
    }
    e={key,target,background,listeners:new Set(),points:[],cache:{},dirty:false,first:null,connGen:0,cmdSig:null};
    entries.set(key,e);
    if(listener)e.listeners.add(listener);
    e.stop=observe(target,p=>{
      const prev=e.projection;
      if(fleet&&!page.hidden&&(!p||!prev||prev.subagents!==p.subagents||e.childSource!==p.subagents&&e.background||
         prev.runs!==p.runs||prev.thread!==p.thread))fleet.invalidate();
      e.projection=p;
      e.dirty=true;
      if(prev&&!p)e.connGen++;
      // The production projection uses immutable items. Also accept a
      // notification that reuses the mutable projection object.
      if(p&&p===prev)e.cache.checkTail=true;
      if((e.listeners.size||fleet)&&!page.hidden)observeReport(e,p,clock);
      refreshRoot(e,prev,p);
      // A wait and resume can both arrive between two samples. Discard
      // the previous interval without computing a full snapshot per event.
      if(e.recent||e.points.length){
        const tail=p?.runs.at(-1);
        const status=tail?.status??p?.providerTurns.at(-1)?.status;
        if(!p||e.timing?.blocked||status==='waiting'||status==='pending'||
           tail?.id===e.snapshot?.info?.id&&status!=='running')clearReading(e);
      }
      const m=e.snapshot?.info;
      if(p&&m?.active&&!m.hasText&&e.first===null){
        const items=p.turnItems;
        const previousCount=e.cache.history?.refs.length??0;
        // Include the newly appended batch and recent replacements, even
        // when the host put a tool after the first visible message.
        const start=Math.max(0,Math.min(items.length,previousCount)-12);
        for(let i=start;i<items.length;i++){
          const item=items[i];
          if((item.runId===m.id||item.providerTurnId===m.id)&&visibleText(item)){
            e.first=Math.max(0,clock.Date.now()-m.start);
            break;
          }
        }
      }
      if(e.listeners.size&&!e.snapshot&&!page.hidden)sample(e,clock.Date.now());
      schedule();
    });
    return e;
  }
  function release(e){
    entries.delete(e.key);
    resetIndexes(e);
    e.stop();
  }
  function running(groups) {
    const next=new Set();
    for(const [environmentId,ids] of groups){
      for(const threadId of ids)next.add(attach({environmentId,threadId},null,true).key);
    }
    for(const e of entries.values()){
      if(e.background&&!next.has(e.key)){
        e.background=false;
        if(!e.listeners.size)release(e);
      }
    }
  }
  function watch(){
    if(!page.hidden&&workspace?.watchRunning&&!stopRunning)stopRunning=workspace.watchRunning(fleet?.running??running);
  }
  function stopWatch(keepTrend=false){
    stopRunning?.();
    stopRunning=null;
    fleet?.reset(keepTrend);
    running(new Map());
  }
  function detachIfUnused(){
    if(visible)return;
    stopWatch(!page.hidden);
    page.removeEventListener('visibilitychange',visibility);
    if(timer!==null)clock.clearTimeout(timer);
    timer=null;
  }
  function visibility(){
    if(timer!==null)clock.clearTimeout(timer);
    timer=null;
    if(page.hidden){
      stopWatch();
      for(const e of entries.values()){
        clearReading(e);
        e.cache={};
        e.connGen++;
        e.report=null;
        e.reportedReading=null;
        e.timing=null;
        e.blocked=false;
        for(const row of e.workers?.values()??[])row.since=null;
        resetIndexes(e);
        e.dirty=true;
      }
    }else{
      for(const e of entries.values())if(e.listeners.size)observeReport(e,e.projection,clock);
      sampling=true;
      watch();tick();
    }
  }
  return target=>{
    const key=threadKey(target);
    return {
      // Background summaries deliberately omit the chart and worker views.
      get:()=>{
        const e=entries.get(key);
        if(!e?.listeners.size||e.snapshot?.info&&!e.snapshot.info.workers)return null;
        return e.snapshot??null;
      },
      subscribe(notify){
        const e=attach(target,notify);
        if(++visible===1&&!stopRunning){
          page.addEventListener('visibilitychange',visibility);
          watch();
        }
        return ()=>{
          e.listeners.delete(notify);
          if(!e.listeners.size){
            if(fleet&&!page.hidden)fleet.invalidate();
            const last=activity.read(key);
            activity.publish(key,last?.stale||last?.check==='failed'?{...last,phase:null}:null);
            if(!e.background)release(e);
            else if(fleet){
              e.workers=null;
              if(e.snapshot?.info)e.snapshot={...e.snapshot,info:{...e.snapshot.info,workers:undefined,parallel:false,chart:undefined}};
              e.dirty=true;
              schedule();
            }else{e.snapshot=null;e.workers=null;e.points.length=0;e.first=null;e.report=null;e.cache={}}
          }
          if(--visible===0){
            // The last old view unmounts just before the new thread mounts.
            if(fleet&&!page.hidden&&clock.queueMicrotask)clock.queueMicrotask(detachIfUnused);
            else detachIfUnused();
          }
        };
      }
    };
  };
}

export function createPluginApi({apiVersion,React,observe,workspace}) {
  if(apiVersion!==1)throw Error('Unsupported T3 plugin host API: '+apiVersion);
  return Object.freeze({apiVersion,React,dashboard,monitor:observe?createMonitor(observe,document,globalThis,workspace,dashboard):null,
    agents,seconds,activity,checkCommand,conflicts,gantt});
}
