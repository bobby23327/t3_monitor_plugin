import assert from 'node:assert/strict';
import {createMonitor,activity} from './monitor.mjs';
import {fullPath,workingRoot,createReview,checkType,conflicts,agentRows,trackWait,gantt} from './runs.mjs';

const file=(name,extra={})=>({id:'file',runId:'r',type:'file_change',status:'completed',fileName:name,...extra});
const cmd=(input,extra={})=>({id:'cmd',runId:'r',type:'command_execution',status:'completed',exitCode:0,input,...extra});
const edit=file('src/main.cs',{completedAt:2000});
const test=cmd('dotnet test',{startedAt:1000,completedAt:3100});
function review(...items){
  const tracker=createReview();
  items.forEach((i,n)=>tracker.visit(i,n));
  return tracker.result();
}
for(const [command,kind] of [['dotnet build','build'],['npm run test','test'],['cmake --build .','build'],
  ['pnpm lint','lint'],['python -m pytest -q','test'],['cargo check','lint'],['ctest --test-dir build','test'],
  ['node test.mjs','test'],['npm test && echo ok',null],['pytest --collect-only',null],['dotnet test --help',null],['echo dotnet build',null]]){
  assert.equal(checkType(cmd(command)),kind,command);
}
for(const [command,kind] of [
  ['ctest -R "^(unit_tests|integration_tests)$"','test'],
  ["ctest -R '^(unit_tests|integration_tests)$'",'test'],
  ['& "C:\\Program Files\\CMake\\bin\\ctest.exe" -R "unit|integration"','test'],
  ['/usr/local/bin/ctest -R unit_tests','test'],
  ['C:\\tools\\ctest.exe -N',null],
  ['ctest --show-only=json-v1',null],
  ['ctest --show-only',null],
  ['ctest -R --show-only --output-on-failure','test'],
  ['pytest --collect-only',null],
  ['python -B -X utf8 -m pytest --co',null],
  ['python -B -m pytest --setup-plan',null],
  ['python -B -m pytest --setup-only',null],
  ['python -B -X utf8 -m pytest -q','test'],
  ['python -B -X utf8 tools/build.py --preset win-debug configure build','build'],
  ['python -B .\\tools\\build.py --preset win-debug -R "unit|integration" test','test'],
  ['python tools/build.py --preset win-debug --fast','build'],
  ['ninja -C build moze_unit_tests','build'],
  ['ninja -vn -C build',null],
  ['ninja -t targets',null],
  ['ctest -R "unit|integration" && echo good',null],
  ['ctest -R "unclosed',null],
  ['python -B tools/jobq.py run --lane cpu-build -- ctest -R "unit|integration"','test'],
  ['python -B tools/jobq.py run -- python -X utf8 tools/build.py --preset win-debug build','build'],
  ['python -B tools/jobq.py run -- ctest --show-only=json-v1',null],
  ['python -B tools/jobq.py run -- ctest -N',null],
  ['python -B tools/jobq.py submit -- ctest',null],
  ['python -B tools/jobq.py run -- echo ctest',null],
  ['python -B tools/jobq.py run -- ctest || exit 0',null],
])assert.equal(checkType(cmd(command)),kind,command);
assert.equal(review(edit).status,'unchecked');
assert.equal(review(edit,test).status,'stale');
assert.equal(review(test,edit,cmd('dotnet build')).status,'stale');
assert.equal(review(test,edit,cmd('dotnet test')).status,'passed');
assert.equal(review(edit,cmd('npm test',{exitCode:undefined})).status,'unknown');
assert.equal(review(edit,cmd('npm test',{exitCode:1}),cmd('npm run build')).status,'failed');
assert.equal(review(cmd('npm test',{outputIndicatesFailure:true})).status,'failed');
assert.equal(review(cmd('dotnet test',{status:'cancelled'})).status,'stopped');
assert.equal(review(cmd('npm test',{status:'running'})).status,'running');
assert.equal(review(file('a.cs',{status:'failed'})).status,null);
const ctestFail=cmd('ctest --test-dir build -R "unit|integration"',{id:'ctest-failed',exitCode:7,startedAt:100});
const pytestPass=cmd('pytest -q',{id:'pytest-pass',startedAt:200});
const otherTarget=cmd('ctest --test-dir build -R unit',{id:'narrow',startedAt:300});
const otherDir=cmd('ctest --test-dir other -R "unit|integration"',{id:'other-dir',startedAt:400});
const retry=cmd("ctest.exe --test-dir build -R 'unit|integration' --output-on-failure",{id:'retry',startedAt:500});
const unresolved=review(ctestFail,pytestPass,otherTarget,otherDir,{...retry,exitCode:undefined});
assert.deepEqual(unresolved.rows.map(({kind,id,outcome})=>({kind,id,outcome})),
  [{kind:'test',id:'ctest-failed',outcome:'failed'}]);
assert.equal(review(ctestFail,pytestPass,otherTarget,retry).status,'passed');
assert.equal(review(cmd('ctest -N'),cmd('pytest --co')).status,null);
const queuedCheck=cmd('python -B tools/jobq.py run -- ctest -R "unit|integration"');
assert.equal(review({...queuedCheck,exitCode:undefined}).status,'unknown');
assert.equal(review({...queuedCheck,exitCode:1}).status,'failed');
assert.equal(review(queuedCheck).status,'passed');
assert.equal(fullPath('src/../src/File.cs','C:\\Repo'),'c:/repo/src/file.cs');
assert.equal(fullPath('C:/repo/src/FILE.CS','D:/else'),'c:/repo/src/file.cs');
assert.equal(fullPath('\\\\Host\\Share\\Src\\A.cs',null),'//host/share/src/a.cs');
assert.notEqual(fullPath('A.cs','/opt/repo'),fullPath('a.cs','/opt/repo'));
assert.equal(fullPath('\\\\?\\C:\\Repo\\SRC\\File.cs',null),'c:/repo/src/file.cs');
assert.equal(fullPath('File.cs','\\\\?\\C:\\Repo\\SRC'),'c:/repo/src/file.cs');
assert.equal(fullPath('\\\\?\\UNC\\Host\\Share\\Src\\A.cs',null),'//host/share/src/a.cs');
assert.equal(fullPath('src/A.cs',null),null);
assert.equal(fullPath('/../a.cs'),null);
assert.equal(workingRoot({thread:{worktreePath:'F:/tree'},checkpointScopes:[{runId:'r',kind:'root_run',cwd:'F:/repo'}]},'r'),'F:/tree');

const flow={id:'g',runId:'r',status:'running',workflow:{agents:[
  {index:1,label:'compile',state:'completed',childThreadId:'c1',queuedAt:100,startedAt:200,completedAt:500},
  {index:2,label:'test',state:'running',startedAt:300},
  {index:3,label:'lint',state:'completed',startedAt:500,durationMs:100},
  {index:4,label:'queued',state:'queued',queuedAt:700}
]}};
const workers=agentRows({thread:{id:'p'},subagents:[flow,{id:'detail',runId:'r',status:'failed'}]},'r','env');
assert.equal(workers.length,5);
const graph=gantt(workers,800);
assert.equal(graph.peak,2);
assert.equal(graph.span,700);
assert.equal(graph.bars[0].waiting,100);
assert.equal(graph.bars[3].waiting,100);
assert.equal(graph.bars[4].elapsed,null);
assert.equal(graph.bars[4].spans.length,0);
const run={key:'agent',signature:'same',start:0,active:true};
const waits=trackWait([{...run,status:'waiting'}],null,600);
const continued=trackWait([{...run,status:'running'}],waits,800);
assert.equal(gantt([...continued.values()],900).bars[0].waiting,200);
assert.equal(gantt([],0).span,null);
function compareSummary(rows,now){
  const details=gantt(rows,now);
  assert.deepEqual(gantt.summary(rows,now),{
    active:details.bars.filter(row=>row.active).length,peak:details.peak,span:details.span
  });
  return details;
}
compareSummary(workers,800);
compareSummary([],0);
const shortWorker={key:'short',active:false,start:102,end:108};
let longWaits;
for(let i=0;i<40;i++){
  longWaits=trackWait([{...run,status:'waiting'}],longWaits,100+20*i);
  longWaits=trackWait([{...run,status:'running'}],longWaits,110+20*i);
}
const longWorker=longWaits.get(run.key);
assert.equal(longWorker.waits.length,32);
const truncated=compareSummary([longWorker,shortWorker],1000);
assert.equal(truncated.bars[0].waiting,400);
assert.equal(truncated.bars[0].spans.filter(s=>s.kind==='wait').length,32);
assert.equal(truncated.peak,1,'the short worker ran during an evicted wait');
assert.equal(compareSummary([longWorker,{...shortWorker,start:99}],1000).peak,2);
const currentWait=trackWait([{...run,status:'waiting'}],longWaits,900).get(run.key);
const duringWait=compareSummary([currentWait,shortWorker],925);
assert.equal(duringWait.bars[0].waiting,425);
assert.equal(duringWait.bars[0].spans.filter(s=>s.kind==='wait').length,32);

let timer=null,onRunning=null,onVisibility=null,now=0;
const page={hidden:false,addEventListener(k,f){onVisibility=f},removeEventListener(){onVisibility=null}};
const clock={Date:{now:()=>now},setTimeout(f,ms){assert.equal(ms,500);assert.equal(timer,null);timer=f;return 1},clearTimeout(){timer=null}};
function tick(){const f=timer;timer=null;now+=500;f()}
const key=id=>activity.key({environmentId:'local',threadId:id});
const sources=new Map();
const p=(id,root='F:/repo',env='local')=>({thread:{id,projectId:'project',worktreePath:root,title:id},runs:[{id:'r',status:'running',requestedAt:0}],
  attempts:[],nodes:[],subagents:[],providerThreads:[],providerTurns:[],turnItems:[edit]});
const data={a:p('a',null),b:p('b'),c:p('c','F:/tree'),d:p('d')};
const groups=new Map([['local',new Set(['a','b','c'])],['remote',new Set(['d'])]]);
const observe=(target,fn)=>{
  const id=target.threadId;
  assert.ok(!sources.has(id),'duplicate '+id);
  sources.set(id,fn);fn(data[id]);return ()=>sources.delete(id);
};
const monitor=createMonitor(observe,page,clock,{
  watchRunning(fn){onRunning=fn;fn(groups);return ()=>{onRunning=null}},
  projectRoot:(env,id)=>env==='local'&&id==='project'?'F:/repo':null
});
const parent=monitor({environmentId:'local',threadId:'a'});
const stop=parent.subscribe(()=>{});
assert.equal(sources.size,4);
tick();
assert.equal(conflicts.read(key('a'))[0].owners.length,2);
assert.equal(conflicts.read(key('c')),undefined);
assert.equal(conflicts.all().length,1);
const originalA=data.a;
data.a={...originalA,checkpointScopes:[{runId:'r',kind:'root_run',cwd:'\\\\?\\F:\\tree'}]};
sources.get('a')(data.a);
assert.deepEqual(conflicts.read(key('a'))[0].owners.map(row=>row.key).sort(),[key('a'),key('c')].sort());
assert.equal(conflicts.read(key('b')),undefined);
assert.equal(conflicts.read(activity.key({environmentId:'remote',threadId:'d'})),undefined);
tick();
data.a=originalA;
sources.get('a')(data.a);
tick();
assert.deepEqual(conflicts.read(key('a'))[0].owners.map(row=>row.key).sort(),[key('a'),key('b')].sort());
const release=monitor({environmentId:'local',threadId:'b'}).subscribe(()=>{});
assert.equal(sources.size,4);
release();
assert.equal(sources.size,4);
const previous=conflicts.read(key('a'));
for(let j=0;j<1000;j++)sources.get('b')(data.b);
tick();
assert.equal(conflicts.read(key('a')),previous);
data.b.turnItems=[file('other.cs')];sources.get('b')(data.b);tick();
assert.equal(conflicts.all().length,0);
data.b.turnItems=[file('other.cs',{changes:[{path:'new.cs',oldPath:'SRC\\MAIN.cs'}]})];
sources.get('b')(data.b);tick();
assert.equal(conflicts.all().length,1);
page.hidden=true;onVisibility();
assert.equal(timer,null);
assert.equal(onRunning,null);
assert.equal(sources.size,1);
assert.equal(conflicts.all().length,0);
page.hidden=false;onVisibility();tick();
assert.equal(conflicts.all().length,1);
onRunning(new Map([['local',new Set(['a'])]]));
assert.equal(conflicts.all().length,0);
assert.equal(sources.size,1);
stop();
assert.equal(sources.size,0);
assert.equal(timer,null);
assert.equal(onRunning,null);
assert.equal(onVisibility,null);
console.log('Passed: verification outcomes, late worktree paths, parallel intervals and summaries, activity lifecycle and burst coalescing.');
