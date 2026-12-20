import assert from 'node:assert/strict';
import {statusLabel,graphData,timelineEvents,destination} from './widgets.mjs';
import {activity,createMonitor,checkCommand,summarize} from './monitor.mjs';
import {groupNavigation} from './adapters/6517.mjs';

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
console.log('Status, thread isolation, provider history, compaction, event filtering and virtual row navigation passed.');
