import assert from 'node:assert/strict';
import {statusLabel,graphData,timelineEvents,destination,createTimelineIndex,createWidgets} from './widgets.mjs';
import {activity,createMonitor,checkCommand,summarize} from './monitor.mjs';
import {groupNavigation} from './adapters/6746.mjs';

const thread={id:'a',environmentId:'local',latestRun:{runId:'r',status:'completed'}};
const hint={id:'r',phase:'推理中',stale:true};
for(const [state,expected] of Object.entries({input:'待回答',approval:'待审批',working:'推理中',failed:'失败',ready:'待复验'}))
  assert.equal(statusLabel(thread,state,hint)[0],expected);
assert.equal(statusLabel(thread,'ready',{...hint,id:'old'}),null);
assert.equal(statusLabel({...thread,blockedOnThreadWait:true},'waiting',hint)[0],'等子任务');
assert.equal(activity.key(thread),activity.key({environmentId:'local',threadId:'a'}));
assert.notEqual(activity.key(thread),activity.key({...thread,environmentId:'other'}));
const audit={runs:[{id:'r',status:'completed',providerThreadId:'one',requestedAt:50,completedAt:550}],thread,
  attempts:[],nodes:[],providerThreads:[{id:'one'}],providerTurns:[],turnItems:[],subagents:[]};
const check={type:'command_execution',input:'dotnet build',runId:'r',id:'build',status:'completed',exitCode:0};
const edit={type:'file_change',runId:'r',status:'completed',id:'edit',fileName:'a.cs',ordinal:4};
for(const [items,expected] of [[[edit],false],[[check,edit],true],[[edit,check],false],[[check,edit,check],false],
    [[{...check,exitCode:1},edit],false],[[{...check,runId:'x'},edit],false],[[{...check,input:'echo dotnet test'},edit],false]]){
  assert.equal(summarize({...audit,turnItems:items},600).stale,expected);
}
for(let i=1;i<=52;i++){
  audit.providerTurns.push({providerThreadId:'one',tokenUsage:{usedTokens:100*i,maxTokens:10000,updatedAt:i}});
}
audit.providerTurns.push({providerThreadId:'two',tokenUsage:{usedTokens:90000,maxTokens:100000,updatedAt:90}});
const compression={id:'compact',runId:'r',type:'compaction',status:'completed',beforeTokenCount:5200,afterTokenCount:1200,completedAt:70};
audit.turnItems=[check,edit,compression,{...compression,providerThreadId:'two',afterTokenCount:200},{...compression,status:'failed'}];
const page={hidden:false,addEventListener(){},removeEventListener(){}};
const monitor=createMonitor((t,fn)=>{fn(audit);return ()=>{}},page,{Date:{now:()=>600},setTimeout(){throw Error('idle timer')}});
const store=monitor({environmentId:'local',threadId:'a'});
const stop=store.subscribe(()=>{});
const chart=store.get().info.chart;
assert.equal(chart.points.length,32);
assert.equal(chart.count,1);
assert.equal(chart.points.at(-1).used,1200);
assert.equal(graphData(chart).remaining,8800);
assert.equal(graphData(chart,{usedTokens:1300,maxTokens:5000}).remaining,3700);
assert.equal(graphData(chart,{usedTokens:1234}).remaining,null);
assert.equal(graphData(chart,{usedTokens:0,maxTokens:1000}).remaining,1000);
assert.equal(graphData({}),null);
assert.equal(graphData(chart,{usedTokens:2222}).values.length,32);
assert.ok(graphData(chart).line.flat().every(Number.isFinite));
stop();
assert.equal(activity.read(activity.key(thread)).stale,true);

const work=item=>({id:'step:'+item.id,kind:'work',entry:{id:item.id,projectedItem:{item}}});
const question={kind:'message',id:'user',message:{role:'user',text:'请修复坐标'}};
const failed={...check,id:'fail',exitCode:1};
const list=[question,work(check),work(edit),work(failed),work(compression)];
const events=timelineEvents(list,checkCommand);
assert.deepEqual(events.map(e=>e.type),['compact','error','edit','check','ask']);
assert.equal(timelineEvents(list,checkCommand,50,'error')[0].itemId,'fail');
assert.equal(timelineEvents(list,checkCommand,2).length,2);
const change=events[2];
assert.deepEqual(destination([{id:'row',kind:'turn-fold',runId:'r',expanded:false}],change),{index:0,turn:'r'});
const group={kind:'work-toggle',groupId:'g',id:'group',t3Entries:[work(edit).entry]};
assert.deepEqual(destination([question,group],change),{index:1,group:'g',row:'group'});
assert.deepEqual(destination([question,{...group,expanded:true},{kind:'work',groupedEntries:group.t3Entries}],change),{index:2});
assert.deepEqual(destination([question],events.at(-1)),{index:0});
assert.equal(destination([],change),undefined);

let classified=0,formatted=0;
const index=createTimelineIndex(item=>{classified++;return checkCommand(item)});
const eventCount=5637;
const large=Array.from({length:eventCount},(_,i)=>({
  ...work({...check,id:'command-'+i}),get createdAt(){formatted++;return 1000+i}
}));
const coldStart=performance.now();
const initial=index.update(large);
assert.deepEqual(index.page('failed',0,80),[]);
const coldTime=performance.now()-coldStart;
assert.equal(classified,eventCount);
assert.equal(formatted,0);

const changed=large.with(2011,work({...check,id:'command-2011',status:'failed'}));
const middle=index.update(changed);
assert.ok(middle>initial);
assert.deepEqual(index.page('failed',0,80).map(e=>e.itemId),['command-2011']);
changed[3000].entry.projectedItem.item.outputIndicatesFailure=true;
assert.ok(index.update(changed)>middle);
assert.deepEqual(index.page('failed',0,80).map(e=>e.itemId),['command-3000','command-2011']);
changed[821].entry.projectedItem.item.exitCode=31;
index.update(changed);
assert.equal(index.page('failed',2,3)[0].label,'退出 31 · dotnet build');
assert.equal(index.count('check'),eventCount-3);
assert.equal(index.count('all'),eventCount);
assert.equal(classified,eventCount);
assert.equal(formatted,2);

const repetitions=1000;
const warmStart=performance.now();
for(let i=0;i<repetitions;i++)index.page('failed',0,80);
const warmTime=(performance.now()-warmStart)/repetitions;
assert.equal(formatted,2);
const firstPage=index.page('all',0,80);
const secondPage=index.page('all',80,160);
assert.equal(formatted,162);
assert.equal(index.page('all',0,1)[0],firstPage[0]);
assert.equal(index.page('all',80,81)[0],secondPage[0]);
assert.equal(formatted,162);

index.update([question,...changed,work(compression)]);
assert.equal(index.page('all',0,1)[0].type,'compact');
assert.equal(index.page('all',1,2)[0],firstPage[0]);
assert.equal(index.count('question'),1);
index.update([question,...changed.slice(0,10)]);
assert.equal(index.count('failed'),0);
assert.equal(index.find('command-3000'),undefined);

// Drive the real component functions and their mount effects without a DOM.
const effects=[],subscriptions=[];
const React={
  createElement:(type,props,...children)=>({type,props:{...props,children}}),
  isValidElement:value=>!!value?.props,
  memo:(component,compare)=>Object.assign(component,{compare}),
  useState:value=>[value,()=>{}],useMemo:fn=>fn(),useCallback:fn=>fn,useRef:current=>({current}),
  useEffect(){},useLayoutEffect:fn=>effects.push(fn),
  useSyncExternalStore(subscribe,get){subscriptions.push(subscribe);return get()}
};
const key=activity.key(thread);
const listeners=new Set();
let queued={running:{id:'job',stage:'compile',progress:{pct:62}},queued:0,waitingLease:0,stalled:false,
  stage:'compile',label:'checks',text:'编译 62%',tooltip:'正在编译 checks',tone:'active',pct:62};
let shared;
const queueStore={readBadge:()=>queued,listenBadge:(k,fn)=>{
  assert.equal(k,key);listeners.add(fn);return ()=>listeners.delete(fn);
}};
const widgets=createWidgets({React,activity,checkCommand,conflicts:{read:()=>shared,listen:()=>()=>{}}},null,queueStore);
const statusProps={thread,state:'working',fallback:'native'};
const badge=()=>widgets.status(statusProps).props;
assert.equal(badge()['data-t3-status'],'编译 62%');
assert.equal(badge().title,'正在编译 checks');
assert.ok(widgets.status.compare(statusProps,{...statusProps,thread:{...thread,title:'renamed',latestRun:{...thread.latestRun}}}));
assert.ok(!widgets.status.compare(statusProps,{...statusProps,thread:{...thread,runningSubagentCount:1}}));

let stageChange;
const unlisten=subscriptions.at(-1)(()=>{stageChange=badge()});
queued={...queued,stage:'link',text:'链接 62%',tooltip:'正在链接 checks',tone:'wait'};
for(const notify of listeners)notify();
assert.equal(stageChange['data-t3-status'],'链接 62%');
assert.equal(stageChange.title,'正在链接 checks');
assert.match(stageChange.style.color,/warning-foreground/);
unlisten();

shared=[{path:'src/a.cs',owners:[{key,runId:'r',title:'this'},{key:'other',runId:'o',title:'other'}]}];
const approval=widgets.status({...statusProps,state:'approval'}).props;
assert.equal(approval['data-t3-status'],'待审批');
assert.equal(approval.title,'待审批');
assert.match(badge().title,/src\/a\.cs/);
shared=undefined;
queued={running:{id:'job',label:'checks',stage:'compile',progress:{pct:62}},queued:0,waitingLease:0,stalled:false};
assert.equal(badge()['data-t3-status'],'编译 62%');
assert.match(badge().title,/编译 62% · checks/);

const seeks=[];
function mountTimeline(entries,rows=entries,extra={}){
  const surface=widgets.timeline({target:thread,entries,rows,jump:e=>seeks.push(e.rowIndex),...extra});
  surface.type(surface.props);
  const dispose=effects.splice(0).map(commit=>commit());
  return ()=>{for(const cleanup of dispose.reverse())cleanup?.()};
}
const fullCommand='echo '+ 'long-argument '.repeat(18)+'--tail=preserved';
const commandEntry=work({...check,id:'locate',input:fullCommand});
assert.equal(widgets.locate(thread,'locate'),false);
const pending=widgets.locate.whenMounted(key,'locate');
assert.equal(widgets.locate.whenMounted(thread,'locate'),pending);
const unmount=mountTimeline([question,commandEntry]);
assert.equal(await pending,true);
assert.deepEqual(seeks,[1]);
assert.equal(widgets.locate.command(thread,'locate'),fullCommand);
assert.equal(widgets.locate(thread,'locate'),true);
unmount();
assert.equal(widgets.locate(thread,'locate'),false);
assert.equal(await widgets.locate.whenMounted(thread,'locate',1),false);
mountTimeline([commandEntry])();
assert.deepEqual(seeks,[1,1]);

let opens=0;
const folded=widgets.locate.whenMounted(thread,'locate');
mountTimeline([commandEntry],[{kind:'turn-fold',runId:'r'}],{openTurn:()=>opens++})();
assert.equal(await folded,true);
assert.equal(opens,1);

let release,position;
const nav=groupNavigation({useLayoutEffect:fn=>{release=fn()}});
const view={scrollPositions:new Map()};
nav.seek(view,'group','edit');
assert.deepEqual(view.scrollPositions.get('group'),{entryId:'edit',offset:0});
nav.useList(view,'group',[check,edit],{current:{scrollToIndex:({index})=>position=index}});
nav.seek(view,'group','edit');
assert.equal(position,1);
release();
nav.seek(view,'group','build');
assert.equal(view.scrollPositions.get('group').entryId,'build');
console.log('Status, compaction, incremental timeline indexing and delayed virtual row navigation passed.');
console.log(eventCount+' items. Initial index + failure filter '+coldTime.toFixed(3)+' ms. Indexed failure filter '+
  (warmTime*1000).toFixed(2)+' µs mean ('+repetitions+' reads, 3 matches).');
