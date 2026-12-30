import {pathToFileURL} from 'node:url';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import * as adapter from './adapters/6746.mjs';
import {createPluginSlot} from './plugin-slot.mjs';
const root=fs.realpathSync.native(import.meta.dirname);
const frontDir=path.join(root,adapter.directory);
if(!fs.existsSync(frontDir))throw Error('Missing generated frontend directory '+adapter.directory+'. Run "npm run install-plugin" first.');
const front=pathToFileURL(frontDir+path.sep).href;
const temp=fs.mkdtempSync(path.join(root,'ui-test-'));
const staged=process.argv.includes('--source');
if(staged){
  const {pluginFiles}=await import('./frontend.mjs');
  fs.mkdirSync(path.join(temp,'assets'));
  for(const [name,bytes] of pluginFiles(root,adapter,front))fs.writeFileSync(path.join(temp,name),bytes,{flag:'wx'});
}
const plugin=staged?'./assets/t3-plugins-v1.js':front+'assets/t3-plugins-v1.js';
const html='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src file:; connect-src '+ "'none'" +'; style-src '+ "'unsafe-inline'" +'; script-src file: '+ "'unsafe-inline'" +'"><div id="app"></div><output id="test">PENDING</output><script>window.onerror=(m,f,l,c)=>document.querySelector("output").textContent=[m,f,l,c].join(" ")</script><script type="module">'+
`const out=document.getElementById('test');
window.onerror=(m,f,l,c)=>out.textContent=[m,f,l,c].join(' ');
window.onunhandledrejection=e=>out.textContent=e.reason.stack;
const createSlot=${createPluginSlot.toString()};
out.textContent="start";import {KK as SH,vH as hH,TA as aD} from '${front+adapter.react}';
import {nS as tS,sS as aS,Fx as Wp,rS as nS} from '${front+adapter.store}';
if(typeof nS.environmentThreadsAtom!=='function')throw Error('Missing environment threads');
if(!aS||typeof Wp.projectAtom!=='function'||typeof tS.threadAtom!=='function'||typeof aD.subscribe!=='function'||typeof aD.get!=='function')throw Error('Missing thread store');
out.textContent="modules";import * as chat from '${front+adapter.chat}';
out.textContent="chat";const react=SH(), ui=hH().createRoot(document.getElementById('app'));
const base=Date.now()-10000;
const projection=id=>({
 thread:{id},runs:[{id:'r',rootNodeId:'n',status:'running',requestedAt:{epochMilliseconds:base}}],
 attempts:[],nodes:[],providerThreads:[],providerTurns:[{id:'turn-'+id,nodeId:'n',nativeTurnRef:{driver:'codex'},startedAt:base,
   tokenUsage:{inputTokens:100,cachedInputTokens:id==='p'?75:89,outputTokens:12,reasoningOutputTokens:0,updatedAt:base+5000}}],
 turnItems:[],subagents:id==='p'?[{id:'a',runId:'r',status:'running',title:'Helper',childThreadId:'child'}]:[]
});
const p=projection('p'), child=projection('child');
const listeners=new Map();
const observe=(t,notify)=>{
 if(listeners.has(t.threadId))throw Error('duplicate subscription');
 listeners.set(t.threadId,notify);notify(t.threadId==='p'?p:child);
 return ()=>listeners.delete(t.threadId);
};
const workspace={watchRunning(fn){fn(new Map([['env',new Set(['p','child'])]]));return ()=>{}},
 watchThreads(env,fn){fn([]);return ()=>{}},projectRoot:()=>'/repo'};
const View=createSlot(react,observe,()=>import('${plugin}'),workspace);
const render=()=>ui.render(react.createElement(View,{target:{environmentId:'env',threadId:'p'}}));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
render(); await wait(600);
const b=document.querySelector('button');
if(!b||!b.textContent.includes('75.0%'))throw Error('missing running view');
b.click();await wait(70);
if(!document.querySelector('#app').innerText.includes('89.0%'))throw Error('missing child');
const panel=document.querySelector('[data-t3-metrics]');
const details=panel.querySelector('[data-t3-details]');
const tps=()=>b.querySelector('[data-t3-tps]').textContent;
const childTps=()=>panel.querySelectorAll('[data-t3-tps]')[1].textContent;
const reportedTps=i=>panel.querySelectorAll('[data-t3-reported]')[i];
if(reportedTps(0).textContent!=='上报 TPS —'||reportedTps(1).textContent!=='上报 TPS —')throw Error('unpaired report');
if(!details||details.children.length!==4||tps()!=='TPS —')throw Error('missing detail fields or unexpected idle TPS');
for(const width of [320,510,880]){
  panel.style.width=width+'px';
  await wait(20);
  if([b,details].some(el=>el.scrollWidth>el.clientWidth+1))throw Error('overflow '+width);
  if(/·|未结算时|未上报|最近请求|本轮累计|均速|均 ≈/.test(panel.innerText))throw Error('unwanted label');
}
Object.assign(p.providerTurns[0].tokenUsage,{outputTokens:160,reasoningOutputTokens:130,updatedAt:base+7000});
Object.assign(child.providerTurns[0].tokenUsage,{outputTokens:45,reasoningOutputTokens:45,updatedAt:base+6000});
for(let i=1;i<=5;i++){
 p.turnItems=[{type:'assistant_message',runId:'r',startedAt:Date.now(),text:'测试 hello '.repeat(i*4),status:'running'}];
 child.turnItems=[{...p.turnItems[0],id:'child-message',text:'a'.repeat(i*40)}];
 listeners.get('p')(p);
 listeners.get('child')(child);
 await wait(300);
}
if(!/^TPS [1-9][0-9]*[.][0-9]$/.test(tps())) throw Error('missing speed '+b.textContent);
const combined=Number(b.textContent.split('Σ ')[1]);
if(reportedTps(0).textContent!=='上报 TPS 80.0'||reportedTps(1).textContent!=='上报 TPS 45.0'||!reportedTps(0).title.includes('130 个推理'))throw Error('reported TPS or reasoning count '+reportedTps(0).textContent+' / '+reportedTps(1).textContent+' '+reportedTps(0).title);
if(!Number.isFinite(combined)||!(Number(childTps().slice(4))>0)||
   Math.abs(combined-Number(tps().slice(4))-Number(childTps().slice(4)))>0.11) throw Error('incorrect combined TPS');
const originalMain=tps(),originalChild=childTps();
await wait(1600);
if(panel.querySelectorAll('[data-t3-held]').length!==2||tps()!==originalMain||childTps()!==originalChild||
   /沿用|推测|估算|TPS ≈/.test(panel.innerText))throw Error('held speeds changed or annotated');
const heldTps=tps();
for(let i=1;i<=5;i++){
 child.turnItems[0]={...child.turnItems[0],text:'a'.repeat(200+i*50)};
 listeners.get('child')(child);
 await wait(300);
}
const resumedTotal=Number(b.textContent.split('Σ ')[1]);
if(tps()!==heldTps||!b.querySelector('[data-t3-held]')||panel.querySelectorAll('[data-t3-held]').length!==1||
   !(Number(childTps().slice(4))>0)||!Number.isFinite(resumedTotal)||
   Math.abs(resumedTotal-Number(tps().slice(4))-Number(childTps().slice(4)))>0.11)throw Error('incorrect held + live total');
child.runs[0].status='completed';child.runs[0].completedAt=Date.now();
const previousTitles=[reportedTps(0).title,reportedTps(1).title];
delete child.providerTurns[0].tokenUsage;
listeners.get('child')(child);
p.runs[0].status='completed';p.runs[0].completedAt=base+12000;
Object.assign(p.providerTurns[0].tokenUsage,{updatedAt:base+11000,outputTokens:0,reasoningOutputTokens:0});
p.providerTurns[0].turnTokenUsage={usageStatus:'complete',inputTokens:400,cachedInputTokens:200,outputTokens:240};
listeners.get('p')(p);
await wait(700);
if(tps()!=='TPS —'||b.textContent.includes('均')||!b.textContent.includes('50.0%'))throw Error('wrong completed view');
if(childTps()!=='TPS —'||b.textContent.includes('Σ'))throw Error('completed child still contributing');
if(reportedTps(0).textContent!=='上报 TPS 80.0'||reportedTps(1).textContent!=='上报 TPS 45.0')throw Error('settlement replaced reported speeds with run averages');
if(previousTitles.some((title,i)=>reportedTps(i).title!==title))throw Error('settlement changed report tooltip');
Object.assign(child.runs[0],{status:'running',completedAt:null});
child.turnItems=[];
listeners.get('child')(child);
if(details.children.length!==4||panel.innerText.includes('本轮累计'))throw Error('redundant summary');
b.click();await wait(60);
if(panel.querySelector('[data-t3-details]'))throw Error('collapse');
const h=react.createElement;
const Auxiliary=createSlot(react,undefined,()=>import('${plugin}'));
const target={environmentId:'env',threadId:'p'};
const thread={environmentId:'env',id:'p',latestRun:{runId:'r',status:'completed'}};
const question={kind:'message',id:'q',message:{role:'user',text:'修复坐标'}};
const file={kind:'work',id:'edit',entry:{id:'item',structuredPayload:{id:'item',runId:'r',type:'file_change',fileName:'Terrain.cs',status:'completed'}}};
const entries=[question,file];
let result=-1;
function Harness({gutter}){
 const [fold,setFold]=react.useState(true),[group,setGroup]=react.useState(false);
 const rows=fold?[question,{kind:'turn-fold',runId:'r'}]:[question,{id:'tools',kind:'work-toggle',groupId:'g',t3Entries:[file.entry],expanded:group},
   ...(group?[{kind:'work',groupedEntries:[file.entry]}]:[])];
 return h('div',{style:{position:'relative',height:600}},
   h(View,{target}),
   h('div',{style:{width:198},id:'right'},h(View,{surface:'context',usage:{usedTokens:23000,maxTokens:100000,autoCompactThreshold:85000},target})),
   h(Auxiliary,{surface:'timeline',target,entries,rows,gutter,jump:e=>{result=e.rowIndex},openTurn:()=>setFold(false),openGroup:()=>setGroup(true)}),
   h(Auxiliary,{surface:'status',state:'input',thread,fallback:'native'}));
}
p.providerTurns.unshift({providerThreadId:'local',tokenUsage:{usedTokens:14000,maxTokens:100000}});
p.providerTurns[1].tokenUsage.usedTokens=23000;
child.providerTurns[0].model='Model Blue';
p.turnItems.push({type:'compaction',runId:'r',status:'completed',beforeTokenCount:40000,afterTokenCount:16000});
ui.render(h(Harness,{gutter:360}));
await wait(750);
const $=q=>document.querySelector(q);
if(!$('[data-t3-status="待回答"]')||!$('[data-t3-timeline="rail"]'))throw Error('native slot missing');
if(listeners.size!==2)throw Error('unexpected background thread subscription');
const board=$('[data-t3-overview]');
const count=k=>Number(board.querySelector('[data-t3-count="'+k+'"] b')?.textContent);
if(!board||count('threads')!==0||count('agents')!==1||!board.querySelector('.gtrend svg'))
 throw Error('global monitor missing or included finished parent '+board?.innerText);
board.querySelector('[data-t3-model="Model Blue"]').click();await wait(40);
if(!board.querySelector('[data-t3-local-detail="Model Blue"]')?.textContent.includes('上报'))throw Error('model drilldown');
board.querySelector('.gitem button').click();await wait(30);
if(!board.querySelector('.gitem [aria-expanded=true]'))throw Error('global task details');
board.querySelector('[aria-label="返回本机总览"]').click();await wait(40);
board.querySelector('[aria-label="切换本机总览"]').click();await wait(30);
if(board.querySelector('[data-t3-model]')||!$('[data-t3-event="edit"]'))throw Error('fold affected timeline');
board.querySelector('[aria-label="切换本机总览"]').click();await wait(30);
ui.render(h(Harness,{gutter:260}));await wait(40);
if(board.scrollWidth>board.clientWidth+1||board.clientWidth!==160||!board.querySelector('[data-t3-model]'))
 throw Error('narrow rail overflow '+board.clientWidth+' '+board.scrollWidth);
ui.render(h(Harness,{gutter:360}));await wait(40);
if(board.querySelector('[data-t3-model]').getBoundingClientRect().bottom>board.getBoundingClientRect().bottom)
 throw Error('model list clipped with normal rail height');
if(!$('#right svg path')||!$('#right').textContent.includes('剩余 77k'))throw Error('context chart');
$('#right button').click();await wait(40);
if(!$('#right').textContent.includes('40k → 16k'))throw Error('compression history');
if($('#right').scrollWidth>199)throw Error('narrow details overflow');
$('[data-t3-event="edit"]').click();await wait(80);
if(result!==2)throw Error('folded timeline navigation '+result);
Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent==='失败').click();await wait(40);
if($('[data-t3-event]'))throw Error('filter');
ui.render(h(Harness,{gutter:18}));await wait(50);
if($('[data-t3-timeline]'))throw Error('rail overlaps narrow chat');
$('[aria-label="切换执行时间轴"]').click();await wait(60);
if(!$('[data-t3-timeline="popup"]'))throw Error('timeline toggle');
if(!$('[data-t3-timeline="popup"] [data-t3-overview]'))throw Error('narrow monitor missing');
document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));await wait(30);
if($('[data-t3-timeline]'))throw Error('escape');
const edit={type:'file_change',id:'edit',status:'completed',fileName:'Terrain.cs',runId:'r',completedAt:base+3000};
const check={type:'command_execution',id:'build',status:'completed',exitCode:0,runId:'r',input:'dotnet build',startedAt:base+2000,completedAt:base+2200};
Object.assign(p.runs[0],{status:'running',completedAt:null});
p.subagents=[{id:'a1',runId:'r',status:'running',startedAt:base+1000,childThreadId:'child',title:'Compile'},
  {id:'a2',runId:'r',status:'completed',startedAt:base+1500,completedAt:base+5200,title:'Test'}];
p.turnItems=[check,edit];
child.turnItems=[edit];
const tool={id:'row',kind:'work',entry:{id:'build',structuredPayload:check}};
const controls=()=>h('div',{style:{width:198},id:'work'},
 h(View,{surface:'work',target}),
 h(Auxiliary,{surface:'timeline',target,rows:[question,tool],entries:[question,tool],gutter:0,jump:e=>result=e.rowIndex}),
 h(Auxiliary,{surface:'status',thread:{...thread,latestRun:{runId:'r',status:'running'}},state:'working',fallback:'native'}));
ui.render(controls());await wait(680);
if(!$('[data-t3-status="同文件 1"]')||!$('[data-t3-conflicts]')?.textContent.includes('Terrain.cs'))throw Error('missing conflict');
if(!$('[data-t3-gantt="2"]')?.textContent.includes('峰值 2')||document.querySelectorAll('[data-t3-span="exec"]').length!==2)throw Error('parallel bars');
if(!$('[data-t3-check="build"]')?.textContent.includes('待复验')||!$('[data-t3-check="test"]')?.textContent.includes('未运行'))throw Error('review stale');
result=-1;$('[data-t3-check="build"]').click();await wait(50);
if(result!==1)throw Error('failed to navigate to check');
if($('#work').scrollWidth>199)throw Error('work panel overflow');
child.turnItems=[];listeners.get('child')(child);
p.turnItems.push({...check,id:'retry',startedAt:base+6000,completedAt:base+8000});listeners.get('p')(p);
await wait(650);
if($('[data-t3-conflicts]')||!$('[data-t3-check="build"]').textContent.includes('通过'))throw Error('stale warning or status');
ui.unmount();
// React releases the old view before it mounts the next thread in this commit.
await Promise.resolve();
if(listeners.size)throw Error('subscription leak');
// Count subscriptions and actual chart renders with the packaged components.
const mod=await import('${plugin}');
let gantts=0,loads=0;
const measuredReact={...react,createElement(type,props,...args){
 if(props?.['data-t3-gantt'])gantts++;
 return h(type,props,...args);
}};
const parent=projection('p');
parent.subagents=Array.from({length:24},(_,i)=>({id:'a'+i,childThreadId:'done'+i,title:'Done '+i,
  runId:'r',status:'completed',startedAt:base+i,completedAt:base+3000+i}));
const history=mod.activate({apiVersion:1,React:measuredReact,observe(t,fn){
 const id=t.threadId;
 if(listeners.has(id))throw Error('duplicate '+id);
 listeners.set(id,fn);
 if(id==='p')fn(parent);
 else {
   loads++;
   const past=projection(id);
   past.runs[0].status='completed';past.runs[0].completedAt=base+6000;
   fn(past);
 }
 return ()=>listeners.delete(id);
}});
const testApp=hH().createRoot(document.getElementById('app'));
testApp.render(h('div',null,h(history,{target}),h(history,{target,surface:'work'})));
await wait(100);
const toggle=$('[data-t3-metrics] button');
toggle.click();await wait(100);
const loadButtons=()=>document.querySelectorAll('[data-t3-load-usage]');
if(loadButtons().length!==24||loads||listeners.size!==1)throw Error('eager history subscriptions');
if(document.querySelectorAll('[data-t3-gantt="24"]').length!==2)throw Error('missing finished charts');
const rendered=gantts;
loadButtons()[2].click();await wait(120);
if(loads!==1||listeners.size!==1||loadButtons().length!==23||!$('#app').innerText.includes('89.0%'))
 throw Error('history did not settle and release');
for(let i=0;i<3;i++){
 parent.turnItems=[{id:'msg',runId:'r',type:'assistant_message',status:'running',text:'hello'.repeat(i+1)}];
 listeners.get('p')(parent);await wait(520);
}
if(gantts!==rendered||loads!==1||listeners.size!==1)throw Error('finished charts or history refreshed');
const retry=parent.subagents[2];
parent.subagents=parent.subagents.with(2,{...retry,status:'running',completedAt:null,attempt:2});
listeners.get('p')(parent);await wait(540);
if(gantts===rendered||!listeners.has('done2'))throw Error('retry did not resume monitoring');
parent.subagents=parent.subagents.with(2,retry);
listeners.get('p')(parent);await wait(540);
if(listeners.size!==1||loadButtons().length!==24)throw Error('finished retry still observed');
toggle.click();await wait(70);testApp.unmount();
if(listeners.size)throw Error('leaked history subscription');
// A keyed React switch releases the old view first. Keep subscriptions,
 // the sampled graph and global model selection through that handoff.
{
 const local=Array.from({length:9},(_,i)=>{
   const d=projection('switch-'+i);
   d.providerTurns[0].model='Model A';
   d.turnItems=[{type:'reasoning',runId:'r',status:'running',providerTurnId:d.providerTurns[0].id}];
   return d;
 });
 const sources=new Map();
 let attached=0,dropped=0,watches=0;
 const selected=mod.activate({apiVersion:1,React:react,observe(t,notify){
   if(sources.has(t.threadId))throw Error('duplicate during switch');
   attached++;sources.set(t.threadId,notify);
   notify(local.find(d=>d.thread.id===t.threadId));
   return ()=>{dropped++;sources.delete(t.threadId)};
 },workspace:{watchRunning(fn){watches++;fn(new Map([['env',new Set(local.map(d=>d.thread.id))]]));return ()=>{}},
   watchThreads(id,fn){fn([]);return ()=>{}}}});
 const side=mod.activate({apiVersion:1,React:react});
 const switching=hH().createRoot(document.getElementById('app'));
 const move=i=>{
   const target={environmentId:'env',threadId:local[i%9].thread.id};
   switching.render(h('div',{style:{position:'relative',height:800}},
     h(selected,{target,key:'v'+i}),h(side,{surface:'timeline',target,entries,rows:[question],gutter:360,key:'nav'+i})));
 };
 move(0);await wait(620);
 for(const d of local){
   d.providerTurns[0].tokenUsage={updatedAt:base+7000,outputTokens:90,reasoningOutputTokens:40};
   sources.get(d.thread.id)(d);
 }
 await wait(2150);
 const rate=()=>$('[data-t3-local-rate]')?.textContent;
 const checkText=()=>{
   if(/沿用|推测|估算|≈|缺测|已测/.test($('[data-t3-overview]').innerText))throw Error('unexpected rate annotation');
 };
 if(rate()!=='180.0')throw Error('missing estimate '+rate());
 if($('[data-t3-metrics] [data-t3-tps]').textContent!=='TPS 20.0')throw Error('missing thread estimate');
 checkText();
 const line=()=>$('[data-t3-overview] .gtrend path:nth-child(2)')?.getAttribute('d');
 const original=line();
 if(!original?.includes('L'))throw Error('missing samples');
 move(1);await wait(55);
 if(rate()!=='180.0'||!line()?.includes('L'))throw Error('lost graph on switch');
 $('[data-t3-model]').click();await wait(50);
 for(let i=2;i<=10;i++){
   move(i);await wait(45);
   if(!$('[data-t3-local-detail="Model A"]')||rate()!=='180.0')throw Error('lost global filter');
 }
 checkText();
 $('[aria-label="返回本机总览"]').click();await wait(50);
 local[1].turnItems=[];
 sources.get(local[1].thread.id)(local[1]);
 local[2].runs=[{...local[2].runs[0],id:'next'}];
 local[2].turnItems=[];local[2].providerTurns=[];
 sources.get(local[2].thread.id)(local[2]);
 await wait(1650);
 if(rate()!=='160.0'||!$('[data-t3-held-line]')?.getAttribute('d')?.includes('L'))throw Error('incomplete graph '+rate());
 checkText();
 $('[data-t3-model]').click();await wait(50);checkText();
 if(attached!==9||dropped!==0||watches!==1)throw Error('churn '+attached+' / '+dropped+' / '+watches);
 switching.unmount();await Promise.resolve();
 if(sources.size||dropped!==9)throw Error('final release after switch');
}
// Verify 2-row cross-machine Global Queue Ribbon, hover spotlight + smooth scroll, blocker X-Ray,
// reverse hover, dual-track/cluster/swimlane/drawer/collapse controls, and sidebar queue badge.
{
  const qListeners = new Set();
  const qBadgeListeners = new Map();
  const pinned = new Set();
  const winRun = {
    key: 'env-win:j1', id: 'j1', source: 'jobq', lane: 'cpu-build', state: 'running', stage: 'compile',
    slug: 'shadows', label: 'build shadows', environmentId: 'env-win', hostLabel: 'bobby217558',
    hostShortLabel: 'bobby217558', hostShort: 'W', hostConnected: true, transport: '本机直连',
    run_s: 42, wait_s: 2, eta_s: 25, granted_jobs: 16, gpu_mode: 'none',
    progress: { current: 64, total: 100, pct: 64, unit: 'objs' },
    tail_lines: ['[64/100] Building CXX object shadow_pass.cpp.obj'],
    blockerKeys: [], blocker_reason: null,
    attr: { threadId: 't1', rootThreadId: 't1', rootTitle: '阴影重构', itemKey: 'env-win:t1', targetItemKey: 'env-win:t1', color: '#5098f6' }
  };
  const winQueued = {
    key: 'env-win:j2', id: 'j2', source: 'jobq', lane: 'cpu-build', state: 'queued', stage: 'test',
    slug: 'unit-a', label: 'ctest unit-a', environmentId: 'env-win', hostLabel: 'bobby217558',
    hostShortLabel: 'bobby217558', hostShort: 'W', hostConnected: true, transport: '本机直连',
    run_s: 0, wait_s: 15, granted_jobs: 0, gpu_mode: 'none',
    blockerKeys: ['env-win:j1'], blocker_reason: '等待 shadows 释放 CPU 构建槽位',
    tail_lines: [], attr: { threadId: 't2', rootThreadId: 't2', rootTitle: '物理单测', itemKey: 'env-win:t2', targetItemKey: 'env-win:t2', color: '#26ad83' }
  };
  const macRun = {
    key: 'env-mac:m1', id: 'm1', source: 'jobq', lane: 'gpu-exclusive', state: 'running', stage: 'shader',
    slug: 'metal-fx', label: 'metal shader build', environmentId: 'env-mac', hostLabel: '1234的MacBook Pro',
    hostShortLabel: 'Mac', hostShort: 'M', hostConnected: true, transport: 'T3 Connect',
    run_s: 18, wait_s: 0, granted_jobs: 8, gpu_mode: 'exclusive',
    progress: { pct: 50 }, tail_lines: ['Compiling Metal shaders...'], blockerKeys: [],
    attr: { threadId: 't9', rootThreadId: 't9', rootTitle: 'Mac 渲染验证', itemKey: 'env-mac:t9', targetItemKey: 'env-mac:t9', color: '#a78bfa' }
  };
  let qSnap = {
    visible: true,
    hosts: [
      { environmentId: 'env-win', label: 'bobby217558', shortLabel: 'bobby217558', short: 'W', primary: true, transport: '本机直连', connected: true, hasSnapshot: true, cpuPool: 24, cpuUsed: 16, gpuState: 'idle', ramAvailGb: '16.0G', drainingForBench: false, leaseProtectedWaiting: false },
      { environmentId: 'env-mac', label: '1234的MacBook Pro', shortLabel: 'Mac', short: 'M', primary: false, transport: 'T3 Connect', connected: true, hasSnapshot: true, cpuPool: 12, cpuUsed: 8, gpuState: 'exclusive', ramAvailGb: '12.0G', drainingForBench: false, leaseProtectedWaiting: false }
    ],
    items: [winRun, winQueued, macRun],
    badges: new Map([[JSON.stringify(['env-win', 't1']), { running: winRun, queued: 0, waitingLease: 0, stalled: false }]]),
    notifications: [],
    pinnedKeys: pinned
  };
  const mockQueueStore = {
    get: () => qSnap,
    subscribe(fn) { qListeners.add(fn); return () => qListeners.delete(fn); },
    readBadge: k => qSnap.badges.get(k) ?? null,
    listenBadge(k, fn) { let s = qBadgeListeners.get(k); if (!s) qBadgeListeners.set(k, s = new Set()); s.add(fn); return () => s.delete(fn); },
    togglePin(k) { pinned.has(k) ? pinned.delete(k) : pinned.add(k); qSnap = { ...qSnap }; qListeners.forEach(fn => fn()); },
    dismissNotification() {}
  };
  const QPlugin = mod.activate({ apiVersion: 1, React: react, queueStore: mockQueueStore });
  const navCalls = [];
  const scrollCalls = [];
  const qRoot = hH().createRoot(document.getElementById('app'));
  qRoot.render(h('div', {
    'data-t3-queue-shell': '',
    style: {
      display: 'flex', flexDirection: 'column', height: '100dvh', width: '100%', minHeight: 0, overflow: 'hidden',
      '--workspace-topbar-height': '40px', '--workspace-controls-left': '16px',
      '--workspace-controls-right': '150px', '--workspace-titlebar-control-size': '28px'
    }
  },
    h('style', null, 'body{margin:0}.sim-inset{height:100dvh;display:flex;flex-direction:column;justify-content:space-between;flex:1}'),
    h(QPlugin, { surface: 'queue', navigate: (e, t) => navCalls.push([e, t]), threadItemKey: (e, t) => e + ':' + t }),
    h('div', { 'data-slot': 'sidebar-wrapper', style: { display: 'flex', flex: '1 1 0%', minHeight: 0, height: 'auto', position: 'relative' } },
      h('div', { 'data-slot': 'sidebar-container', style: { width: 220 } },
        h('div', { 'data-thread-item': 'env-win:t1', ref: el => { if (el) el.scrollIntoView = opts => scrollCalls.push(opts); } },
          h(QPlugin, { surface: 'status', state: 'working', thread: { environmentId: 'env-win', id: 't1', latestRun: { runId: 'r1', status: 'running' } }, fallback: 'native' })),
        h('div', { 'data-thread-item': 'env-mac:t9' }, 'Mac 渲染验证')),
      h('main', { 'data-slot': 'sidebar-inset', className: 'sim-inset' },
        h('div', null, 'messages'),
        h('button', { id: 'sim-send-btn', type: 'button', style: { height: 32 } }, '发送')))));
  await wait(80);
  const bar = $('[data-t3-queue-bar="expanded"]');
  if (!bar || !bar.querySelector('.qb-meta') || !bar.querySelector('.qb-track-row')) throw Error('2-row queue bar missing');
  if (!$('[data-t3-status="编译 64%"]')) throw Error('sidebar queue badge missing');
  // Verify top controls sit cleanly centered clear of left sidebar toggle & right WCO + panel controls,
  // and bottom composer send button stays 100% inside the viewport height.
  const shellRect = $('[data-t3-queue-shell]').getBoundingClientRect();
  const metaBtns = Array.from(bar.querySelectorAll('.qb-meta button'));
  if (!metaBtns.length) throw Error('meta buttons missing');
  for (const btn of metaBtns) {
    const r = btn.getBoundingClientRect();
    if (r.left < 70 || r.right > shellRect.right - 290) {
      throw Error('top control overlaps window chrome: ' + btn.textContent + ' left=' + r.left + ' right=' + r.right + ' shellRight=' + shellRect.right);
    }
  }
  const sendRect = $('#sim-send-btn').getBoundingClientRect();
  if (sendRect.bottom > shellRect.bottom + 1) {
    throw Error('bottom composer send button clipped: sendBottom=' + sendRect.bottom + ' shellBottom=' + shellRect.bottom);
  }
  // Hover queued job -> blocker X-Ray + hover peek
  const qPill = bar.querySelector('[data-t3-queue-pill="j2"]');
  qPill.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await wait(50);
  if (!$('[data-t3-queue-peek="j2"]')) throw Error('hover peek missing');
  if (!bar.querySelector('[data-t3-queue-pill="j1"].blocker')) throw Error('blocker X-Ray missing');
  // Hover running job -> sidebar spotlight + smooth scrollIntoView
  const rPill = bar.querySelector('[data-t3-queue-pill="j1"]');
  rPill.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await wait(50);
  if ($('[data-thread-item="env-win:t1"]').getAttribute('data-t3-queue-spot') !== 'true') throw Error('sidebar spotlight missing');
  if (scrollCalls.length < 1 || scrollCalls[0]?.block !== 'nearest') throw Error('smooth auto-scroll missing');
  // Click navigates to thread; Alt+Click opens in-place read-only log drawer
  rPill.click();
  await wait(30);
  if (navCalls.length !== 1 || navCalls[0][0] !== 'env-win' || navCalls[0][1] !== 't1') throw Error('queue click navigation failed');
  rPill.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true }));
  await wait(40);
  if (!$('[data-t3-queue-drawer="j1"]')) throw Error('in-place log drawer missing');
  // Reverse hover from sidebar row highlights matching capsule
  $('[data-thread-item="env-mac:t9"]').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await wait(40);
  if (!bar.querySelector('[data-t3-queue-pill="m1"].match') || !bar.querySelector('[data-t3-queue-pill="j1"].dimmed')) throw Error('reverse hover failed');
  // Dual-track, swimlane & collapse toggles
  Array.from(bar.querySelectorAll('button')).find(b => b.textContent === '双机双轨').click();
  await wait(30);
  if (bar.querySelectorAll('.qb-track-row').length !== 2) throw Error('dual-track toggle failed');
  Array.from(bar.querySelectorAll('button')).find(b => b.textContent.startsWith('泳道')).click();
  await wait(30);
  if (!$('[data-t3-queue-swim="open"]')) throw Error('swimlane panel failed');
  Array.from(bar.querySelectorAll('button')).find(b => b.textContent === '收起').click();
  await wait(30);
  const collapsedBar = $('[data-t3-queue-bar="collapsed"]');
  if (!collapsedBar) throw Error('collapse mode failed');
  for (const btn of collapsedBar.querySelectorAll('button')) {
    const r = btn.getBoundingClientRect();
    if (r.left < 70 || r.right > shellRect.right - 290) {
      throw Error('collapsed control overlaps window chrome: ' + btn.textContent);
    }
  }
  // Stale snapshot warning badge, capsule marker, and peek danger banner.
  qSnap = {
    ...qSnap,
    hosts: qSnap.hosts.map(x => x.environmentId === 'env-win'
      ? { ...x, snapshotStale: true, snapshotAgeMs: 95_000, daemonRunning: false }
      : x),
    items: qSnap.items.map(it => it.environmentId === 'env-win'
      ? { ...it, hostSnapshotStale: true, hostDaemonRunning: false, snapshotAgeMs: 95_000 }
      : it)
  };
  qListeners.forEach(fn => fn());
  await wait(40);
  const expandBtn = Array.from($('[data-t3-queue-bar="collapsed"]').querySelectorAll('button')).find(b => b.textContent.includes('队列'));
  expandBtn.click();
  await wait(40);
  if (!$('[data-t3-queue-stale="env-win"]')) throw Error('stale snapshot top badge missing');
  const stalePill = $('[data-t3-queue-pill="j1"]');
  if (!stalePill || !stalePill.classList.contains('stale') || !stalePill.textContent.includes('停更')) {
    throw Error('stale pill indicator missing');
  }
  stalePill.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await wait(50);
  if (!$('[data-t3-queue-peek-stale="j1"]')) throw Error('stale peek warning banner missing');
  qRoot.unmount();
  await Promise.resolve();
  if (qListeners.size !== 0) throw Error('queue store listener leaked');
}
// Both import failures and component failures must leave the host control working.
const faults=[
  () => import('./missing-plugin.js'),
  async()=>({activate(){throw Error('activation failed')}}),
  async()=>({activate:()=>()=>{throw Error('view failed')}})
];
const errors=[];
const report=console.error;
console.error=(...args)=>{if(args[0]==='[T3C-Metrics] Plugin disabled')errors.push(args[1]);else report(...args)};
for(const load of faults){
  const n=errors.length;
  const app=hH().createRoot(document.getElementById('app'));
  const Bad=createSlot(react,observe,load);
  let clicks=0;
  app.render(react.createElement('main',null,react.createElement('button',{onClick:()=>clicks++},'host'),react.createElement(Bad)));
  await wait(480);
  document.querySelector('#app button').click();
  if(clicks!==1||errors.length!==n+1)throw Error('plugin error escaped its boundary');
  app.unmount();
}
console.error=report;
out.textContent='PASS';
</script>`;
fs.writeFileSync(path.join(temp,'verify-ui.html'),html);
function resolveChrome(){
  if(process.env.T3C_CHROME)return process.env.T3C_CHROME;
  const toolsDir=path.join(os.homedir(),'.t3','tools','chrome-headless-shell');
  const platDirs=process.platform==='win32'?['win64']:process.platform==='darwin'?[process.arch==='arm64'?'mac-arm64':'mac-x64','mac-arm64','mac-x64']:['linux64'];
  const exe=process.platform==='win32'?'chrome-headless-shell.exe':'chrome-headless-shell';
  for(const plat of platDirs){
    const base=path.join(toolsDir,plat);
    if(!fs.existsSync(base))continue;
    for(const ver of fs.readdirSync(base).sort().reverse()){
      const candidate=path.join(base,ver,exe);
      if(fs.existsSync(candidate))return candidate;
    }
  }
  throw Error('Could not locate chrome-headless-shell under '+toolsDir+'. Set T3C_CHROME to a Chromium/chrome-headless-shell binary.');
}
const chrome=resolveChrome();
const result=execFileSync(chrome,['--user-data-dir='+path.join(temp,'profile'),'--disk-cache-dir='+path.join(temp,'cache'),'--disable-background-networking','--disable-gpu','--allow-file-access-from-files','--window-size=1250,930','--virtual-time-budget=22000','--dump-dom',pathToFileURL(path.join(temp,'verify-ui.html')).href],{encoding:'utf8',windowsHide:true,timeout:45000,env:{...process.env,TEMP:temp,TMP:temp,TMPDIR:temp},stdio:['ignore','pipe','inherit']});
if(path.dirname(fs.realpathSync.native(temp))!==root)throw Error('Unexpected test directory');
fs.rmSync(temp,{recursive:true});
console.log(result.match(/<output id="test">[\s\S]*?<\/output>/)?.[0]??'UI did not start');
if(!result.includes('id="test">PASS</output>'))process.exitCode=1;
