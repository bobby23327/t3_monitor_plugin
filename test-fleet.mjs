import assert from 'node:assert/strict';
import {createMonitor} from './monitor.mjs';
import {createDashboard,aggregate} from './fleet.mjs';

function fixture(id,model='alpha',state='running'){
  return {thread:{id,title:'Task '+id,projectId:'project-'+id,modelSelection:{model:'configured'}},
    runs:[{id:'r',status:state,requestedAt:1000,rootNodeId:'n'}],subagents:[],attempts:[],nodes:[],providerThreads:[],
    providerTurns:[{id:'t',nodeId:'n',model,startedAt:1000,nativeTurnRef:{driver:'codex'}}],turnItems:[]};
}
const message=text=>({id:'msg',runId:'r',type:'assistant_message',status:'running',startedAt:1100,text});
const child=(id,extra={})=>({id:'edge-'+id,runId:'r',status:'running',childThreadId:id,model:'requested',...extra});
const target=(threadId,environmentId='local')=>({environmentId,threadId});
const idOf=t=>t.environmentId+'/'+t.threadId;
function harness(data,roots,shells={}){
  let timer=null,now=2000,visibility,onRunning,notifications=0,subscriptions=0;
  const board=createDashboard(),sources=new Map(),envs=new Map();
  board.subscribe(()=>notifications++);
  const page={hidden:false,addEventListener(k,f){visibility=f},removeEventListener(){visibility=null}};
  const clock={Date:{now:()=>now},setTimeout(fn,ms){assert.equal(ms,500);assert.equal(timer,null);timer=fn;return 1},clearTimeout(){timer=null}};
  const observe=(t,fn)=>{
    const id=idOf(t);
    assert.ok(!sources.has(id),'duplicate subscription '+id);
    assert.ok(Object.hasOwn(data,id),'unexpected subscription '+id);
    subscriptions++;sources.set(id,fn);
    fn(data[id]);return ()=>{assert.ok(sources.delete(id))};
  };
  const env={
    watchRunning(fn){onRunning=fn;fn(roots);return ()=>{onRunning=null}},
    watchThreads(env,fn){assert.ok(!envs.has(env));envs.set(env,fn);fn(shells[env]??[]);return ()=>envs.delete(env)},
    projectName:(env,id)=>env+' '+id
  };
  const monitor=createMonitor(observe,page,clock,env,board);
  function put(id,delta){
    data[id]={...data[id],...delta};
    sources.get(id)?.(data[id]);
  }
  function advance(){assert.ok(timer);const f=timer;timer=null;now+=500;f();return board.get()}
  return {monitor,put,advance,sources,envs,
    get:board.get,stats:()=>({notifications,subscriptions,timer:!!timer}),
    update(ids){roots=ids;onRunning(roots)},
    show(v){page.hidden=!v;visibility()},
    closed(){assert.equal(timer,null);assert.equal(visibility,null);assert.equal(onRunning,null);
      assert.equal(sources.size,0);assert.equal(envs.size,0);assert.equal(board.get(),null)}};
}
const groups=(...ids)=>new Map([['local',new Set(ids)]]);
{
  const root=fixture('root'),sub=fixture('sub','beta'),grand=fixture('grand','alpha');
  root.subagents=[child('sub'),child('sub',{id:'duplicate'}),child('old',{status:'completed'}),
    child('queued',{status:'queued'}),child('wait',{status:'waiting'}),
    child('other',{remoteChild:{environmentId:'linked',threadId:'other'}})];
  sub.subagents=[child('grand')];
  const inputs={'local/root':root,'local/sub':sub,'local/grand':grand,'local/tool':fixture('tool','beta'),
    'local/hidden':fixture('hidden','alpha'),'secondary/root':fixture('root','gamma')};
  inputs['local/tool'].turnItems=[{id:'c',type:'command_execution',runId:'r',startedAt:1300,status:'running'}];
  const roots=groups('root','sub','tool','queue','wait');
  roots.set('secondary',new Set(['root']));
  const shell=[{id:'hidden',status:'running'},{id:'queue',status:'queued'},{id:'wait',status:'waiting'}];
  const test=harness(inputs,roots,{local:shell});
  const store=test.monitor(target('root'));
  const stop=store.subscribe(()=>{});
  let state=test.advance();
  assert.equal(test.sources.size,6);
  assert.equal(state.threads,4);assert.equal(state.agents,2);assert.equal(state.rate,null);
  assert.equal(state.pending,5,'running without a sample is not a measured zero');
  assert.equal(state.rows.find(r=>r.title==='Task grand').parent,'Task sub');
  assert.equal(state.rows.find(r=>r.title==='Task grand').project,'local project-grand');
  const send=(id,n)=>test.put('local/'+id,{turnItems:[message('a'.repeat(n))]});
  for(const id of ['root','sub','grand'])send(id,10);
  state=test.advance();assert.equal(state.output,3);assert.equal(state.rate,null);
  const before=test.stats();
  for(let i=0;i<1000;i++)send('root',110);
  assert.deepEqual(test.stats(),before);
  send('sub',210);send('grand',310);
  test.put('local/sub',{providerTurns:[{...sub.providerTurns[0],tokenUsage:{updatedAt:2000,outputTokens:850,reasoningOutputTokens:400}}]});
  state=test.advance();
  assert.equal(Math.round(state.rate),324);
  assert.equal(Math.round(state.groups.find(g=>g.model==='alpha').total),216);
  assert.equal(Math.round(state.groups.find(g=>g.model==='beta').total),108);
  assert.equal(state.rows.find(r=>r.title==='Task sub').reported.rate,850);
  const detail=test.monitor(target('grand'));
  assert.equal(detail.get(),null);
  const off=detail.subscribe(()=>{});
  assert.ok(detail.get().info.workers);
  assert.equal(test.stats().subscriptions,6);
  off();
  test.put('local/root',{runs:[{...root.runs[0],status:'waiting'}]});
  send('sub',410);send('grand',610);
  state=test.advance();
  assert.equal(state.threads,3);assert.equal(state.agents,2);
  assert.equal(state.rows.some(r=>r.project==='local project-root'),false);
  assert.equal(store.get().info.rate,null);
  assert.ok(state.rate>0);
  test.put('local/sub',{subagents:[]});
  test.advance();
  assert.ok(!test.sources.has('local/grand'));
  test.show(false);
  assert.equal(test.sources.size,1);assert.equal(test.envs.size,0);
  assert.equal(test.get(),null);assert.ok(!test.stats().timer);
  send('root',700);assert.ok(!test.stats().timer);
  test.show(true);
  assert.equal(test.get().agents,1);assert.equal(test.sources.size,5);
  test.envs.get('local')([]);
  test.update(groups('root'));test.put('local/root',{subagents:[]});
  state=test.advance();
  assert.equal(state.rate,0);assert.equal(state.rows.length,0);assert.equal(test.sources.size,1);
  stop();test.closed();
}
{
  const root=fixture('root','alpha','waiting');
  const childRun=fixture('sub','beta');
  root.subagents=[child('container',{workflow:{agents:[
    {index:0,state:'running',childThreadId:'sub',model:'beta'},
    {index:1,state:'running',model:'gamma'},
    {index:2,state:'queued',model:'ignore'}]}})];
  const test=harness({'local/root':root,'local/sub':childRun,'local/container':fixture('container'),
    'local/loading':undefined},groups('root','container','loading'));
  const stop=test.monitor(target('root')).subscribe(()=>{});
  let state=test.advance();
  assert.equal(state.threads,1);assert.equal(state.agents,2);assert.equal(state.pending,3);
  assert.equal(state.rate,null);assert.ok(state.partial);
  test.put('local/loading',fixture('loading','alpha','completed'));
  test.put('local/sub',{turnItems:[message('a'.repeat(10))]});test.advance();
  test.put('local/sub',{turnItems:[message('a'.repeat(110))]});
  state=test.advance();assert.equal(Math.round(state.rate),54);
  assert.equal(state.measured,1);assert.equal(state.pending,1);
  test.put('local/sub',{runs:[{...childRun.runs[0],status:'completed'}]});
  state=test.advance();assert.equal(state.agents,1);assert.ok(!test.sources.has('local/sub'));
  test.update(groups('root','container'));test.advance();assert.ok(!test.sources.has('local/sub'));
  test.put('local/root',{subagents:[]});
  test.update(groups('root'));state=test.advance();
  assert.equal(state.rate,0);
  stop();test.closed();
}
{
  let state;
  for(let i=0;i<200;i++)state=aggregate([{child:false,model:'a',output:true,rate:10+i}],Math.floor(i/2),state);
  assert.equal(state.points.length,60);
  assert.equal(state.points.at(-1).rate,209);
  const missing=aggregate([{model:'a',pending:true,rate:null}],99,state);
  assert.equal(missing.rate,null);
  assert.equal(missing.points.at(-1).rate,209,'a missing tick must not erase a valid sample');
  assert.equal(aggregate([],99,missing).points.at(-1).rate,0,'settled tasks stop contributing immediately');
  assert.equal(aggregate([],200,state).points.length,0);
}
{
  // Two local sessions and three children. A later parallel command and
  // another model without a report must not hide the only growing reply.
  const main=fixture('main','gpt-6.3-astra'),other=fixture('other','gpt-6.3-astra');
  other.subagents=['x','y','z'].map(id=>child(id));
  const data={'local/main':main,'local/other':other};
  for(const id of ['x','y','z'])data['local/'+id]=fixture(id,'gpt-6.2-sol');
  data['local/z'].turnItems=[{type:'reasoning',runId:'r',status:'running',providerTurnId:'t'}];
  const t=harness(data,groups('main','other'));
  const view=t.monitor(target('main')),stop=view.subscribe(()=>{});
  const tool={id:'cmd',type:'command_execution',runId:'r',status:'running',startedAt:1500};
  const emit=n=>t.put('local/main',{turnItems:[message('a'.repeat(n)),tool]});
  let s=t.advance();
  assert.equal(s.threads,2);assert.equal(s.agents,3);assert.equal(s.rate,null);
  emit(1);t.advance();emit(101);s=t.advance();
  assert.equal(Math.round(s.rate),54);assert.ok(s.partial);assert.equal(s.output,1);
  assert.equal(Math.round(s.groups.find(g=>g.model===main.providerTurns[0].model).total),54);
  const initial=s.rate;
  s=t.advance();assert.equal(s.held,1);assert.equal(s.rate,initial);assert.equal(view.get().info.rate,null);
  emit(201);s=t.advance();assert.equal(Math.round(s.rate),27);assert.equal(s.held,0);
  for(let i=0;i<5;i++){
    s=t.advance();assert.equal(s.held,1);assert.equal(Math.round(s.rate),27);
    assert.equal(Math.round(s.points.at(-1).rate),27);
  }
  assert.equal(s.output,0);
  emit(401);s=t.advance();assert.equal(Math.round(s.rate),108);assert.equal(s.held,0);
  t.put('local/main',{runs:[{...main.runs[0],status:'waiting'}]});
  t.put('local/main',{runs:main.runs});emit(501);
  s=t.advance();assert.equal(s.rate,null,'short waits must clear both the baseline and latest reading');
  emit(601);assert.ok(t.advance().rate>0);
  t.put('local/main',{providerTurns:[{...main.providerTurns[0],model:'replacement'}]});
  s=t.advance();assert.equal(s.rate,null);assert.equal(s.held,0);
  emit(701);assert.ok(t.advance().rate>0);
  t.put('local/main',{runs:[{...main.runs[0],activeAttemptId:'retry'}]});
  s=t.advance();assert.equal(s.rate,null);assert.equal(s.held,0);
  emit(801);assert.ok(t.advance().rate>0);
  t.put('local/main',{runs:[{...main.runs[0],status:'completed',completedAt:9000}]});
  s=t.advance();assert.equal(s.rate,null);assert.equal(s.held,0);assert.equal(s.threads,1);
  assert.equal(view.get().info.effectiveRate,null);
  stop();t.closed();
}
{
  // A blocked parent and a separately listed child must never keep adding
  // their old TPS after entering a wait. The next stream starts cold.
  const p=fixture('parent'),c=fixture('helper');
  p.subagents=[child('helper')];
  const t=harness({'local/parent':p,'local/helper':c},groups('parent','helper'));
  const end=t.monitor(target('parent')).subscribe(()=>{});
  t.advance();
  for(const length of [10,110]){
    for(const id of ['parent','helper'])t.put('local/'+id,{turnItems:[message('a'.repeat(length))]});
    t.advance();
  }
  assert.equal(Math.round(t.get().rate),108);
  t.put('local/parent',{runs:[{...p.runs[0],status:'waiting'}],subagents:[child('helper',{status:'waiting'})]});
  t.put('local/helper',{turnItems:[message('a'.repeat(210))]});
  let s=t.advance();
  assert.equal(s.rate,0);assert.equal(s.rows.length,0);assert.equal(s.output,0);
  t.envs.get('local')([{id:'helper',status:'waiting'}]);
  t.advance();
  assert.equal(t.sources.size,1);
  t.put('local/parent',{runs:p.runs,subagents:[child('helper')]});
  t.envs.get('local')([]);
  s=t.advance();assert.equal(s.agents,1);assert.equal(s.threads,1);
  assert.equal(s.rate,null);
  t.put('local/helper',{runs:[{...c.runs[0],status:'waiting'}]});
  t.put('local/parent',{runs:[{...p.runs[0],status:'waiting'}]});
  s=t.advance();assert.equal(s.rate,0);assert.equal(s.rows.length,0);
  end();t.closed();
}
{
  // One provider interval [1000,4000]. The observed wait [2500,3500],
  // a tool and compaction together cover [2500,4000], not the sum of all three.
  const p=fixture('r'),t=harness({'local/r':p},groups('r'));
  const reason={id:'think',type:'reasoning',status:'running',runId:'r',providerTurnId:'t',startedAt:1000};
  p.turnItems=[reason];
  const store=t.monitor(target('r')),stop=store.subscribe(()=>{});
  const setStatus=status=>t.put('local/r',{runs:[{...p.runs[0],status}]});
  const report=(at,output,reasoning,extra={})=>t.put('local/r',{providerTurns:[{...p.providerTurns[0],...extra,
    tokenUsage:{updatedAt:at,outputTokens:output,reasoningOutputTokens:reasoning}}]});
  let s=t.advance();assert.equal(s.rate,null);
  setStatus('waiting');
  s=t.advance();assert.equal(s.rate,0);assert.equal(s.rows.length,0);
  t.advance();setStatus('running');
  const tool={id:'tool',type:'command_execution',runId:'r',status:'completed',startedAt:3000,completedAt:3700};
  const compact={type:'compaction',runId:'r',status:'completed',startedAt:3550,completedAt:4000};
  t.put('local/r',{turnItems:[tool,compact,reason]});t.advance();
  report(4000,210,120);
  s=t.advance();
  assert.equal(store.get().info.reported.ms,1500);
  assert.equal(store.get().info.reported.rate,140);
  assert.equal(store.get().info.rate,null);
  assert.equal(s.rate,80);assert.equal(s.estimates,1);assert.equal(s.output,0);
  assert.equal(s.groups[0].total,80);assert.equal(s.points.at(-1).estimates,1);
  assert.equal(t.advance().rate,80,'wall time is not added to a fixed report');
  t.put('local/r',{turnItems:[tool,compact,message('x')]});
  s=t.advance();assert.equal(s.rate,80);assert.equal(s.held,1);
  assert.equal(s.rows[0].held.at,4000);
  t.put('local/r',{turnItems:[tool,compact,message('x'.repeat(101))]});
  s=t.advance();assert.equal(Math.round(s.rate),54);assert.equal(s.estimates,0);
  t.put('local/r',{turnItems:[tool,compact,reason,{...tool,id:'next',startedAt:5900,completedAt:null,status:'running'}]});
  s=t.advance();assert.equal(s.estimates,0,'a tool is not a new reasoning estimate');
  assert.equal(s.held,1);assert.equal(Math.round(s.rate),54);
  t.put('local/r',{turnItems:[tool,compact,reason]});
  t.envs.get('local')([{id:'r',status:'running',blockedOnThreadWait:true}]);
  assert.equal(t.advance().rate,0);
  t.envs.get('local')([{id:'r',status:'running'}]);t.advance();
  t.put('local/r',{runs:[{...p.runs[0],status:'completed',completedAt:7800}]});
  report(9000,280,120,{status:'completed',completedAt:7500});
  s=t.advance();
  assert.equal(s.rate,0);assert.equal(s.rows.length,0);
  assert.equal(store.get().info.reported.ms,3000,'exclude shell wait and post-end time');
  assert.equal(store.get().info.thinkingRate,null);
  stop();t.closed();
}
{
  const q=fixture('solo'),r=fixture('other');
  q.turnItems=[{id:'think',type:'reasoning',status:'running',runId:'r'}];
  r.turnItems=[message('x')];
  const t=harness({'local/solo':q,'local/other':r},groups('solo','other'));
  const off=t.monitor(target('solo')).subscribe(()=>{});t.advance();
  t.put('local/solo',{providerTurns:[{...q.providerTurns[0],tokenUsage:{updatedAt:2000,outputTokens:70,reasoningOutputTokens:40}}]});
  t.put('local/other',{turnItems:[message('x'.repeat(101))]});
  let s=t.advance();assert.equal(Math.round(s.rate),94);assert.equal(s.output,1);assert.equal(s.estimates,1);
  t.put('local/solo',{providerTurns:[{...q.providerTurns[0],id:'fresh'}]});
  s=t.advance();assert.equal(s.estimates,0);
  off();t.closed();
}

{
  const root=fixture('root'),sub=fixture('sub'),leaf=fixture('leaf'),rival=fixture('rival');
  root.subagents=[child('sub')];
  sub.thread.delegatedFrom={threadId:'root',environmentId:'local'};
  sub.subagents=[child('leaf')];
  leaf.subagents=[child('root')];
  rival.subagents=[child('sub')];
  const t=harness({'local/root':root,'local/sub':sub,'local/leaf':leaf,'local/rival':rival},
    groups('rival','leaf','sub','root'));
  const stop=t.monitor(target('root')).subscribe(()=>{});
  let state=t.advance();
  assert.equal(state.agents,2);
  const row=id=>state.rows.find(r=>r.key===JSON.stringify(['local',id]));
  assert.equal(row('root').child,false);
  assert.equal(row('root').parent,undefined);
  assert.equal(row('sub').parent,'Task root');
  assert.equal(row('leaf').parent,'Task sub');
  t.update(groups('root','sub','leaf','rival'));
  state=t.advance();
  assert.equal(row('root').parent,undefined);
  assert.equal(row('sub').parent,'Task root');
  assert.equal(t.advance(),state,'quiet half-second keeps the dashboard snapshot');
  const next=t.advance();
  assert.equal(next.rows,state.rows);
  assert.equal(next.groups,state.groups);
  assert.notEqual(next.points,state.points);
  stop();t.closed();
}
{
  const root=fixture('z-root'),sub=fixture('a-sub');
  root.subagents=[child('a-sub')];
  sub.subagents=[child('z-root')];
  const t=harness({'local/z-root':root,'local/a-sub':sub},groups('z-root'),
    {local:[{id:'a-sub',status:'running'}]});
  const stops=['z-root','a-sub'].map(id=>t.monitor(target(id)).subscribe(()=>{}));
  const state=t.advance();
  assert.equal(state.rows.find(row=>row.title==='Task z-root').child,false);
  assert.equal(state.rows.find(row=>row.title==='Task a-sub').parent,'Task z-root');
  stops.forEach(off=>off());t.closed();
}
{
  const root=fixture('root'),worker=fixture('worker');
  const t=harness({'local/root':root,'local/worker':worker},groups('root','worker'));
  const stop=t.monitor(target('root')).subscribe(()=>{});
  t.advance();
  for(const length of [1,101]){
    t.put('local/worker',{turnItems:[message('a'.repeat(length))]});
    t.advance();
  }
  const row=()=>t.get().rows.find(r=>r.title==='Task worker');
  assert.equal(Math.round(row().rate),54);
  t.put('local/worker',{turnItems:[{type:'command_execution',id:'tool',runId:'r',startedAt:3500,status:'running'}]});
  for(let i=0;i<29;i++)t.advance();
  assert.equal(Math.round(row().held.rate),54);
  const stale=t.advance();
  assert.equal(row().rate,null);
  assert.equal(row().held,null);
  assert.equal(stale.held,0);
  assert.equal(row().phase,'工具中');
  stop();t.closed();
}
console.log('Passed: fleet hierarchy, cycle handling, quiet snapshots, held-rate expiry, reasoning, waits, settlement and teardown.');

if(process.argv.includes('--bench')){
  const data={},ids=[];
  for(let i=0;i<9;i++){
   const p=fixture('t'+i,'model-'+(i%3));
   ids.push('t'+i);data['local/t'+i]=p;
   p.turnItems=Array.from({length:20000},(_,j)=>({runId:'old',type:'reasoning',id:j}));
   p.turnItems.push(message('测'.repeat(1000)));
   if(i===0)p.subagents=Array.from({length:8},(_,j)=>child('t'+(j+1)));
  }
  const test=harness(data,groups('t0'));
  const stop=test.monitor(target('t0')).subscribe(()=>{});
  test.advance();
  const times=[];
  function sample(i,record){
   const updated=ids.map(id=>{const p=data['local/'+id];return p.turnItems.with(-1,message(p.turnItems.at(-1).text+'abc测'))});
   const start=performance.now();
   for(let j=0;j<9;j++){
    const id='local/'+ids[j];
    for(let k=0;k<20;k++)test.sources.get(id)({...data[id],turnItems:updated[j]});
    data[id].turnItems=updated[j];
   }
   const state=test.advance();
   if(record)times.push(performance.now()-start);
   assert.equal(state.threads,1);assert.equal(state.agents,8);assert.equal(state.measured,9);
   assert.equal(state.groups.length,3);
  }
  for(let i=0;i<35;i++)sample(i,false);
  for(let i=0;i<400;i++)sample(i,true);
  times.sort((a,b)=>a-b);
  assert.equal(test.stats().subscriptions,9);
  assert.ok(test.get().points.length<=60);
  console.log({samples:times.length,medianMs:times[199],p95Ms:times[379],subscriptions:test.stats().subscriptions});
  stop();test.closed();
}
