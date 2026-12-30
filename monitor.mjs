// One read-only monitor per plugin host. No disk or network access.
import {agentRows,checkType,conflicts,createReview,gantt,trackWait,workingRoot} from './runs.mjs';
import {createFleet,dashboard} from './fleet.mjs';
import {commandIndex} from './queue-store.mjs';
const activeStates = new Set(['preparing','starting','running','waiting','pending']);
const live = s => activeStates.has(s);
const stamp = t => t == null ? NaN : typeof t === 'number' ? t : t.epochMilliseconds ?? Date.parse(t);
const num = Number.isFinite;
const tools = new Set(['command_execution','file_change','dynamic_tool','web_search','file_search']);
// Retain only this monitor's current message. A replacement can be longer
// than its predecessor, so verify the prefix before counting just the suffix.
function estimate(item,cache) {
  const text=item.text, id=item.id??item.messageId??item.ordinal;
  const old=cache.text;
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
  cache.text={id,text,units};
  return {id,units};
}
function timeInTools(items,now) {
  let end=0, elapsed=0, running=false, settled=true;
  for(const t of items){
    const start=stamp(t.startedAt), stop=t.completedAt ? stamp(t.completedAt) : live(t.status)?now:NaN;
    if(!num(start)||!num(stop)) continue;
    if(!t.completedAt)settled=false;
    if(!t.completedAt && start<=now) running=true;
    elapsed+=Math.max(0,stop-Math.max(start,end));
    end=Math.max(stop,end);
  }
  return {elapsed,running,settled};
}
// Codex exposes tokenUsage.last for one request, not a rolling counter.
// Keep the next interval boundary separate from the last valid reading.
function observeUsage(previous,turn) {
  if(!turn?.id || turn.nativeTurnRef?.driver!=='codex') return null;
  const prior=previous?.id===turn.id?previous:null;
  const usage=turn.tokenUsage;
  const started=stamp(turn.startedAt);
  if(!usage) return prior??{id:turn.id,anchor:started};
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

// Keep only observed pauses that can intersect the latest or next request.
// A new attempt or provider starts a new measurement interval.
function observeReport(e,p,clock){
  const turn=p?.providerTurns.at(-1);
  if(!turn?.id||turn.nativeTurnRef?.driver!=='codex'){
    e.report=null;e.timing=null;
    return;
  }
  const tail=p.runs.at(-1);
  const run=tail?.status==='queued'||tail?.status==='rolled_back'?currentRun(p.runs):tail;
  const model=turn.model??run?.modelSelection?.model;
  let t=e.timing;
  if(!t||t.id!==turn.id||t.run!==run?.id||t.attempt!==run?.activeAttemptId||t.model&&model&&t.model!==model){
    e.report=null;
    t=e.timing={id:turn.id,run:run?.id,attempt:run?.activeAttemptId,model,pauses:[],version:0};
  }
  t.model??=model;
  const blocked=e.blocked||run?.status==='waiting'||run?.status==='queued'||
    run?.status==='preparing'||run?.status==='starting'||turn.status==='pending'||turn.status==='waiting';
  const ended=!!(run&&!live(run.status)&&run.status!=='queued'||turn.status&&!live(turn.status));
  if(blocked!==t.blocked||ended!==t.ended||t.runEnd!==run?.completedAt||t.turnEnd!==turn.completedAt){
    const now=clock.Date.now();
    const ends=[stamp(turn.completedAt),stamp(run?.completedAt)].filter(num);
    t.stop=ends.length?Math.min(...ends):ended?t.stop??now:undefined;
    const last=t.pauses.at(-1);
    if(t.blocked&&!blocked&&last)last.completedAt=now;
    if(blocked&&!t.blocked)t.pauses.push({startedAt:now,status:'waiting'});
    t.runEnd=run?.completedAt;t.turnEnd=turn.completedAt;
    t.blocked=blocked;t.ended=ended;t.version++;
  }
  const prior=e.report;
  e.report=observeUsage(prior,turn);
  if(e.report!==prior){
    const from=e.report?.sample?.from??e.report?.from;
    while(t.pauses.length&&t.pauses[0].completedAt<=from)t.pauses.shift();
  }
}
// Questions and approvals can remain open while Codex keeps generating.
// Their lifetime is not evidence of a blocked model request.
function reportedSpeed(turn,report,intervals,timing) {
  if(!report?.sample||turn?.id!==report.id) return null;
  const {from,at,output,reasoning}=report.sample;
  // Clip and merge concurrent waits. A tool crossing a report boundary is
  // counted only for the portion inside that interval.
  const until=Math.min(at,timing?.stop??Infinity);
  if(until<=from)return null;
  if(timing?.pauses.length)intervals=[...intervals,...timing.pauses].sort(byStart);
  let cursor=from,waitMs=at-until;
  for(const t of intervals){
    if(t.providerTurnId!=null&&t.providerTurnId!==turn.id) continue;
    const start=stamp(t.startedAt);
    const stop=t.completedAt==null&&live(t.status)?at:stamp(t.completedAt);
    if(start>=until||stop<=from) continue;
    if(!num(start)||!num(stop)||stop<start) return null;
    waitMs+=Math.max(0,Math.min(stop,until)-Math.max(start,cursor));
    cursor=Math.max(cursor,stop);
  }
  const ms=at-from-waitMs;
  if(ms<=0) return null;
  return {from,at,ms,waitMs,output,reasoning,rate:output*1000/ms};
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
function totals(turns) {
  const records=turns.map(t=>t.turnTokenUsage);
  const sum=k=>records.every(x=>num(x?.[k]))?records.reduce((s,x)=>s+x[k],0):null;
  return {inputTokens:sum('inputTokens'), cachedInputTokens:sum('cachedInputTokens'),
    outputTokens:sum('outputTokens'), reasoningTokens:sum('reasoningTokens')};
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

const visibleText=i=>i.type==='assistant_message'&&i.delivery!=='async'&&!!i.text&&/\S/.test(i.text);
const byStart=(a,b)=>stamp(a.startedAt)-stamp(b.startedAt);
function commonPrefix(refs,items) {
  let i=0;
  while(i<refs.length&&Object.is(refs[i],items[i]))i++;
  return i;
}
// Streaming stdout changes neither timing nor file/check evidence. Treat
// a command's exit, failure flag, execution kind or input as structural.
function outputOnly(old,next){
  return old.type==='command_execution'&&next.type===old.type&&old.status==='running'&&
    next.status===old.status&&old.id===next.id&&old.runId===next.runId&&
    old.providerTurnId===next.providerTurnId&&old.input===next.input&&
    old.startedAt===next.startedAt&&old.completedAt===next.completedAt&&
    old.toolNonExecutionKind===next.toolNonExecutionKind&&old.exitCode===next.exitCode&&
    old.outputIndicatesFailure===next.outputIndicatesFailure;
}
// The host supplies immutable items, but no changed index. Check references
// even in the middle of a batch so an edit followed by text cannot be lost.
function reusePrefix(state,items,filesOnly) {
  const refs=state.refs;
  if(items.length<refs.length)return false;
  for(let i=commonPrefix(refs,items);i<refs.length;i++){
    const old=refs[i],next=items[i];
    if(old===next)continue;
    if(filesOnly){
      if(old.type==='file_change'||next.type==='file_change')return false;
    }else if(outputOnly(old,next)){
      if(state.lastItem===old)state.lastItem=next;
      const k=state.calls.indexOf(old);
      if(k>=0)state.calls[k]=next;
      if(k>=0&&state.intervals!==state.calls)state.intervals[state.intervals.indexOf(old)]=next;
    }else{
      if(old.type!==next.type||!['assistant_message','reasoning','proposed_plan'].includes(old.type)||
         old.runId!==next.runId||old.providerTurnId!==next.providerTurnId||old.id!==next.id||
         old.status!==next.status||old.streaming!==next.streaming||visibleText(old)!==visibleText(next))return false;
      if(state.firstText===old)state.firstText=next;
      if(state.lastItem===old)state.lastItem=next;
      if(state.streamItem===old)state.streamItem=next;
    }
    refs[i]=next;
  }
  return true;
}

function collectItems(cache,items,run,turnId,providerId,filesOnly=false) {
  const runId=run?.id,attempt=run?.activeAttemptId;
  let s=cache.history;
  const sameRun=s&&s.runId===runId&&s.turnId===turnId&&s.providerId===providerId&&
    s.attempt===attempt&&s.filesOnly===filesOnly;
  if(!sameRun||!reusePrefix(s,items,filesOnly)){
    if(!sameRun||items.length<s.refs.length){
      cache.reset=true;
      cache.text=null;
    }
    s=cache.history={runId,turnId,providerId,attempt,filesOnly,refs:[],ordinal:0,
      audit:createReview(),compactCount:0,compacts:[],calls:[],pauses:[],cmdVersion:0};
  }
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
    if(visibleText(i)){
      s.firstText??=i;
      // A later tool can be running while this message still receives deltas.
      if(i.status==='running'&&i.streaming!==false)s.streamItem=i;
    }
    if(tools.has(i.type)){
      s.calls.push(i);
      if(i.type==='command_execution')s.cmdVersion++;
      s.intervals=null;
      s.tool=null;
    }else if(i.type==='compaction'){
      s.pauses.push(i);
      s.intervals=null;
    }
  }
  s.review??=s.audit.result();
  if(!filesOnly&&!s.intervals){
    s.calls.sort(byStart);
    s.intervals=s.pauses.length?[...s.calls,...s.pauses].sort(byStart):s.calls;
    s.lastSample=null;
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
  const last=turns.findLast(t=>t.tokenUsage)?.tokenUsage;
  const provider=p.providerThreads.find(t=>t.id===providerId);
  const ctx=last??p.providerTurns.findLast(t=>t.providerThreadId===providerId&&t.tokenUsage)?.tokenUsage??provider?.contextUsage;
  const recent=compacts.at(-1);
  const used=recent&&num(recent.after)&&recent.at>stamp(ctx?.updatedAt??provider?.updatedAt)?recent.after:ctx?.usedTokens;
  const usage={usedTokens:used,maxTokens:ctx?.maxTokens,autoCompactThreshold:ctx?.autoCompactThreshold};
  const full=turns.length>0 && turns.every(t=>t.turnTokenUsage?.usageStatus==='complete');
  const u=full?totals(turns):last??(!run?provider?.contextUsage:null);
  const input=u?.inputTokens, cached=u?.cachedInputTokens, output=u?.outputTokens;
  const tool=events.tool??timeInTools(events.calls,end);
  if(tool.settled)events.tool=tool;
  const sample=report?.id===turns.at(-1)?.id?report?.sample:null;
  if(events.lastSample!==sample||events.version!==timing?.version){
    events.lastSample=sample;
    events.version=timing?.version;
    events.reported=sample?reportedSpeed(turns.at(-1),report,events.intervals,timing):null;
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
    cache:input>0&&num(cached)&&cached<=input?100*cached/input:null,
    context:ctx?.maxTokens>0&&num(used)?100*used/ctx.maxTokens:null,
    providerId,usage,compactCount,compacts,review,stale:review.stale};
}
const windowMs=1000;
function clearReading(e){
  e.recent=null;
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
    if(e.recent?.at!==e.outputAt||e.recent?.rate!==m.rate)
      e.recent={rate:m.rate,at:e.outputAt??now};
  }else if(num(m.thinkingRate)&&m.thinkingRate>0){
    if(e.recent?.at!==m.reported.at||e.recent?.rate!==m.thinkingRate)
      e.recent={rate:m.thinkingRate,at:m.reported.at};
  }else m.held=e.recent??null;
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
// One subscription per visible thread, shared by its panel, parent and card.
// Stream notifications only replace a reference. The clock samples at most twice a second.
export function createMonitor(observe, page, clock=globalThis, workspace, overview) {
  const entries=new Map();
  let timer=null, visible=0, stopRunning=null,sampling=false;
  const fleet=overview&&workspace?.watchRunning?createFleet(workspace,overview,schedule):null;
  function indexFiles(e,summary) {
    const p=e.projection;
    const run=p&&currentRun(p.runs);
    if(!run||!live(run.status)){
      if(!e.listeners.size)e.cache={};
      conflicts.update(e.key,null);
      if(e.cmdSig){
        e.cmdSig=null;
        commandIndex.update(e.target.environmentId,e.target.threadId,null);
      }
      return;
    }
    const files=summary?.review.files??collectItems(e.cache,p.turnItems,run,null,null,true).review.files;
    if(files.length&&(e.rootRun!==run.id||e.worktree!==p.thread.worktreePath)){
      const root=workingRoot(p,run.id,{projectRoot:id=>workspace?.projectRoot?.(e.target.environmentId,id)});
      e.root=root;
      e.worktree=p.thread.worktreePath;
      e.rootRun=root?run.id:null;
    }
    conflicts.update(e.key,{runId:run.id,env:e.target.environmentId,title:p.thread.title||'未命名会话',root:e.root,files});
    const hist=e.cache.history;
    if(hist&&!hist.filesOnly&&hist.cmdVersion){
      const sig=`${run.id}:${hist.cmdVersion}`;
      if(e.cmdSig!==sig){
        e.cmdSig=sig;
        const cmds=[];
        for(let i=hist.calls.length-1;i>=0&&cmds.length<12;i--){
          const c=hist.calls[i];
          if(c.type==='command_execution'&&typeof c.input==='string'&&c.input){
            cmds.push({id:c.id,input:c.input,norm:c.input.toLowerCase()});
          }
        }
        cmds.reverse();
        commandIndex.update(e.target.environmentId,e.target.threadId,{
          title:p.thread.title||'未命名会话',
          parentThreadId:p.thread.delegatedFrom?.threadId??p.thread.lineage?.parentThreadId??null,
          sig,
          commands:cmds
        });
      }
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
      if(next && m && !next.reported && next.id===m.id && next.providerId===m.providerId &&
          e.report && e.report.id===e.lastReportTurn) next.reported=m.reported;
      e.lastReportTurn=e.report?.id;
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
      if(!e.listeners.size&&!m.stream)return;
      const elapsed=Math.max(0,now-m.start);
      const tool=m.toolRunning?m.tool+Math.max(0,elapsed-m.elapsed):m.tool;
      m={...m,elapsed,tool};
    } else if(m?.parallel)m={...m};
    else return;
    if(m){
      m.now=now;
      const points=e.points;
      const last=points.at(-1);
      const changed=m.stream&&(!last||last[1]!==m.stream.units||previous?.id!==m.stream.id);
      if(changed)e.outputAt=now;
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
    e={key,target,background,listeners:new Set(),points:[],cache:{},dirty:false,first:null};
    entries.set(key,e);
    if(listener)e.listeners.add(listener);
    e.stop=observe(target,p=>{
      const prev=e.projection;
      if(fleet&&!page.hidden&&(!p||!prev||prev.subagents!==p.subagents||e.childSource!==p.subagents&&e.background||
         prev.runs!==p.runs||prev.thread!==p.thread))fleet.invalidate();
      e.projection=p;
      e.dirty=true;
      if((e.listeners.size||fleet)&&!page.hidden)observeReport(e,p,clock);
      // A wait and resume can both arrive between two samples. Discard
      // the previous interval without computing a full snapshot per event.
      if(e.recent||e.points.length){
        const tail=p?.runs.at(-1);
        const status=tail?.status??p?.providerTurns.at(-1)?.status;
        if(!p||e.timing?.blocked||status==='waiting'||status==='pending'||
           tail?.id===e.snapshot?.info?.id&&status!=='running')clearReading(e);
      }
      const m=e.snapshot?.info;
      if(m?.active&&!m.hasText&&e.first===null){
        const item=p?.turnItems.at(-1);
        if(item?.type==='assistant_message' && item.delivery!=='async' &&
          (item.runId===m.id||item.providerTurnId===m.id) && visibleText(item)){
          e.first=Math.max(0,clock.Date.now()-m.start);
        }
      }
      if(e.listeners.size&&!e.snapshot&&!page.hidden)sample(e,clock.Date.now());
      schedule();
    });
    return e;
  }
  function release(e){
    entries.delete(e.key);
    conflicts.update(e.key,null);
    if(e.cmdSig){
      e.cmdSig=null;
      commandIndex.update(e.target.environmentId,e.target.threadId,null);
    }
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
        e.report=null;
        e.timing=null;
        e.blocked=false;
        for(const row of e.workers?.values()??[])row.since=null;
        conflicts.update(e.key,null);
        if(e.cmdSig){
          e.cmdSig=null;
          commandIndex.update(e.target.environmentId,e.target.threadId,null);
        }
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
