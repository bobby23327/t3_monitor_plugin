import {pathToFileURL} from 'node:url';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {EventEmitter, once} from 'node:events';
import * as adapter from './adapters/6746.mjs';
import {createPluginSlot} from './plugin-slot.mjs';
const root=fs.realpathSync.native(import.meta.dirname);
const frontDir=path.join(root,adapter.directory);
if(!fs.existsSync(frontDir))throw Error('Missing generated frontend directory '+adapter.directory+'. Run "npm run install-plugin" first.');
const front=pathToFileURL(frontDir+path.sep).href;
const app=()=>document.getElementById('app');
const $=selector=>document.querySelector(selector);

async function waitFor(description, condition) {
  const deadline=performance.now()+4000;
  do {
    const ready=condition();
    if(ready)return ready;
    await new Promise(resolve=>setTimeout(resolve,16));
  } while(performance.now()<deadline);
  throw Error('Timed out waiting for '+description);
}

const projection=(id,base)=>({
 thread:{id},runs:[{id:'r',rootNodeId:'n',status:'running',requestedAt:{epochMilliseconds:base}}],
 attempts:[],nodes:[],providerThreads:[],providerTurns:[{id:'turn-'+id,nodeId:'n',nativeTurnRef:{driver:'codex'},startedAt:base,
   tokenUsage:{inputTokens:100,cachedInputTokens:id==='p'?75:89,outputTokens:12,reasoningOutputTokens:0,updatedAt:base+5000}}],
 turnItems:[],subagents:id==='p'?[{id:'a',runId:'r',status:'running',title:'Helper',childThreadId:'child'}]:[]
});

function assertReadable(elements) {
  if(getComputedStyle(document.documentElement).colorScheme!=='light')throw Error('Expected the light theme');
  const context=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  function rgba(color) {
    context.clearRect(0,0,1,1);
    context.fillStyle=color;
    context.fillRect(0,0,1,1);
    return Array.from(context.getImageData(0,0,1,1).data,n=>n/255);
  }
  function over(fg,bg) {
    const weight=bg[3]*(1-fg[3]), alpha=fg[3]+weight;
    return alpha?[...fg.slice(0,3).map((value,i)=>(value*fg[3]+bg[i]*weight)/alpha),alpha]:[0,0,0,0];
  }
  const luminance=rgb=>rgb.slice(0,3).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4)
    .reduce((sum,c,i)=>sum+c*[0.2126,0.7152,0.0722][i],0);
  for(const el of elements){
    if(!el?.checkVisibility({opacityProperty:true,visibilityProperty:true})||!el.textContent.trim())throw Error('Missing light-theme text');
    let ink=rgba(getComputedStyle(el).color), paper=[0,0,0,0];
    for(let parent=el;parent;parent=parent.parentElement){
      const style=getComputedStyle(parent), under=rgba(style.backgroundColor);
      ink=over(ink,under);
      paper=over(paper,under);
      ink[3]*=Number(style.opacity);
      paper[3]*=Number(style.opacity);
    }
    const levels=[ink,paper].map(color=>luminance(over(color,[1,1,1,1])));
    const ratio=(Math.max(...levels)+0.05)/(Math.min(...levels)+0.05);
    if(ratio<4.5)throw Error('Light-theme contrast '+ratio.toFixed(2)+':1 for '+el.textContent.trim());
  }
}

async function runMetrics(react, renderer, loadPlugin, createSlot) {
  const ui=renderer.createRoot(app());
  const base=Date.now()-10000;
  const p=projection('p',base), child=projection('child',base);
  const listeners=new Map();
  const observe=(t,notify)=>{
   if(listeners.has(t.threadId))throw Error('duplicate subscription');
   listeners.set(t.threadId,notify);notify(t.threadId==='p'?p:child);
   return ()=>listeners.delete(t.threadId);
  };
  const workspace={watchRunning(fn){fn(new Map([['env',new Set(['p','child'])]]));return ()=>{}},
   watchThreads(env,fn){fn([]);return ()=>{}},projectRoot:()=>'/repo'};
  const View=createSlot(react,observe,loadPlugin,workspace);
  const render=()=>ui.render(react.createElement(View,{target:{environmentId:'env',threadId:'p'}}));
  render();
  const b=await waitFor('the running TPS view and its 75.0% cache hit rate',()=>{
    const button=$('[data-t3-metrics] button[aria-expanded]');
    return button?.textContent.includes('75.0%')&&button;
  });
  b.click();
  await waitFor('the expanded TPS view and its child hit rate',()=>b.getAttribute('aria-expanded')==='true'&&app().innerText.includes('89.0%'));
  const panel=$('[data-t3-metrics]');
  const details=panel.querySelector('[data-t3-details]');
  const tps=()=>b.querySelector('[data-t3-tps]').textContent;
  const childTps=()=>panel.querySelectorAll('[data-t3-tps]')[1].textContent;
  const reportedTps=i=>panel.querySelectorAll('[data-t3-reported]')[i];
  if(reportedTps(0).textContent!=='上报 TPS —'||reportedTps(1).textContent!=='上报 TPS —')throw Error('unpaired report');
  if(!details||details.children.length!==4||tps()!=='TPS —')throw Error('missing detail fields or unexpected idle TPS');
  assertReadable([b.querySelector('[data-t3-tps]'),reportedTps(0).lastElementChild,reportedTps(1).lastElementChild]);
  for(const width of [320,510,880]){
    panel.style.width=width+'px';
    if([b,details].some(el=>el.scrollWidth>el.clientWidth+1))throw Error('overflow '+width);
    if(/·|未结算时|未上报|最近请求|本轮累计|均速|均 ≈/.test(panel.innerText))throw Error('unwanted label');
  }
  Object.assign(p.providerTurns[0].tokenUsage,{outputTokens:160,reasoningOutputTokens:130,updatedAt:base+7000});
  Object.assign(child.providerTurns[0].tokenUsage,{outputTokens:45,reasoningOutputTokens:45,updatedAt:base+6000});
  const sumMatches=()=>{
    const combined=Number(b.textContent.split('Σ ')[1]);
    const main=Number(tps().slice(4)), sub=Number(childTps().slice(4));
    return /^TPS [1-9][0-9]*[.][0-9]$/.test(tps())&&sub>0&&Math.abs(combined-main-sub)<=0.11;
  };
  async function streamUntil(description, append, ready) {
    let next=performance.now(), chunk=0;
    await waitFor(description,()=>{
      if(ready())return true;
      if(performance.now()>=next){
        append(++chunk);
        next=performance.now()+120;
      }
      return false;
    });
  }
  const startedAt=Date.now();
  await streamUntil('live parent and child TPS with the correct sum',i=>{
    p.turnItems=[{type:'assistant_message',id:'parent-message',runId:'r',startedAt,text:'测试 hello '.repeat(i*4),status:'running'}];
    child.turnItems=[{...p.turnItems[0],id:'child-message',text:'a'.repeat(i*40)}];
    listeners.get('p')(p);
    listeners.get('child')(child);
  },sumMatches);
  if(reportedTps(0).textContent!=='上报 TPS 80.0'||reportedTps(1).textContent!=='上报 TPS 45.0'||!reportedTps(0).title.includes('130 个推理'))throw Error('reported TPS or reasoning count '+reportedTps(0).textContent+' / '+reportedTps(1).textContent+' '+reportedTps(0).title);
  let originalMain=tps(),originalChild=childTps();
  await waitFor('both TPS readings to be held after the stream stops',()=>{
    const [main,sub]=panel.querySelectorAll('[data-t3-tps]');
    if(!main.hasAttribute('data-t3-held'))originalMain=main.textContent;
    if(!sub.hasAttribute('data-t3-held'))originalChild=sub.textContent;
    return panel.querySelectorAll('[data-t3-held]').length===2;
  });
  if(tps()!==originalMain||childTps()!==originalChild||
     /沿用|推测|估算|TPS ≈/.test(panel.innerText))throw Error('held speeds changed or annotated');
  const childTextLength=child.turnItems[0].text.length;
  await streamUntil('a held parent and a resumed child to contribute to the TPS sum',i=>{
    child.turnItems[0]={...child.turnItems[0],text:'a'.repeat(childTextLength+i*50)};
    listeners.get('child')(child);
  },()=>tps()===originalMain&&b.querySelector('[data-t3-held]')&&panel.querySelectorAll('[data-t3-held]').length===1&&sumMatches());
  child.runs[0].status='completed';child.runs[0].completedAt=Date.now();
  const previousTitles=[reportedTps(0).title,reportedTps(1).title];
  delete child.providerTurns[0].tokenUsage;
  listeners.get('child')(child);
  p.runs[0].status='completed';p.runs[0].completedAt=base+12000;
  Object.assign(p.providerTurns[0].tokenUsage,{updatedAt:base+11000,outputTokens:0,reasoningOutputTokens:0});
  p.providerTurns[0].turnTokenUsage={usageStatus:'complete',inputTokens:400,cachedInputTokens:200,outputTokens:240};
  listeners.get('p')(p);
  await waitFor('settled parent and child TPS',()=>tps()==='TPS —'&&childTps()==='TPS —'&&b.textContent.includes('50.0%'));
  if(/均|Σ/.test(b.textContent))throw Error('unexpected average or aggregate in settled TPS');
  if(reportedTps(0).textContent!=='上报 TPS 80.0'||reportedTps(1).textContent!=='上报 TPS 45.0')throw Error('settlement replaced reported speeds with run averages');
  if(previousTitles.some((title,i)=>reportedTps(i).title!==title))throw Error('settlement changed report tooltip');
  Object.assign(child.runs[0],{status:'running',completedAt:null});
  child.turnItems=[];
  listeners.get('child')(child);
  if(details.children.length!==4||panel.innerText.includes('本轮累计'))throw Error('redundant summary');
  b.click();
  await waitFor('the folded TPS view',()=>b.getAttribute('aria-expanded')==='false'&&!panel.querySelector('[data-t3-details]'));
  const h=react.createElement;
  const Auxiliary=createSlot(react,undefined,loadPlugin);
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
  await waitFor('native status and timeline slots',()=>$('[data-t3-status="待回答"]')&&$('[data-t3-timeline="rail"]'));
  if(listeners.size!==2)throw Error('unexpected background thread subscription');
  const board=$('[data-t3-overview]');
  const count=k=>Number(board.querySelector('[data-t3-count="'+k+'"] b')?.textContent);
  await waitFor('the global monitor with only the active child',()=>board&&count('threads')===0&&count('agents')===1&&board.querySelector('.gtrend svg'));
  assertReadable([board.querySelector('[data-t3-local-rate]'),board.querySelector('[data-t3-count="agents"] b'),board.querySelector('[data-t3-model] .gname')]);
  board.querySelector('[data-t3-model="Model Blue"]').click();
  await waitFor('the model drilldown with reported TPS',()=>board.querySelector('[data-t3-local-detail="Model Blue"]')?.textContent.includes('上报'));
  board.querySelector('.gitem button').click();
  await waitFor('expanded global task details',()=>board.querySelector('.gitem [aria-expanded=true]'));
  board.querySelector('[aria-label="返回本机总览"]').click();
  await waitFor('the model list after leaving its details',()=>board.querySelector('[data-t3-model]'));
  board.querySelector('[aria-label="切换本机总览"]').click();
  await waitFor('the folded overview',()=>!board.querySelector('[data-t3-model]'));
  if(!$('[data-t3-event="edit"]'))throw Error('fold affected timeline');
  board.querySelector('[aria-label="切换本机总览"]').click();
  await waitFor('the reopened overview',()=>board.querySelector('[data-t3-model]'));
  ui.render(h(Harness,{gutter:260}));
  await waitFor('the 160px narrow rail',()=>board.clientWidth===160);
  if(board.scrollWidth>board.clientWidth+1||!board.querySelector('[data-t3-model]'))
   throw Error('narrow rail overflow '+board.clientWidth+' '+board.scrollWidth);
  ui.render(h(Harness,{gutter:360}));
  await waitFor('the normal rail width',()=>board.clientWidth===207);
  if(board.querySelector('[data-t3-model]').getBoundingClientRect().bottom>board.getBoundingClientRect().bottom)
   throw Error('model list clipped with normal rail height');
  await waitFor('the context trend with remaining tokens',()=>$('#right svg path')&&$('#right').textContent.includes('剩余 77k'));
  $('#right button').click();
  await waitFor('the context compression history',()=>$('#right').textContent.includes('40k → 16k'));
  if($('#right').scrollWidth>199)throw Error('narrow details overflow');
  $('[data-t3-event="edit"]').click();
  await waitFor('navigation through the folded timeline group',()=>result===2);
  Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent==='失败').click();
  await waitFor('the timeline failure filter',()=>!$('[data-t3-event]'));
  ui.render(h(Harness,{gutter:18}));
  await waitFor('the wide timeline to leave the narrow chat',()=>!$('[data-t3-timeline]'));
  $('[aria-label="切换执行时间轴"]').click();
  await waitFor('the narrow timeline popup with its overview',()=>$('[data-t3-timeline="popup"] [data-t3-overview]'));
  document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
  await waitFor('Escape to close the timeline',()=>!$('[data-t3-timeline]'));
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
  ui.render(controls());
  await waitFor('the two-agent Terrain.cs conflict',()=>$('[data-t3-status="同文件 1"]')&&$('[data-t3-conflicts]')?.textContent.includes('Terrain.cs'));
  if(!$('[data-t3-gantt="2"]')?.textContent.includes('峰值 2')||document.querySelectorAll('[data-t3-span="exec"]').length!==2)throw Error('parallel bars');
  if(!$('[data-t3-check="build"]')?.textContent.includes('待复验')||!$('[data-t3-check="test"]')?.textContent.includes('未运行'))throw Error('review stale');
  result=-1;$('[data-t3-check="build"]').click();
  await waitFor('navigation to the build check',()=>result===1);
  if($('#work').scrollWidth>199)throw Error('work panel overflow');
  child.turnItems=[];listeners.get('child')(child);
  p.turnItems.push({...check,id:'retry',startedAt:base+6000,completedAt:base+8000});listeners.get('p')(p);
  await waitFor('the warning to clear and the build to pass again',()=>!$('[data-t3-conflicts]')&&$('[data-t3-check="build"]')?.textContent.includes('通过'));
  ui.unmount();
  // React releases the old view before it mounts the next thread in this commit.
  await Promise.resolve();
  if(listeners.size)throw Error('subscription leak');
  // Count subscriptions and actual chart renders with the packaged components.
  const mod=await loadPlugin();
  let gantts=0,loads=0;
  const measuredReact={...react,createElement(type,props,...args){
   if(props?.['data-t3-gantt'])gantts++;
   return h(type,props,...args);
  }};
  const parent=projection('p',base);
  parent.subagents=Array.from({length:24},(_,i)=>({id:'a'+i,childThreadId:'done'+i,title:'Done '+i,
    runId:'r',status:'completed',startedAt:base+i,completedAt:base+3000+i}));
  const history=mod.activate({apiVersion:1,React:measuredReact,observe(t,fn){
   const id=t.threadId;
   if(listeners.has(id))throw Error('duplicate '+id);
   listeners.set(id,fn);
   if(id==='p')fn(parent);
   else {
     loads++;
     const past=projection(id,base);
     past.runs[0].status='completed';past.runs[0].completedAt=base+6000;
     fn(past);
   }
   return ()=>listeners.delete(id);
  }});
  const testApp=renderer.createRoot(app());
  testApp.render(h('div',null,h(history,{target}),h(history,{target,surface:'work'})));
  const toggle=await waitFor('the history TPS toggle',()=>$('[data-t3-metrics] button'));
  toggle.click();await waitFor('the expanded history panel',()=>$('[data-t3-details]'));
  const loadButtons=()=>document.querySelectorAll('[data-t3-load-usage]');
  if(loadButtons().length!==24||loads||listeners.size!==1)throw Error('eager history subscriptions');
  if(document.querySelectorAll('[data-t3-gantt="24"]').length!==2)throw Error('missing finished charts');
  const rendered=gantts;
  loadButtons()[2].click();
  await waitFor('the requested history row to settle',()=>loadButtons().length===23&&app().innerText.includes('89.0%'));
  if(loads!==1||listeners.size!==1)
   throw Error('history did not settle and release');
  for(let i=0;i<3;i++){
   parent.turnItems=[{id:'msg',runId:'r',type:'assistant_message',status:'running',text:'hello'.repeat(i+1)}];
   parent.providerTurns[0].tokenUsage.cachedInputTokens=70+i;
   listeners.get('p')(parent);
   await waitFor('the next sampled parent update',()=>toggle.textContent.includes((70+i)+'.0%'));
  }
  if(gantts!==rendered||loads!==1||listeners.size!==1)throw Error('finished charts or history refreshed');
  const retry=parent.subagents[2];
  parent.subagents=parent.subagents.with(2,{...retry,status:'running',completedAt:null,attempt:2});
  listeners.get('p')(parent);
  await waitFor('monitoring to resume for the retried child',()=>gantts>rendered&&listeners.has('done2'));
  parent.subagents=parent.subagents.with(2,retry);
  listeners.get('p')(parent);
  await waitFor('the finished retry to release its subscription',()=>listeners.size===1&&loadButtons().length===24);
  toggle.click();await waitFor('the folded history panel',()=>!$('[data-t3-details]'));
  testApp.unmount();
  if(listeners.size)throw Error('leaked history subscription');
  // A keyed React switch releases the old view first. Keep subscriptions,
   // the sampled graph and global model selection through that handoff.
  {
   const local=Array.from({length:9},(_,i)=>{
     const d=projection('switch-'+i,base);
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
   const switching=renderer.createRoot(app());
   const move=async i=>{
     const previous=$('[data-t3-overview]');
     const target={environmentId:'env',threadId:local[i%9].thread.id};
     switching.render(h('div',{style:{position:'relative',height:800}},
       h(selected,{target,key:'v'+i}),h(side,{surface:'timeline',target,entries,rows:[question],gutter:360,key:'nav'+i})));
     await waitFor('the next keyed thread view',()=>{
       const current=$('[data-t3-overview]');
       return current&&current!==previous;
     });
   };
   await move(0);
   await waitFor('all nine active thread subscriptions',()=>sources.size===local.length);
   for(const d of local){
     d.providerTurns[0].tokenUsage={updatedAt:base+7000,outputTokens:90,reasoningOutputTokens:40};
     sources.get(d.thread.id)(d);
   }
   const rate=()=>$('[data-t3-local-rate]')?.textContent;
   const checkText=()=>{
     if(/沿用|推测|估算|≈|缺测|已测/.test($('[data-t3-overview]').innerText))throw Error('unexpected rate annotation');
   };
   const line=()=>$('[data-t3-overview] .gtrend path:nth-child(2)')?.getAttribute('d');
   await waitFor('the 180.0 TPS overview with multiple sampled points',()=>rate()==='180.0'&&line()?.includes('L'));
   if($('[data-t3-metrics] [data-t3-tps]').textContent!=='TPS 20.0')throw Error('missing thread estimate');
   checkText();
   await move(1);
   if(rate()!=='180.0'||!line()?.includes('L'))throw Error('lost graph on switch');
   $('[data-t3-model]').click();
   await waitFor('the selected Model A overview',()=>$('[data-t3-local-detail="Model A"]'));
   for(let i=2;i<=10;i++){
     await move(i);
     if(!$('[data-t3-local-detail="Model A"]')||rate()!=='180.0')throw Error('lost global filter');
   }
   checkText();
   $('[aria-label="返回本机总览"]').click();
   await waitFor('the trend after leaving the Model A overview',()=>line());
   local[1].turnItems=[];
   sources.get(local[1].thread.id)(local[1]);
   local[2].runs=[{...local[2].runs[0],id:'next'}];
   local[2].turnItems=[];local[2].providerTurns=[];
   sources.get(local[2].thread.id)(local[2]);
   await waitFor('a dashed 160.0 TPS trend with an incomplete sample',()=>rate()==='160.0'&&$('[data-t3-held-line]')?.getAttribute('d')?.includes('L'));
   checkText();
   $('[data-t3-model]').click();
   await waitFor('the Model A details with an incomplete sample',()=>$('[data-t3-local-detail="Model A"]'));
   checkText();
   if(attached!==9||dropped!==0||watches!==1)throw Error('churn '+attached+' / '+dropped+' / '+watches);
   switching.unmount();await Promise.resolve();
   if(sources.size||dropped!==9)throw Error('final release after switch');
  }
}

async function runQueue(react, renderer, loadPlugin, width, height) {
  if(innerWidth!==width||innerHeight!==height)throw Error('Wrong Chromium viewport: '+innerWidth+'×'+innerHeight);
  const mod=await loadPlugin();
  const h=react.createElement;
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
    key: 'env-mac:m1', id: 'm1', source: 'jobq', lane: 'cpu-build', state: 'running', stage: 'shader',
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
  const updateQueue = patch => {
    qSnap = { ...qSnap, ...patch };
    qListeners.forEach(fn => fn());
  };
  const mockQueueStore = {
    get: () => qSnap,
    subscribe(fn) { qListeners.add(fn); return () => qListeners.delete(fn); },
    readBadge: k => qSnap.badges.get(k) ?? null,
    listenBadge(k, fn) { let s = qBadgeListeners.get(k); if (!s) qBadgeListeners.set(k, s = new Set()); s.add(fn); return () => s.delete(fn); },
    togglePin(k) { pinned.has(k) ? pinned.delete(k) : pinned.add(k); qSnap = { ...qSnap }; qListeners.forEach(fn => fn()); },
    dismissNotification() {}
  };
  const target = { environmentId: 'env-win', threadId: 't1' };
  const queueThread = projection(target.threadId, Date.now()-10000);
  const QPlugin = mod.activate({ apiVersion: 1, React: react, queueStore: mockQueueStore,
    observe(_, notify) { notify(queueThread); return () => {}; } });
  const navCalls = [];
  const scrollCalls = [];
  const qRoot = renderer.createRoot(app());
  const leftControls = 70, rightControls = width === 960 ? 260 : 290;
  const timelineEntries = [{ kind: 'message', id: 'q1', message: { role: 'user', text: '检查队列' } }];
  qRoot.render(h('div', {
    'data-t3-queue-shell': '',
    style: {
      position: 'relative', display: 'flex', flexDirection: 'column', height: '100dvh', width: '100%', minHeight: 0, overflow: 'hidden',
      '--workspace-topbar-height': '40px', '--workspace-controls-left': '16px',
      '--workspace-controls-right': '150px', '--workspace-titlebar-control-size': '28px'
    }
  },
    h('div', { 'aria-hidden': true, style: { position: 'absolute', top: 0, left: 0, width: leftControls, height: 40, zIndex: 30 } }),
    h('div', { 'aria-hidden': true, style: { position: 'absolute', top: 0, right: 0, width: rightControls, height: 40, zIndex: 30 } }),
    h(QPlugin, { surface: 'queue', navigate: (e, t) => navCalls.push([e, t]), threadItemKey: (e, t) => e + ':' + t }),
    h('div', { 'data-slot': 'sidebar-wrapper', style: { display: 'flex', flex: '1 1 0%', minHeight: 0, height: 'auto', position: 'relative' } },
      h('div', { 'data-slot': 'sidebar', style: { flex: '0 0 220px' } },
        h('div', { 'data-slot': 'sidebar-container', style: { width: 220 } },
          h('div', { 'data-thread-item': 'env-win:t1', ref: el => { if (el) el.scrollIntoView = opts => scrollCalls.push(opts); } },
            h(QPlugin, { surface: 'status', state: 'working', thread: { ...target, id: target.threadId, latestRun: { runId: 'r1', status: 'running' } }, fallback: 'native' })),
          h('div', { 'data-thread-item': 'env-mac:t9' }, 'Mac 渲染验证'))),
      h('div', { className: 'h-dvh', style: { flex: 1, minWidth: 0 } },
        h('header', { id: 'sim-header', style: { height: 36 } }, '会话'),
        h('main', { 'data-slot': 'sidebar-inset', style: { height: 'calc(100% - 36px)', display: 'flex', flexDirection: 'column' } },
          h('div', { id: 'sim-messages', style: { flex: '1 1 0%', minHeight: 0, position: 'relative' } }, 'messages',
            h(QPlugin, { surface: 'timeline', target, entries: timelineEntries, rows: timelineEntries, gutter: 18 })),
          h('div', { style: { flex: 'none', padding: '4px 14px', display: 'flex', flexDirection: 'column' } },
            h(QPlugin, { target }),
            h('button', { id: 'sim-send-btn', type: 'button', style: { alignSelf: 'end', width: 64, height: 32 } }, '发送')))))));
  const bar = await waitFor('the expanded queue ribbon', () => $('[data-t3-queue-bar="expanded"]'));
  if (!bar || !bar.querySelector('.qb-meta') || !bar.querySelector('.qb-track-row')) throw Error('2-row queue bar missing');
  if (!$('[data-t3-status="编译 64%"]')) throw Error('sidebar queue badge missing');
  const checkVisibility = el => el?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const intersection = (a, b) => ({ left: Math.max(a.left,b.left), top: Math.max(a.top,b.top),
    right: Math.min(a.right,b.right), bottom: Math.min(a.bottom,b.bottom) });
  const overlaps = r => r.right > r.left && r.bottom > r.top;
  const near = (a, b) => Math.abs(a-b) <= 1;
  const bounds = el => el.getBoundingClientRect();
  const assertExposed = (el, label) => {
    if (!checkVisibility(el)) throw Error(label+' hidden');
    const r = bounds(el);
    if (!r.width || !r.height || r.left < 0 || r.top < 0 || r.right > width || r.bottom > height) {
      throw Error(label+' outside the viewport: '+JSON.stringify(r));
    }
    const dx = Math.min(2, r.width/4), dy = Math.min(2, r.height/4);
    const cx = (r.left+r.right)/2, cy = (r.top+r.bottom)/2;
    for (const [x,y] of [[cx,cy],[r.left+dx,cy],[r.right-dx,cy],[cx,r.top+dy],[cx,r.bottom-dy]]) {
      const hit = document.elementFromPoint(x,y);
      if (!el.contains(hit)) throw Error(label+' clipped or covered at '+x+','+y+' by '+hit?.outerHTML.slice(0,180));
    }
    return r;
  };
  const assertToolbar = (shell, hosts, collapsed = false) => {
    const toolbar = shell.querySelector(collapsed ? '.qb-collapsed' : '.qb-meta');
    const controls = [...toolbar.querySelectorAll('button,select,.qb-vitals,.qb-stale-tag')].filter(checkVisibility);
    const select = toolbar.querySelector('.qb-host-select');
    const tabs = [...toolbar.querySelectorAll('[role="tab"]')].filter(checkVisibility);
    if (collapsed) {
      if (controls.filter(el => el.tagName === 'BUTTON').length !== 2) throw Error('Collapsed toolbar controls missing');
    } else if (width < 1120 || hosts > 3) {
      if (!checkVisibility(select) || select.options.length !== hosts+1 || tabs.length) throw Error('Missing compact host selector');
    } else if (tabs.length !== hosts+1 || checkVisibility(select)) throw Error('Missing wide host tabs');
    if (!collapsed && [...toolbar.querySelectorAll('.qb-right button')].filter(checkVisibility).length !== 4) throw Error('Queue actions missing');
    if (!checkVisibility(toolbar.querySelector('.qb-vitals'))) throw Error('Queue host summary missing');
    const shellRect = bounds($('[data-t3-queue-shell]'));
    for (const control of controls) {
      const label = control.getAttribute('aria-label') || control.textContent;
      const r = assertExposed(control, label);
      if (r.left < shellRect.left+leftControls || r.right > shellRect.right-rightControls) {
        throw Error('Top control overlaps window chrome: '+label+' '+JSON.stringify(r));
      }
    }
    assertExposed($('#sim-send-btn'), 'Composer send button');
  };
  const assertWarning = el => {
    const r = assertExposed(el, 'Stale snapshot warning');
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = [...range.getClientRects()].filter(box => box.width && box.height);
    if (!text.length || text.some(box => box.left < r.left-1 || box.right > r.right+1 || box.top < r.top-1 || box.bottom > r.bottom+1)) {
      throw Error('Stale snapshot warning text clipped: '+el.textContent);
    }
    assertReadable([el]);
  };
  assertToolbar(bar, 2);
  assertReadable([bar.querySelector(width < 1120 ? '.qb-host-select' : '[role="tab"][aria-selected="true"]'),
    bar.querySelector('[data-t3-queue-pill="j1"] .qb-slug'),
    bar.querySelector('[data-t3-queue-pill="j1"] .qb-pmeta')]);
  // Hover queued job -> blocker X-Ray + hover peek
  const qPill = bar.querySelector('[data-t3-queue-pill="j2"]');
  qPill.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await waitFor('the positioned queued job peek', () => $('[data-t3-queue-peek="j2"][data-positioned]'));
  if (!bar.querySelector('[data-t3-queue-pill="j1"].blocker')) throw Error('blocker X-Ray missing');
  // Hover running job -> sidebar spotlight + smooth scrollIntoView
  const rPill = bar.querySelector('[data-t3-queue-pill="j1"]');
  rPill.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  const peek = await waitFor('the positioned running job peek', () => $('[data-t3-queue-peek="j1"][data-positioned]'));
  if ($('[data-thread-item="env-win:t1"]').getAttribute('data-t3-queue-spot') !== 'true') throw Error('sidebar spotlight missing');
  if (scrollCalls[0]?.block !== 'nearest' || scrollCalls[0]?.behavior !== 'smooth') throw Error('smooth auto-scroll missing');
  if (width === 960) {
    const toggle = $('[aria-label="切换执行时间轴"]');
    toggle.click();
    const popup = await waitFor('the overlapping narrow timeline', () => $('[data-t3-timeline="popup"]'));
    const shared = intersection(bounds(peek), bounds(popup));
    if (getComputedStyle(popup).zIndex !== '42' || shared.right-shared.left < 16 || shared.bottom-shared.top < 16) {
      throw Error('Expected peek and z-index 42 timeline to overlap');
    }
    const layers = document.elementsFromPoint((shared.left+shared.right)/2,(shared.top+shared.bottom)/2);
    if (!layers.some(el => popup.contains(el)) || !peek.contains(layers[0])) throw Error('Timeline covers the queue peek');
    assertExposed(peek, 'Queue peek above the narrow timeline');
    $('[aria-label="收起执行时间轴"]').click();
    await waitFor('the narrow timeline to close', () => !$('[data-t3-timeline="popup"]'));
  }
  const peekFill = peek.querySelector('.qb-pprog > i');
  const fills = () => [getComputedStyle(rPill,'::before'),getComputedStyle(peekFill)];
  const scale = style => {
    const matrix = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform);
    if (!matrix.is2D || matrix.b || matrix.c || matrix.d !== 1 || matrix.e || matrix.f) throw Error('Expected a horizontal scale-only fill');
    return matrix.a;
  };
  const before = fills().map(style => {
    if (style.transitionProperty !== 'transform' || parseFloat(style.transitionDuration) <= 0 || Math.abs(scale(style)-0.64)>0.01) {
      throw Error('Expected a scaleX progress fill transitioning transform');
    }
    return parseFloat(style.width);
  });
  updateQueue({ items: [{ ...winRun, progress: { ...winRun.progress, current: 84, pct: 84 } },winQueued,macRun] });
  await waitFor('both progress transforms to reach 84%', () => fills().every(style => Math.abs(scale(style)-0.84)<0.005));
  if (fills().some((style,i) => !near(parseFloat(style.width),before[i]))) throw Error('Progress updates changed the fill layout width');
  // Click navigates to thread; Alt+Click opens in-place read-only log drawer
  rPill.click();
  if (navCalls.length !== 1 || navCalls[0][0] !== 'env-win' || navCalls[0][1] !== 't1') throw Error('queue click navigation failed');
  rPill.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true }));
  const drawer = await waitFor('the in-place queue log drawer', () => $('[data-t3-queue-drawer="j1"]'));
  if (!drawer.querySelector('pre').textContent.includes('shadow_pass.cpp.obj')) throw Error('Missing task log');
  // Reverse hover from sidebar row highlights matching capsule
  $('[data-thread-item="env-mac:t9"]').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await waitFor('the reverse sidebar hover', () => bar.querySelector('[data-t3-queue-pill="m1"].match')&&bar.querySelector('[data-t3-queue-pill="j1"].dimmed'));
  bar.querySelector('[aria-label="双机双轨"]').click();
  await waitFor('two separate machine tracks', () => bar.querySelectorAll('.qb-track-row').length === 2);
  bar.querySelector('[aria-label^="泳道"]').click();
  const swim = await waitFor('the open swimlane panel', () => $('[data-t3-queue-swim="open"]'));
  const cpuLane = swim.querySelector('[aria-label="CPU构建泳道"]');
  const capacity = cpuLane.closest('.qb-stream-wrap').previousElementSibling.querySelector('.qb-pmeta');
  if (capacity?.textContent !== '2/2' || !cpuLane.querySelector('[data-t3-queue-pill="j1"]') || !cpuLane.querySelector('[data-t3-queue-pill="m1"]')) {
    throw Error('Expected 2/2 CPU lane capacity across two online machines');
  }
  if (!checkVisibility(drawer) || !bounds(drawer).height || bar.querySelectorAll('.qb-track-row').length !== 2) {
    throw Error('Drawer, swimlanes and dual tracks must coexist');
  }
  const wrapper = bounds($('[data-slot="sidebar-wrapper"]'));
  const inset = bounds($('[data-slot="sidebar-inset"]'));
  if (!near(wrapper.top,bounds(bar).bottom) || !near(wrapper.bottom,height) ||
      !near(inset.top,bounds($('#sim-header')).bottom) || !near(inset.bottom,wrapper.bottom) || bounds($('#sim-messages')).height < 200) {
    throw Error('Expanded queue clipped the chat or enlarged the nested inset: '+JSON.stringify(inset));
  }
  assertToolbar(bar, 2);
  const notifications = Array.from({ length: 5 }, (_, i) => ({ id: 'note-'+i, title: '队列状态已更新',
    body: '编译任务的最新状态已从远端快照同步，点击查看可前往对应会话。'.repeat(2), ...target }));
  updateQueue({ notifications });
  const assertToasts = async (queue, state) => {
    const tray = await waitFor(state+' toast tray below the queue', () => {
      const el = queue.querySelector('.qb-toasts');
      return el && near(bounds(el).top,bounds(queue).bottom+8) && el;
    });
    const toasts = [...tray.querySelectorAll('.qb-toast')];
    if (toasts.length !== notifications.length) throw Error('Missing '+state+' queue toasts');
    const first = assertExposed(toasts[0], state+' toast');
    assertReadable([...toasts[0].firstElementChild.children]);
    const send = assertExposed($('#sim-send-btn'), 'Composer send button with '+state+' toasts');
    if (first.right <= send.left || first.left >= send.right) throw Error('Toast and send fixture must share a horizontal span');
    for (const toast of toasts) {
      const visible = intersection(bounds(toast),bounds(tray));
      if (overlaps(visible) && overlaps(intersection(visible,send))) throw Error(state+' toast overlaps the composer send button');
    }
  };
  await assertToasts(bar, 'expanded');
  bar.querySelector('[data-qb-collapse]').click();
  const collapsedBar = await waitFor('the collapsed queue ribbon', () => $('[data-t3-queue-bar="collapsed"]'));
  assertToolbar(collapsedBar, 2, true);
  await assertToasts(collapsedBar, 'collapsed');
  // Stale snapshot warning badge, capsule marker, and peek danger banner.
  updateQueue({
    hosts: qSnap.hosts.map(x => x.environmentId === 'env-win'
      ? { ...x, snapshotStale: true, snapshotAgeMs: 95_000, daemonRunning: false }
      : x),
    items: qSnap.items.map(it => it.environmentId === 'env-win'
      ? { ...it, hostSnapshotStale: true, hostDaemonRunning: false, snapshotAgeMs: 95_000 }
      : it)
  });
  const warning = await waitFor('the collapsed stale snapshot badge', () => collapsedBar.querySelector('[data-t3-queue-stale="env-win"]'));
  assertWarning(warning);
  assertToolbar(collapsedBar, 2, true);
  collapsedBar.querySelector('[data-qb-collapse]').click();
  await waitFor('the expanded stale snapshot badge', () => bar.querySelector('.qb-meta [data-t3-queue-stale="env-win"]'));
  assertToolbar(bar, 2);
  assertWarning(bar.querySelector('[data-t3-queue-stale="env-win"]'));
  const stalePill = bar.querySelector('.qb-tracks [data-t3-queue-pill="j1"]');
  if (!stalePill || !stalePill.classList.contains('stale') || !stalePill.textContent.includes('停更')) {
    throw Error('stale pill indicator missing');
  }
  assertWarning(stalePill.querySelector('.qb-pmeta'));
  stalePill.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  const staleBanner = await waitFor('the positioned stale peek warning', () => $('[data-positioned] [data-t3-queue-peek-stale="j1"]'));
  assertWarning(staleBanner);
  updateQueue({ hosts: [...qSnap.hosts,
    { ...qSnap.hosts[1], environmentId: 'env-linux', label: 'Linux renderer', shortLabel: 'Linux renderer', snapshotStale: true, snapshotAgeMs: 96000 },
    { ...qSnap.hosts[1], environmentId: 'env-ci', label: 'Windows build agent', shortLabel: 'Windows build agent', daemonRunning: false },
    { ...qSnap.hosts[1], environmentId: 'env-offline', label: '远端离线设备', shortLabel: '远端离线设备', connected: false }] });
  const multiWarning = await waitFor('the five-machine toolbar with both warnings', () => {
    const el = bar.querySelector('[data-t3-queue-stale]');
    return el?.textContent.includes('×2')&&bar.querySelector('[data-t3-queue-daemon-off]')&&el;
  });
  assertToolbar(bar, 5);
  assertWarning(multiWarning);
  assertWarning(bar.querySelector('[data-t3-queue-daemon-off]'));
  qRoot.unmount();
  if (qListeners.size || [...qBadgeListeners.values()].some(set => set.size)) throw Error('queue store listener leaked');
}
const faultMessages={module:'fixture import failed',activate:'fixture activation failed',view:'fixture render failed'};

async function runFault(react, renderer, createSlot, phase, message) {
  const loaders={
    module:()=>import('./fixture-import-failure.js'),
    activate:async()=>({activate(){throw Error(message)}}),
    view:async()=>({activate:()=>()=>{throw Error(message)}})
  };
  const caught=[];
  // The production boundary still logs once. Check React's separate caught-error report here.
  const root=renderer.createRoot(app(),{onCaughtError:error=>caught.push(error.message)});
  const h=react.createElement, Bad=createSlot(react,undefined,loaders[phase]);
  let clicks=0;
  root.render(h('main',null,h('button',{onClick:()=>clicks++},'host'),h(Bad)));
  await waitFor('React to report the '+phase+' fixture error',()=>caught.length);
  app().querySelector('button').click();
  root.unmount();
  if(clicks!==1||caught.length!==1||caught[0]!==message)throw Error('Unexpected React error or broken host button: '+caught.join(', '));
}

async function preparePage(temp) {
  let plugin=front+'assets/t3-plugins-v1.js';
  if(process.argv.includes('--source')){
    const {pluginFiles,pluginFile}=await import('./frontend.mjs');
    fs.mkdirSync(path.join(temp,'assets'));
    for(const [name,bytes] of pluginFiles(root,adapter,front))fs.writeFileSync(path.join(temp,name),bytes,{flag:'wx'});
    plugin='./'+pluginFile;
  }
  fs.writeFileSync(path.join(temp,'fixture-import-failure.js'),'throw Error('+JSON.stringify(faultMessages.module)+');');
  // The packaged stylesheet addresses fonts from the desktop asset root.
  const hostCss=fs.readFileSync(path.join(frontDir,'assets/ownerWindow-C05XvV0f.css'),'utf8');
  fs.writeFileSync(path.join(temp,'host.css'),hostCss.replaceAll('url(/assets/','url('+front+'assets/'),'utf8');
  const html=`<!doctype html><html lang="zh-CN" class="light"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src file:; connect-src 'none'; style-src file: 'unsafe-inline'; script-src file: 'unsafe-inline'">
<link rel="stylesheet" href="./host.css">
<style>html{color-scheme:light}body{margin:0;background:var(--background);color:var(--foreground)}</style>
<div id="app"></div><output id="test" hidden>PENDING</output>
<script type="module">
import {KK as SH,vH as hH,TA as aD} from '${front+adapter.react}';
import {nS as tS,sS as aS,Fx as Wp,rS as nS} from '${front+adapter.store}';
import '${front+adapter.chat}';
if(typeof nS.environmentThreadsAtom!=='function')throw Error('Missing environment threads');
if(!aS||typeof Wp.projectAtom!=='function'||typeof tS.threadAtom!=='function'||typeof aD.subscribe!=='function'||typeof aD.get!=='function')throw Error('Missing thread store');
const app=${app};
const $=${$};
const projection=${projection};
${waitFor}
${assertReadable}
${runMetrics}
${runQueue}
${runFault}
const react=SH(), renderer=hH(), loadPlugin=()=>import(${JSON.stringify(plugin)});
const createSlot=${createPluginSlot};
window.uiTests={
  metrics:()=>runMetrics(react,renderer,loadPlugin,createSlot),
  queue:(width,height)=>runQueue(react,renderer,loadPlugin,width,height),
  fault:(phase,message)=>runFault(react,renderer,createSlot,phase,message)
};
</script>`;
  const file=path.join(temp,'verify-ui.html');
  fs.writeFileSync(file,html,'utf8');
  return pathToFileURL(file).href;
}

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

async function verifyInChromium(temp, pageUrl) {
  const chrome=spawn(resolveChrome(),['--headless','--user-data-dir='+path.join(temp,'profile'),
    '--disk-cache-dir='+path.join(temp,'cache'),'--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    '--disable-background-networking','--disable-gpu','--allow-file-access-from-files','about:blank'],{
    windowsHide:true,env:{...process.env,TEMP:temp,TMP:temp,TMPDIR:temp},stdio:['ignore','ignore','pipe']
  });
  const events=new EventEmitter();
  const disconnected=new AbortController();
  const signal=AbortSignal.any([AbortSignal.timeout(30000),disconnected.signal]);
  let stderr='', socket, id=0, expectedError=null, receivedErrors=0, ignoredHostRootError=false;
  const problems=[];
  function assertClean() {
    if(problems.length)throw Error(problems.join('\n'));
  }
  const stopped=new Promise(resolve=>chrome.once('close',resolve));
  chrome.once('error',error=>disconnected.abort(error));
  chrome.once('close',(code,signal)=>disconnected.abort(Error('Chromium closed ('+(code??signal)+') '+stderr.trim())));
  chrome.stderr.setEncoding('utf8').on('data',chunk=>{
    stderr=(stderr+chunk).slice(-8192);
    const port=stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//)?.[1];
    if(port)events.emit('chrome-port',port);
  });
  try {
    const [port]=await once(events,'chrome-port',{signal});
    const list=await fetch('http://127.0.0.1:'+port+'/json/list',{signal});
    if(!list.ok)throw Error('Cannot list Chromium targets: HTTP '+list.status);
    const target=(await list.json()).find(entry=>entry.type==='page');
    if(!target?.webSocketDebuggerUrl)throw Error('Chromium did not create a page target');
    socket=new WebSocket(target.webSocketDebuggerUrl);
    socket.addEventListener('error',()=>disconnected.abort(Error('Chromium DevTools websocket error')));
    socket.addEventListener('close',()=>disconnected.abort(Error('Chromium DevTools websocket closed')));
    socket.addEventListener('message',({data})=>{
      const packet=JSON.parse(data);
      if(packet.id)events.emit(String(packet.id),packet);
      else events.emit(packet.method,packet.params);
    });
    await once(socket,'open',{signal});
    async function send(method,params={}) {
      const request=++id;
      const reply=once(events,String(request),{signal});
      socket.send(JSON.stringify({id:request,method,params}));
      const [{result,error}]=await reply;
      if(error)throw Error(method+': '+error.message);
      return result;
    }
    async function evaluate(expression) {
      const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      if(exceptionDetails)throw Error(exceptionDetails.exception?.description??exceptionDetails.text);
      return result.value;
    }
    events.on('Runtime.consoleAPICalled',({type,args,stackTrace})=>{
      if(type!=='error'&&type!=='assert')return;
      const location=stackTrace?.callFrames[0]?.url;
      if(expectedError&&type==='error'&&location===pageUrl&&args.length===2&&args[0].value==='[T3C-Metrics] Plugin disabled'&&
         args[1].subtype==='error'&&args[1].description?.split('\n',1)[0]==='Error: '+expectedError){
        receivedErrors++;
        return;
      }
      problems.push('Console '+type+' at '+location+' '+args.map(arg=>arg.description??String(arg.value)).join(' '));
    });
    events.on('Runtime.exceptionThrown',({exceptionDetails:detail})=>{
      const exception=detail.exception?.description??detail.text;
      const frames=exception.split('\n');
      // Importing the official ChatView graph starts the stock desktop entry. This
      // fixture has #app instead of the desktop's #root and never mounts the stock app.
      const from=frame=>frame?.trim().replace(/:\d+:\d+\)?$/,'');
      if(!ignoredHostRootError&&detail.url===front+adapter.react&&frames.length===3&&
         frames[0]==='Error: Minified React error #299; visit https://react.dev/errors/299 for the full message or use the non-minified dev environment for full errors and additional helpful warnings.'&&
         from(frames[1])==='at e.createRoot ('+front+adapter.react&&from(frames[2])==='at '+front+adapter.sidebar){
        ignoredHostRootError=true;
        return;
      }
      problems.push('Page exception at '+detail.url+' '+exception);
    });
    events.on('Log.entryAdded',({entry})=>{
      if(entry.level==='error')problems.push('Browser '+entry.source+' error at '+entry.url+' '+entry.text);
    });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Log.enable');
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'},{name:'prefers-reduced-motion',value:'no-preference'}]});
    const setViewport=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,mobile:false,deviceScaleFactor:1});
    await setViewport(1250,930);
    const [navigation]=await Promise.all([send('Page.navigate',{url:pageUrl}),once(events,'Page.loadEventFired',{signal})]);
    if(navigation.errorText)throw Error('Cannot load UI fixture: '+navigation.errorText);
    assertClean();
    await evaluate('uiTests.metrics()');
    assertClean();
    for(const [width,height] of [[960,720],[1250,930],[1440,900]]){
      await setViewport(width,height);
      await evaluate('uiTests.queue('+width+','+height+')');
      assertClean();
    }
    for(const [phase,message] of Object.entries(faultMessages)){
      expectedError=message;
      receivedErrors=0;
      await evaluate('uiTests.fault('+JSON.stringify(phase)+','+JSON.stringify(message)+')');
      expectedError=null;
      assertClean();
      if(receivedErrors!==1)throw Error('Expected one plugin boundary error for '+phase+', saw '+receivedErrors);
    }
    const result=await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>setTimeout(()=>{
      const output=document.getElementById('test');
      output.textContent='PASS';
      resolve(output.outerHTML);
    },0)))`);
    assertClean();
    if(result!=='<output id="test" hidden="">PASS</output>')throw Error('UI did not report PASS');
  } catch(error) {
    if(problems.length&&!error.message.includes(problems[0]))throw Error(error.message+'\n'+problems.join('\n'),{cause:error});
    throw error;
  } finally {
    if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({id:++id,method:'Browser.close'}));
    else chrome.kill();
    const forceClose=setTimeout(()=>chrome.kill(),2000);
    await stopped;
    clearTimeout(forceClose);
    socket?.close();
  }
  assertClean();
}

const tempParent=fs.realpathSync.native(os.tmpdir());
const temp=fs.mkdtempSync(path.join(tempParent,'t3c-ui-'));
const start=performance.now();
try {
  await verifyInChromium(temp,await preparePage(temp));
} finally {
  if(path.dirname(fs.realpathSync.native(temp))!==tempParent)throw Error('Unexpected test directory');
  fs.rmSync(temp,{recursive:true,maxRetries:4,retryDelay:100});
}
console.log('<output id="test">PASS</output> ('+((performance.now()-start)/1000).toFixed(2)+' s, 960×720 / 1250×930 / 1440×900)');
