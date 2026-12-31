import assert from 'node:assert/strict';
import {summarize,speed,agents,createMonitor,createPluginApi} from './monitor.mjs';
const p={thread:{id:'p'},runs:[{id:'r',requestedAt:{epochMilliseconds:1000},status:'running',rootNodeId:'main',providerThreadId:'codex'},{id:'later',status:'queued'}],attempts:[{runId:'r',id:'a'}],nodes:[],providerThreads:[],providerTurns:[{nodeId:'old',tokenUsage:{inputTokens:500}}],turnItems:[],subagents:[]};
assert.equal(summarize(p,2000).input,undefined);
p.providerTurns.push({runAttemptId:'a',tokenUsage:{usedTokens:123,maxTokens:246,inputTokens:80,cachedInputTokens:60}});
p.turnItems.push({runId:'r',type:'reasoning',text:'hidden',startedAt:1100},{runId:'r',type:'command_execution',startedAt:1300,completedAt:1800},{runId:'r',type:'dynamic_tool',startedAt:1500,status:'running'});
let x=summarize(p,2000);
assert.equal(x.cache,75);
assert.equal(x.context,50);
assert.equal(x.tool,700);
assert.equal(x.ttft,null);
assert.equal(x.stream,null);
p.turnItems.push({runId:'r',type:'assistant_message',startedAt:2300,text:'你好 world'});
p.runs[0].status='completed';p.runs[0].completedAt=5000;
const usage={inputTokens:50,outputTokens:20,cachedInputTokens:30,usageStatus:'complete',reasoningTokens:10};
p.providerTurns[1].turnTokenUsage=usage;
p.providerTurns.push({nodeId:'main',turnTokenUsage:{...usage,inputTokens:150}});
x=summarize(p,9000);
assert.equal(x.ttft,1300);
assert.equal(x.elapsed,4000);
assert.equal('average' in x,false);
assert.equal(x.stream,null);
assert.equal(x.cache,30);
assert.equal(x.reasoning,20);
assert.equal(x.full,true);
assert.equal(speed([[1000,250],[2000,300],[3000,330]],3000),30);
assert.equal(speed([[999,0],[1500,501],[2000,1001]],2000),1000);
assert.equal(speed([[0,0],[500,200],[1000,200]],1000),null);
assert.equal(speed([[0,0],[2000,400]],2000),null);
assert.equal(speed([[1000,250],[2000,300],[3000,330]],6500),null);
p.subagents=[{runId:'r',childThreadId:'child',status:'running'},{runId:'r',childThreadId:'child',status:'running'},{runId:'old',childThreadId:'skip',status:'completed'},{runId:'r',remoteChild:{environmentId:'remote',threadId:'other'}}];
assert.equal(agents(p,'r','env').length,2);
assert.equal(agents(p,'r','env')[1].target.environmentId,'remote');
assert.equal(summarize({...p,runs:[],providerTurns:[]},1000),null);
const childTurn={id:'ct',providerThreadId:'child',startedAt:5000,status:'running',
  tokenUsage:{inputTokens:0,outputTokens:20,updatedAt:6000}};
const native={...p,runs:[],providerTurns:[childTurn],
  turnItems:[{providerTurnId:'ct',type:'assistant_message',startedAt:6000,text:'Native child'}]};
const child=summarize(native,8000);
assert.equal(child.cache,null);
assert.equal(child.output,20);
assert.equal(child.ttft,1000);
assert.equal(child.active,true);
assert.equal(summarize({...p,providerTurns:[{nodeId:'main',turnTokenUsage:{usageStatus:'unavailable'}}]},9000).cache,null);
assert.equal(summarize({...p,runs:[{id:'new',status:'running',requestedAt:4500}]},5100).stream,null);

for(const [input,cached,expectedCached,hit] of [[80,-5,0,0],[80,100,80,100],[0,1,0,null],[Infinity,2,undefined,null],[80,NaN,undefined,null]]){
  const tokens={...p,providerTurns:[{nodeId:'main',tokenUsage:{inputTokens:input,cachedInputTokens:cached}}]};
  const summary=summarize(tokens,9000);
  assert.equal(summary.cached,expectedCached);
  assert.equal(summary.cache,hit);
}
const api=createPluginApi({apiVersion:1,React:{}});
assert.ok(Object.isFrozen(api));
assert.deepEqual(Object.keys(api),['apiVersion','React','dashboard','monitor','agents','seconds','activity','checkCommand','conflicts','gantt']);
assert.equal(typeof api.gantt.summary,'function');

// Deterministic burst test. Two views of the same thread share all work.
let now=1000, scheduled=null, handler, reads=0, subscriptions=0, releases=0;
const clock={Date:{now:()=>now},setTimeout(fn,ms){
  assert.equal(ms,500);
  assert.equal(scheduled,null);
  scheduled=fn;
  return 1;
},clearTimeout(){scheduled=null}};
function advance(){now+=500;const fn=scheduled;scheduled=null;fn()}
const page={hidden:false,addEventListener(event,fn){handler=fn},removeEventListener(){handler=null}};
const observed=new Map();
const run={...p.runs[0],status:'running',completedAt:null};
const stream={...p,runs:[run],get turnItems(){reads++;return items}};
let items=[{type:'dynamic_tool',runId:'r',status:'running',startedAt:1000}];
const monitor=createMonitor(({threadId},notify)=>{
  subscriptions++;
  observed.set(threadId,notify);
  notify(stream);
  return ()=>{releases++;observed.delete(threadId)};
},page,clock);
const target={environmentId:'env',threadId:'p'};
const panel=monitor(target),card=monitor(target);
const leave=panel.subscribe(()=>{}),close=card.subscribe(()=>{});
assert.equal(subscriptions,1);
advance();assert.equal(panel.get().info.tool,500);
assert.equal(reads,1);
now+=65;
for(let i=1;i<=1000;i++) {
  items=[items[0],{type:'assistant_message',text:'a'.repeat(i),runId:'r',startedAt:1500,status:'running'},
    {type:'command_execution',runId:'r',status:'running',startedAt:1530}];
  observed.get('p')(stream);
}
assert.equal(reads,2); // Only the first text arrival needed a lookup.
advance();assert.equal(reads,3);
assert.equal(panel.get().info.first,'0.56s');
assert.equal(panel.get(),card.get());
const current=()=>panel.get().info.rate;
assert.equal(current(),null); // One burst is not a measurable interval.
function chunk(n,id='body',extra={}){
  items=[{id,type:'assistant_message',text:'a'.repeat(n),runId:'r',status:'running',streaming:true,...extra}];
  observed.get('p')(stream);
  advance();
}
chunk(100);assert.equal(current(),null);
chunk(200);assert.equal(Math.round(current()),54);
chunk(400);assert.equal(Math.round(current()),81);
chunk(600);assert.equal(Math.round(current()),108); // Only the last second.
const before=reads;
advance();assert.equal(current(),null);advance();assert.equal(reads,before);
chunk(700);assert.equal(Math.round(current()),54);
items.push({type:'command_execution',runId:'r',status:'running',startedAt:now});
observed.get('p')(stream);advance();assert.equal(current(),null);
chunk(40,'next');assert.equal(current(),null);
chunk(110,'next');assert.ok(current()>0);
chunk(150,'next',{streaming:false});assert.equal(current(),null);
chunk(200,'next',{type:'reasoning'});assert.equal(current(),null);
chunk(240,'next',{delivery:'async'});assert.equal(current(),null);
const other=monitor({...target,threadId:'b'}).subscribe(()=>{});
assert.equal(subscriptions,2);
page.hidden=true;handler();
assert.equal(scheduled,null);
observed.get('p')(stream);assert.equal(scheduled,null);
page.hidden=false;handler();assert.ok(scheduled);
assert.equal(current(),null);
other();leave();assert.equal(releases,1);
observed.get('p')(p);
advance();assert.equal(scheduled,null);assert.equal(card.get().info.active,false);
assert.equal(current(),null);
close();assert.equal(releases,2);assert.equal(handler,null);
// Codex reports the last request (not a cumulative counter). The second report
// has a smaller output and arrives in the same UI tick as the first.
const turn={id:'t',nodeId:'main',nativeTurnRef:{driver:'codex'},startedAt:1000};
const fixture={...p,runs:[run],providerTurns:[turn],subagents:[],turnItems:[]};
let push;
const reportStore=createMonitor((t,fn)=>{push=fn;fn(fixture);return ()=>{}},page,clock)(target);
const detach=reportStore.subscribe(()=>{});
const report=()=>reportStore.get().info.reported;
const usageAt=(updatedAt,outputTokens,reasoningOutputTokens)=>{
  turn.tokenUsage={updatedAt,outputTokens,reasoningOutputTokens};push(fixture);
};
usageAt(2000,100,75);advance();
assert.equal(report().rate,100);
fixture.turnItems=[
  {type:'user_input_request',runId:'r',status:'waiting',startedAt:1050},
  {type:'approval_request',runId:'r',status:'completed',startedAt:1500,completedAt:4000},
  {type:'dynamic_tool',runId:'r',startedAt:1800,completedAt:2600},
  {type:'command_execution',runId:'r',startedAt:2500,completedAt:3000},
];
usageAt(4000,80,50);advance();
assert.deepEqual(report(),{from:2000,at:4000,ms:1000,waitMs:1000,output:80,reasoning:50,rate:80});
usageAt(4000,80,50);advance();assert.equal(report().rate,80);
usageAt(5500,120,30);usageAt(6000,35,35);advance();
assert.equal(report().rate,70);
assert.equal(reportStore.get().info.rate,null);
const previousReport=report();
usageAt(7000,50,60);advance();assert.deepEqual(report(),previousReport);
usageAt(undefined,50,20);advance();assert.deepEqual(report(),previousReport);
usageAt(6500,100,4);advance();assert.deepEqual(report(),previousReport);
usageAt(8000,55,0);advance();assert.equal(report().rate,55);
page.hidden=true;handler();usageAt(10000,130,40);
page.hidden=false;handler();assert.equal(report(),null);
usageAt(11000,66,60);advance();assert.equal(report().rate,66);
usageAt(12000,49,21);usageAt(12500,0,0);advance();
assert.equal(report().rate,49);
assert.equal(report().reasoning,21);
assert.equal(report().at,12000);

turn.model='new-model';
push(fixture);advance();assert.equal(report(),null);
usageAt(13500,100,50);advance();assert.equal(report().rate,100);
fixture.runs=[{...run,activeAttemptId:'retry'}];
push(fixture);advance();assert.equal(report(),null);
usageAt(14500,100,50);advance();assert.equal(report().rate,100);
// The disconnect and reconnect both occur before the next sample.
push(null);push(fixture);advance();assert.equal(report(),null);
usageAt(15500,100,50);advance();assert.equal(report().rate,100);
turn.id='new';
usageAt(16500,100,50);advance();assert.equal(report(),null);
turn.nativeTurnRef={driver:'other'};
usageAt(17500,100,50);advance();assert.equal(report(),null);
detach();assert.equal(scheduled,null);

// A model change with no usage report yet starts a new interval even
// when the provider turn ID and old turn start time are unchanged.
{
  const oldTurn={...turn,id:'reused',model:'before',startedAt:now-1000,nativeTurnRef:{driver:'codex'}};
  const data={...fixture,providerTurns:[oldTurn],turnItems:[]};
  let emit;
  const store=createMonitor((target,notify)=>{emit=notify;emit(data);return ()=>{}},page,clock)(target);
  const off=store.subscribe(()=>{});
  const change=now;
  const next={...oldTurn,model:'after',tokenUsage:undefined};
  data.providerTurns=[next];emit(data);advance();
  assert.equal(store.get().info.reported,null);
  data.providerTurns=[{...next,tokenUsage:{updatedAt:change+1000,outputTokens:100,reasoningOutputTokens:0}}];
  emit(data);advance();
  assert.equal(store.get().info.reported.from,change);
  assert.equal(store.get().info.reported.rate,100);
  off();
}

const commonTurn={...turn,id:'parallel',nativeTurnRef:{driver:'codex'}};
const parallelTool={type:'command_execution',providerTurnId:'parallel',runId:'r',status:'completed',
  startedAt:1000,completedAt:1500};
const parallelText={id:'body',type:'assistant_message',providerTurnId:'parallel',runId:'r',status:'running',
  startedAt:1000,text:'The model is still generating'};
const evidence={id:'parallel',sample:{from:1000,at:2000,output:100,reasoning:0}};
const during=turnItems=>summarize({...fixture,providerTurns:[commonTurn],turnItems},2000,evidence).reported;
assert.equal(during([parallelTool]).rate,200);
assert.equal(during([parallelText,parallelTool]).rate,100);
assert.equal(during([{...parallelText,startedAt:1250},parallelTool]).waitMs,250);
assert.equal(during([{...parallelTool,delivery:'async'}]).waitMs,0);
assert.equal(during([{...parallelTool,status:'running',completedAt:null}]).waitMs,0);
console.log('Metrics checks passed. Batched first text, report boundaries, parallel generation, cache limits and timer lifecycle.');
