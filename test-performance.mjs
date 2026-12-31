import assert from 'node:assert/strict';
import {createMonitor,summarize,activity} from './monitor.mjs';
import {createConflictIndex,conflicts} from './runs.mjs';
import {commandIndex} from './queue-store.mjs';

const target=id=>({environmentId:'local',threadId:String(id)});
const key=id=>activity.key(target(id));
const run={id:'r',requestedAt:1000,status:'running',rootNodeId:'n',activeAttemptId:'a',providerThreadId:'codex'};
const text=body=>({runId:'r',id:'message',type:'assistant_message',startedAt:1200,status:'running',text:body});
const edit=(path,id='file')=>({runId:'r',type:'file_change',id,status:'completed',startedAt:1800,completedAt:1800,fileName:path});
const check={runId:'r',type:'command_execution',id:'test',input:'npm test',status:'completed',
  startedAt:1300,completedAt:1600,exitCode:0};
const turn={id:'turn',nodeId:'n',providerThreadId:'codex',nativeTurnRef:{driver:'codex'},startedAt:1000,
  tokenUsage:{usedTokens:80,inputTokens:100,outputTokens:30,reasoningOutputTokens:15,updatedAt:2500}};
const projection=(id,items)=>({
  thread:{id:String(id),title:String(id),worktreePath:'F:/repo'},runs:[run],
  nodes:[],attempts:[],providerThreads:[],providerTurns:[turn],turnItems:items,subagents:[]
});

function harness(create,data,visible=data.length) {
  let now=3000,timer,visibility;
  const callbacks=new Map();
  const page={hidden:false,addEventListener(k,f){visibility=f},removeEventListener(){visibility=null}};
  const clock={Date:{now:()=>now},setTimeout(f,ms){
    assert.equal(ms,500);assert.equal(timer,null);timer=f;return 1;
  },clearTimeout(){timer=null}};
  timer=null;
  const workspace={watchRunning(fn){
    fn(new Map([['local',new Set(data.map(p=>p.thread.id))]]));
    return ()=>{};
  }};
  const monitor=create(({threadId},fn)=>{
    assert.ok(!callbacks.has(threadId));
    callbacks.set(threadId,fn);fn(data[Number(threadId)]);
    return ()=>callbacks.delete(threadId);
  },page,clock,workspace);
  const stores=data.slice(0,visible).map(p=>monitor(target(p.thread.id)));
  let notifications=0;
  const off=stores.map(store=>store.subscribe(()=>notifications++));
  return {
    get:(id=0)=>stores[id].get().info,
    push(id){callbacks.get(String(id))(data[id])},
    tick(){const f=timer;timer=null;now+=500;f()},
    show(value){page.hidden=!value;visibility()},
    stats:()=>({subscriptions:callbacks.size,timer:!!timer,notifications}),
    close(){off.forEach(stop=>stop());assert.equal(timer,null);assert.equal(callbacks.size,0);assert.equal(visibility,null)}
  };
}

// Compare every incremental result against an independent, uncached snapshot.
{
  const cache={},report={id:'turn',sample:{from:1000,at:2500,output:30,reasoning:15}};
  const p=projection(0,[check,edit('shared.cs'),text('a')]);
  function compare(){
    const result=summarize(p,3000,report,cache);
    assert.deepEqual(result,summarize(p,3000,report));
    return result;
  }
  assert.equal(compare().review.status,'stale');
  for(const body of ['a测','a测\uD83D','a测😀','a测😀中文','b改写后的消息','b','', '  ','输出']){
    p.turnItems=p.turnItems.with(-1,text(body));compare();
  }
  p.turnItems.push({...check,id:'retry',startedAt:2000,completedAt:2200});
  assert.equal(compare().review.status,'passed');
  p.turnItems.push({type:'compaction',runId:'r',status:'completed',startedAt:1900,completedAt:2300});
  assert.equal(compare().reported.waitMs,400);
  p.turnItems=p.turnItems.with(0,{...check,exitCode:1}).with(1,edit('other.cs')).with(2,text('输出继续'));
  assert.deepEqual(compare().review.files,['other.cs']);
  p.turnItems=p.turnItems.slice(0,3);
  assert.equal(compare().review.status,'failed');
  assert.equal(cache.reset,true);
  p.turnItems.unshift(edit('before.cs','earlier'));
  assert.deepEqual(compare().review.files,['before.cs','other.cs']);
  p.providerTurns=[{...turn,tokenUsage:{...turn.tokenUsage,inputTokens:400}}];
  assert.equal(compare().input,400);
  p.runs=[{...run,activeAttemptId:'retry'}];compare();assert.equal(cache.reset,true);
  p.runs=[{...run,status:'rolled_back'},{...run,id:'next'}];
  assert.equal(compare().review.status,null);
  p.runs=[];p.turnItems=[{...text('native'),providerTurnId:'turn'}];compare();
}

// A stable projection must not touch array indices. Replacing its tail
// still has to notice a middle rewrite in the same batch.
{
  let itemReads=0,usageReads=0;
  const items=[...Array.from({length:20000},(_,id)=>({id,runId:'old',type:'reasoning'})),
    edit('old.cs'),text('starting')];
  const history=Array.from({length:500},(_,id)=>({...turn,id:'history-'+id,
    get turnTokenUsage(){
      usageReads++;
      return {inputTokens:2,cachedInputTokens:1,outputTokens:1,reasoningTokens:0,usageStatus:'complete'};
    }
  }));
  const last={...turn,turnTokenUsage:{inputTokens:1,cachedInputTokens:0,outputTokens:1,usageStatus:'complete'}};
  const p={...projection(0,new Proxy(items,{get(target,key,receiver){
    if(typeof key==='string'&&/^\d+$/.test(key))itemReads++;
    return Reflect.get(target,key,receiver);
  }})),providerTurns:[...history,last]};
  const cache={};
  assert.equal(summarize(p,3000,null,cache).input,1001);
  itemReads=usageReads=0;
  const current=summarize(p,3100,null,cache);
  assert.equal(current.input,1001);
  assert.equal(itemReads,0);
  assert.equal(usageReads,0);
  p.providerTurns=p.providerTurns.with(-1,{...last,turnTokenUsage:{...last.turnTokenUsage,inputTokens:5}});
  assert.equal(summarize(p,3200,null,cache).input,1005);
  assert.equal(usageReads,0);
  p.providerTurns=p.providerTurns.with(10,{...last,id:'replaced'});
  p.turnItems=items.with(-2,edit('new.cs')).with(-1,text('starting now'));
  const result=summarize(p,3300,null,cache);
  assert.equal(result.input,1004);
  assert.deepEqual(result.review.files,['new.cs']);
}

// Instrument event fields, not wall time. Text-only updates must not re-read
// old events, re-run file analysis or rebuild a finished set of agents.
{
  let scanned=0,pathReads=0;
  const history=Array.from({length:20000},(_,id)=>({id,runId:'old',get type(){scanned++;return 'reasoning'}}));
  const file={...edit('a.cs'),get fileName(){pathReads++;return 'a.cs'}};
  const data=[0,1].map(i=>projection(i,[...history,file,text('x')]));
  data[0].subagents=Array.from({length:24},(_,id)=>({id,runId:'r',status:'completed',startedAt:100,completedAt:500}));
  const h=harness(createMonitor,data,1);
  h.tick();
  const before=h.get(),collision=conflicts.read(key(0));
  assert.ok(scanned>=40000&&pathReads>0&&collision.length===1);
  scanned=pathReads=0;
  function send(body){
    for(const [id,p] of data.entries()){
      p.turnItems=p.turnItems.with(-1,text(body));
      for(let j=0;j<100;j++)h.push(id);
    }
    h.tick();
  }
  send('x'.repeat(100000));
  h.tick(); // no new text during this half-second
  const codePointAt=String.prototype.codePointAt;
  let units=0;
  String.prototype.codePointAt=function(i){units++;return codePointAt.call(this,i)};
  try{send('x'.repeat(100000)+'你好')}finally{String.prototype.codePointAt=codePointAt}
  assert.equal(units,2,'only the appended characters should be classified');
  // The quiet half-second is part of this one-second window.
  assert.ok(Math.abs(h.get().rate-1.76)<1e-6);
  send('y'.repeat(100010));
  assert.equal(h.get().rate,null,'a rewrite is not generated output');
  assert.equal(h.get().review,before.review);
  assert.equal(h.get().workers,before.workers);
  assert.equal(h.get().chart,before.chart);
  assert.equal(conflicts.read(key(0)),collision);
  assert.equal(scanned+pathReads,0);
  data[1].turnItems=data[1].turnItems.with(-2,edit('renamed.cs'));
  send('changed');
  assert.equal(conflicts.all().length,0);
  data[1].turnItems.push(edit('a.cs','next'));
  h.push(1);h.tick();
  assert.equal(conflicts.all().length,1);
  data[0].subagents=data[0].subagents.with(0,{...data[0].subagents[0],status:'running',completedAt:null});
  h.push(0);h.tick();
  assert.equal(h.get().parallel,true);
  assert.equal(h.get().workers[1],before.workers[1]);
  h.show(false);
  const hidden=h.stats();
  assert.equal(hidden.subscriptions,1);assert.equal(hidden.timer,false);
  for(let i=0;i<10000;i++)h.push(0);
  assert.deepEqual(h.stats(),hidden);
  h.show(true);h.tick();
  assert.equal(conflicts.all().length,1);
  h.close();
  assert.equal(conflicts.all().length,0);
}

// Log deltas may reuse the review, but tool timing and failure status stay live.
{
  const cache={};
  let reads=0;
  const old={runId:'past',get type(){reads++;return 'reasoning'}};
  const running={...check,status:'running',completedAt:null,exitCode:undefined};
  const compact={type:'compaction',runId:'r',status:'completed',startedAt:1050,completedAt:1100};
  const p=projection(0,[old,compact,running]);
  const before=summarize(p,2000,null,cache);
  reads=0;
  for(let i=1;i<=50;i++){
    p.turnItems=p.turnItems.with(-1,{...running,output:'line'.repeat(i),updatedAt:2000+i});
    const next=summarize(p,2000+i,null,cache);
    assert.equal(next.review,before.review);
    assert.equal(next.tool,before.tool+i);
  }
  assert.equal(reads,0);
  p.turnItems=p.turnItems.with(-1,{...running,input:'npm run build'});
  assert.equal(summarize(p,2200,null,cache).review.rows[0].kind,'build');
  p.turnItems=p.turnItems.with(-1,{...check,exitCode:1});
  const after=summarize(p,2300,null,cache);
  assert.equal(after.review.status,'failed');
  assert.deepEqual(after,summarize(p,2300));
}

// Same-sized command batches must refresh queue attribution when a
// recent command changes. Events older than the 12-command window are ignored.
{
  const items=Array.from({length:13},(_,i)=>({...check,id:'command-'+i,input:'npm test -- '+i,startedAt:1300+i}));
  const data=[projection(0,items)];
  const h=harness(createMonitor,data);
  const record=()=>commandIndex.forEnvironment('local').find(rec=>rec.threadId==='0');
  assert.deepEqual(record().commands.map(c=>c.id),items.slice(1).map(c=>c.id));
  let notifications=0;
  const stop=commandIndex.subscribe(()=>notifications++);
  data[0].turnItems=items.with(0,{...items[0],input:'npm run build'});
  h.push(0);h.tick();
  assert.equal(notifications,0);
  data[0].turnItems=data[0].turnItems.with(1,{...items[1],input:'npm run lint'});
  h.push(0);h.tick();
  assert.equal(notifications,1);
  assert.equal(record().commands[0].norm,'npm run lint');
  data[0].turnItems=data[0].turnItems.with(1,{...items[1],id:'replacement',input:'npm run lint'});
  h.push(0);h.tick();
  assert.equal(notifications,2);
  assert.equal(record().commands[0].id,'replacement');
  data[0].turnItems=[text('commands rolled back')];
  h.push(0);h.tick();
  assert.equal(record(),undefined);
  assert.equal(notifications,3);
  stop();
  h.close();
}

// A long request can accumulate many short waits with no usage report.
// The folded waits still contribute their full time when the report arrives.
{
  const noUsage={...turn,tokenUsage:undefined};
  const data=[{...projection(0,[]),providerTurns:[noUsage]}];
  const h=harness(createMonitor,data);
  const count=96;
  for(let i=0;i<count;i++){
    data[0].runs=[{...run,status:'waiting'}];h.push(0);h.tick();
    data[0].runs=[run];h.push(0);h.tick();
  }
  const at=3000+count*1000;
  const waitMs=count*500;
  const report=(updatedAt,outputTokens)=>{
    data[0].providerTurns=[{...turn,tokenUsage:{updatedAt,outputTokens,reasoningOutputTokens:0}}];
    h.push(0);h.tick();
    return h.get().reported;
  };
  const first=report(at,(at-turn.startedAt-waitMs)/10);
  assert.equal(first.waitMs,waitMs);
  assert.equal(first.waitTruncated,true);
  assert.equal(first.rate,100);
  assert.deepEqual(report(at+1000,100),{from:at,at:at+1000,ms:1000,waitMs:0,output:100,reasoning:0,rate:100});
  h.close();
}

// Multiple collisions, renames, aliases, title changes, environment and worktree moves.
{
  const idx=createConflictIndex(),root='F:/repo';
  let allChanges=0,cChanges=0;
  const offAll=idx.listenAll(()=>allChanges++),offC=idx.listen('c',()=>cChanges++);
  const update=(id,files,extra)=>idx.update(id,{files,runId:'r',title:id,env:'e',root,...extra});
  update('a',['a.cs','A.cs','b.cs']);update('b',['a.cs']);update('c',['b.cs']);
  const c=idx.read('c');
  assert.equal(idx.all().length,2);
  assert.equal(allChanges,0);
  await Promise.resolve();
  assert.equal(allChanges,1);
  assert.equal(cChanges,1);
  update('a',['a.cs','A.cs','b.cs','other.cs']);
  await Promise.resolve();
  assert.equal(idx.read('c'),c);
  assert.equal(allChanges,1);
  update('b',['a.cs'],{title:'transitional',runId:'r2'});
  update('b',['a.cs'],{title:'new',runId:'r2'});
  assert.equal(idx.read('a')[0].owners[1].title,'new');
  assert.equal(idx.read('c'),c);
  await Promise.resolve();
  assert.equal(allChanges,2);
  assert.equal(cChanges,1);
  update('b',['a.cs'],{env:'remote'});assert.equal(idx.all().length,1);
  update('b',['a.cs'],{root:'F:/copy'});assert.equal(idx.all().length,1);
  update('b',['a.cs']);assert.equal(idx.all().length,2);
  update('b',['a.cs','b.cs']);assert.equal(idx.read('c')[0].owners.length,3);
  idx.update('a',null);assert.equal(idx.read('c')[0].owners.length,2);
  idx.update('b',null);assert.equal(idx.all().length,0);assert.equal(idx.read('c'),undefined);
  idx.update('c',null);offC();offAll();
}
console.log('Passed: incremental equivalence, long histories, command attribution, folded waits and batched conflict notifications.');

// Optional comparison against the exact source saved before the upgrade.
// Keep machine-dependent timings out of the deterministic checks above.
if(process.argv.includes('--bench')){
  const fs=await import('node:fs');
  const baselinePath=new URL('./rollback-before-phase4/monitor.mjs',import.meta.url);
  if(!fs.existsSync(baselinePath)){
    console.error('Optional benchmark baseline not found (./rollback-before-phase4/monitor.mjs).');
    process.exit(1);
  }
  const baseline=await import('./rollback-before-phase4/monitor.mjs');
  const oldIndex=await import('./rollback-before-phase4/runs.mjs');
  function samples(fn,prepare){
    const times=[];
    for(let i=0;i<125;i++){
      prepare?.(i);
      const start=performance.now();
      fn(i);
      if(i>=25)times.push(performance.now()-start);
    }
    times.sort((a,b)=>a-b);
    return [times[49],times[94]];
  }
  function stream(create,n,visible,history,chars){
    const data=Array.from({length:n},(_,id)=>projection(id,[
      ...Array.from({length:history},(_,i)=>({id:i,type:'reasoning',runId:'old'})),
      edit('shared.cs'),text('x'.repeat(chars))]));
    const h=harness(create,data,visible);
    const result=samples(()=>{
      for(let id=0;id<n;id++)for(let i=0;i<20;i++)h.push(id);
      h.tick();
    },()=>{
      for(const p of data)p.turnItems=p.turnItems.with(-1,text(p.turnItems.at(-1).text+'测试ab'));
    });
    h.close();
    return result;
  }
  function files(create){
    const idx=create();
    const rows=Array.from({length:16},(_,id)=>({env:'local',title:String(id),runId:'r',root:'F:/repo',
      files:Array.from({length:120},(_,i)=>(i<4?'common':String(id))+'/'+i+'.cs')}));
    rows.forEach((r,i)=>idx.update(i,r));
    let next;
    return samples(()=>idx.update(0,next),i=>{next={...rows[0],files:rows[0].files.with(-1,'edit-'+i+'.cs')}});
  }
  const cases={
    single:m=>stream(m.createMonitor,1,1,1000,2000),
    longText:m=>stream(m.createMonitor,1,1,1000,100000),
    parallel:m=>stream(m.createMonitor,9,9,20000,2000),
    background:m=>stream(m.createMonitor,9,1,20000,2000),
    fileIndex:m=>files(m.createConflictIndex)
  };
  const versions={before:{...baseline,...oldIndex},after:{createMonitor,createConflictIndex}};
  for(const [label,test] of Object.entries(cases)){
    const results={before:[],after:[]};
    for(const name of ['before','after','after','before','before','after']){
      global.gc?.();
      results[name].push(test(versions[name]));
    }
    const median=(rows,i)=>+rows.map(r=>r[i]).sort((a,b)=>a-b)[1].toFixed(4);
    console.log(JSON.stringify({label,...Object.fromEntries(Object.entries(results).map(([name,rows])=>
      [name,{median:median(rows,0),p95:median(rows,1)}]))}));
  }
}
