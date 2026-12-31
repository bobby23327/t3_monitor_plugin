// Only structured tool events count as evidence. Never infer success from chat text.
const number=Number.isFinite;
const time=t=>t==null?NaN:typeof t==='number'?t:t.epochMilliseconds??Date.parse(t);
const active=new Set(['running','pending','waiting','queued','preparing','starting']);
const checkKinds=['build','test','lint'];
const inspection=/^(?:--help|-h|--version|--list-tests|--list-presets|--dry-run|--collect-only|--no-run)(?:=|$)/i;

// Recognize direct commands only. Shell operators outside quotes make a
// command's exit status ambiguous; inside quotes they are part of an argument.
function commandArgs(input) {
  const argv=[];
  let arg='',quote='',started=false;
  for(let i=/^&[ \t]/.test(input)?1:0;i<input.length;i++){
    const c=input[i];
    if(quote){
      if(c===quote)quote='';
      else if(quote==='"'&&c==='\\'&&input[i+1]==='"')arg+=input[++i];
      else if(quote==='"'&&(c==='\x60'||c==='$'&&input[i+1]==='('))return null;
      else arg+=c;
    }else if(c==='"'||c==="'"){
      quote=c;
      started=true;
    }else if(c===' '||c==='\t'){
      if(started)argv.push(arg);
      arg='';
      started=false;
    }else{
      if(';&|<>()\x60\r\n'.includes(c))return null;
      arg+=c;
      started=true;
    }
  }
  if(quote)return null;
  if(started)argv.push(arg);
  return argv;
}

const program=value=>value?.split(/[\\/]/).at(-1).replace(/\.exe$/i,'').toLowerCase();
const python=/^(?:py|python(?:3(?:\.\d+)?)?)$/;
function script(value,name){
  const path=value?.replaceAll('\\','/').toLowerCase();
  return path==='tools/'+name||path?.endsWith('/tools/'+name);
}
const buildValues=new Set(['--preset','--build-dir','--cache','--sccache','-D','--target','-t','--jobs','-j',
  '--shader-jobs','--gpu-mode','--test-filter','-R','--label','-L','--exclude-label','-LE','--diff-base']);
const ctestValues=new Set(['-R','-E','-L','-LE','-I','-C','-j','--parallel','--test-dir','--preset',
  '--tests-regex','--exclude-regex','--label-regex','--label-exclude','--tests-from-file','--exclude-from-file']);
const pytestValues=new Set(['-k','-m','-c','--rootdir','--confcutdir','-o','--override-ini','--ignore','--ignore-glob']);
const ctestDisplay=new Set(['--output-on-failure','-V','--verbose','-VV','--extra-verbose']);
function flags(args,values){
  const options=[];
  for(let i=0;i<args.length&&args[i]!=='--';i++){
    if(values?.has(args[i]))i++;
    else options.push(args[i]);
  }
  return options;
}
function verification(argv,cwd) {
  const [command,...rest]=argv;
  let args=rest,tool=program(command);
  if(python.test(tool)){
    let i=0;
    while(args[i]==='-B'||args[i]?.startsWith('-X'))i+=args[i]==='-X'?2:1;
    const entry=args[i++];
    if(entry==='-m'){
      tool=args[i++]?.toLowerCase();
      if(tool!=='pytest'&&tool!=='unittest')return null;
    }else if(script(entry,'jobq.py')){
      // jobq run waits and returns the inner process status. Submission does not.
      if(args[i++]!=='run')return null;
      const split=args.indexOf('--',i);
      if(split<0||split===args.length-1)return null;
      const queue=args.slice(i,split);
      if(queue.some(arg=>inspection.test(arg)))return null;
      const dir=queue.findLastIndex(arg=>arg==='--cwd'||arg.startsWith('--cwd='));
      const innerCwd=dir<0?cwd:queue[dir]==='--cwd'?queue[dir+1]:queue[dir].slice(6);
      return verification(args.slice(split+1),innerCwd);
    }else if(script(entry,'build.py'))tool='tools/build.py';
    else return null;
    args=args.slice(i);
  }else if(tool==='npx'||tool==='pnpm'&&args[0]?.toLowerCase()==='exec'){
    const index=tool==='npx'?0:1;
    tool=program(args[index]);
    if(!['jest','vitest','playwright','eslint','tsc'].includes(tool))return null;
    args=args.slice(index+1);
  }else if(tool==='unittest')return null;
  if(!tool)return null;

  const options=flags(args,tool==='ctest'?ctestValues:tool==='pytest'?pytestValues:tool==='tools/build.py'?buildValues:null);
  if(options.some(arg=>inspection.test(arg)))return null;
  let kind;
  const action=args[0]?.toLowerCase();
  if(tool==='ctest'){
    if(options.some(arg=>arg==='-N'||arg.startsWith('--show-only')||arg==='--print-labels'))return null;
    kind='test';
  }else if(tool==='pytest'){
    if(options.some(arg=>/^--(?:co|collectonly|setup-plan|setup-only|setuponly|fixtures(?:-per-test)?|markers)(?:=|$)/.test(arg)))return null;
    kind='test';
  }else if(tool==='ninja'){
    if(options.some(arg=>/^-(?:t|[nv]*n)/.test(arg))||args.includes('-dlist')||
      args.some((arg,i)=>arg==='-d'&&args[i+1]==='list'))return null;
    kind='build';
  }else if(tool==='tools/build.py'){
    if(options.some(arg=>['build','configure','--fast','--impacted'].includes(arg)))kind='build';
    else if(options.includes('test'))kind='test';
    else if(options.includes('format')||options.includes('boundaries'))kind='lint';
  }else if(['npm','yarn','pnpm','bun'].includes(tool)){
    if(action==='run')args=args.slice(1);
    const task=args[0]?.toLowerCase();
    if(task==='build'||task==='test')kind=task;
    else if(['check','lint','typecheck'].includes(task))kind='lint';
  }else if(tool==='node'){
    if(action==='--test'||/^(?:\.[\\/])?test(?:[-.][\w-]+)*\.[cm]?js$/i.test(args[0]??''))kind='test';
  }else if(tool==='cmake'&&action==='--build'||tool==='msbuild'||
    tool==='mvn'&&['compile','package'].includes(action)||/^gradlew?$/.test(tool)&&['assemble','build'].includes(action))kind='build';
  else if(['dotnet','go','cargo'].includes(tool)&&action==='build')kind='build';
  else if(['dotnet','go','cargo','mvn','gradle','gradlew','playwright'].includes(tool)&&action==='test'||
    ['unittest','jest','vitest'].includes(tool)&&!(tool==='vitest'&&action==='list'))kind='test';
  else if(tool==='dotnet'&&action==='format'&&args[1]?.toLowerCase()==='--verify-no-changes'||
    tool==='cargo'&&['clippy','check'].includes(action)||tool==='go'&&action==='vet'||
    tool==='ruff'&&action==='check'||tool==='eslint'||tool==='tsc'&&action==='--noemit')kind='lint';

  // Retrying with presentation-only CTest options still checks the same target.
  if(tool==='ctest'){
    let value=false;
    args=args.filter(arg=>{
      const keep=value||!ctestDisplay.has(arg);
      value=!value&&ctestValues.has(arg);
      return keep;
    });
  }
  return kind?{kind,scope:JSON.stringify([cwd??null,tool,args])}:null;
}

function checkOf(item) {
  if(item?.type!=='command_execution'||item.toolNonExecutionKind||typeof item.input!=='string')return null;
  const argv=commandArgs(item.input.trim());
  return argv?.length?verification(argv,item.cwd):null;
}
export function checkType(item) {
  return checkOf(item)?.kind??null;
}

function outcome(i) {
  if(active.has(i.status))return 'running';
  if(i.status==='cancelled'||i.status==='interrupted')return 'stopped';
  if(i.status==='failed'||i.outputIndicatesFailure||number(i.exitCode)&&i.exitCode!==0)return 'failed';
  return i.status==='completed'&&i.exitCode===0?'passed':'unknown';
}
export function pathsOf(i) {
  if(i.type!=='file_change'||i.toolNonExecutionKind||!['running','completed'].includes(i.status))return [];
  return i.changes?.length?i.changes.flatMap(c=>[c.path,c.oldPath]).filter(Boolean):i.fileName?[i.fileName]:[];
}

const later=(a,b)=>!b||(number(a.start)&&number(b.start)&&a.start!==b.start?a.start>b.start:a.index>=b.index);

// A new edit invalidates every earlier pass. A failed target remains visible
// until that target passes again, with one display row per kind of check.
export function createReview() {
  const checks=new Map(),files=new Set();
  let edit,editing=false;
  return {
    visit(i,index) {
      if(i.type==='file_change'&&!i.toolNonExecutionKind&&(i.status==='completed'||i.status==='running')){
        if(i.status==='running')editing=true;
        const at=time(i.completedAt??i.updatedAt??i.startedAt);
        if(!edit||!number(edit.at)||!number(at)||at>=edit.at)edit={at,index,id:i.id};
        for(const file of pathsOf(i))files.add(file);
        return;
      }
      const match=checkOf(i);
      if(!match)return;
      const {kind,scope}=match;
      const start=time(i.startedAt);
      const end=time(i.completedAt);
      const check={kind,index,start,id:i.id,outcome:outcome(i),code:i.exitCode,
        elapsed:end>=start?end-start:null,command:i.input.trim().slice(0,150)};
      const old=checks.get(scope);
      if(!later(check,old?.latest))return;
      const failure=check.outcome==='failed'?check:check.outcome==='passed'?null:old?.failure;
      checks.set(scope,{latest:check,failure});
    },
    result() {
      const latest=new Map(),failed=new Map(),rows=[];
      for(const {latest:check,failure} of checks.values()){
        if(later(check,latest.get(check.kind)))latest.set(check.kind,check);
        if(failure&&later(failure,failed.get(check.kind)))failed.set(check.kind,failure);
      }
      for(const kind of checkKinds){
        const check=failed.get(kind)??latest.get(kind);
        if(!check)continue;
        const newer=edit&&(editing||(number(check.start)&&number(edit.at)?
          check.start<edit.at||check.start===edit.at&&check.index<edit.index:check.index<edit.index));
        rows.push({...check,outcome:check.outcome==='passed'&&newer?'stale':check.outcome});
      }
      const stale=rows.some(c=>c.outcome==='stale');
      const status=['failed','running','stale','stopped','unknown','passed'].find(k=>rows.some(r=>r.outcome===k))??(edit?'unchecked':null);
      return {rows,stale,status,edit,editing,files:[...files]};
    }
  };
}

// Canonicalize reported paths lexically. A missing base is never guessed from a
// project name. The environment is part of the key, even for absolute paths.
export function fullPath(path,root) {
  if(typeof path!=='string'||!path||path.includes('\0')||path==='/dev/null')return null;
  const win=/^(?:[a-z]:[\\/]|\\\\|\/\/)/i;
  const windows=win.test(path)||(!path.startsWith('/')&&win.test(root));
  let value=path;
  if(!win.test(value)&&!value.startsWith('/')){
    if(!root||!win.test(root)&&!root.startsWith('/')||/^[a-z]:|^\\/i.test(value))return null;
    value=root+'/'+value;
  }
  if(windows){
    value=value.replaceAll('\\','/').toLowerCase();
    if(value.startsWith('//?/unc/'))value='//'+value.slice(8);
    else if(/^\/\/\?\/[a-z]:\//.test(value))value=value.slice(4);
    else if(value.startsWith('//?/'))return null;
  }
  const prefix=value.match(/^(?:[a-z]:\/|\/\/[^/]+\/[^/]+\/|\/)/)?.[0];
  if(!prefix)return null;
  const parts=[];
  for(const part of value.slice(prefix.length).split('/')){
    if(part===''||part==='.')continue;
    if(part==='..'){if(!parts.length)return null;parts.pop()}
    else parts.push(part);
  }
  return parts.length?prefix+parts.join('/'):null;
}

export function workingRoot(p,runId,workspace) {
  const t=p.thread;
  const scope=p.checkpointScopes?.findLast(s=>s.runId===runId&&s.kind==='root_run');
  if(t.worktreePath||scope?.cwd)return t.worktreePath||scope.cwd;
  const provider=p.providerThreads?.find(a=>a.id===t.activeProviderThreadId);
  const cwd=provider?.providerSessionId&&p.providerSessions?.find(s=>s.id===provider.providerSessionId)?.cwd;
  return cwd||workspace?.projectRoot?.(t.projectId);
}

// Keep canonical paths and memberships between updates. Data stays readable
// synchronously while listeners see only one notification for a burst.
export function createConflictIndex() {
  const threads=new Map(),byFile=new Map(),alerts=new Map();
  const subscriptions=new Map(),allListeners=new Set();
  let all=[],pending=new Set(),queued=false;
  function notify() {
    if(queued)return;
    queued=true;
    queueMicrotask(()=>{
      const keys=pending;
      pending=new Set();
      queued=false;
      allListeners.forEach(fn=>fn());
      for(const key of keys)subscriptions.get(key)?.forEach(fn=>fn());
    });
  }
  function alertChanged(id,before,next) {
    all=null;
    for(const {key} of before?.owners??[]){
      const thread=threads.get(key);
      thread.rows.delete(id);
      thread.snapshot=null;
      pending.add(key);
    }
    for(const {key} of next?.owners??[]){
      const thread=threads.get(key);
      thread.rows.set(id,next);
      thread.snapshot=null;
      pending.add(key);
    }
    notify();
  }
  function membership(key,file,name) {
    let owners=byFile.get(file.id);
    if(name===undefined){
      owners.delete(key);
      if(!owners.size)byFile.delete(file.id);
    }else{
      if(!owners)byFile.set(file.id,owners=new Map());
      owners.set(key,name);
    }
    const before=alerts.get(file.id);
    if(owners.size<2){
      if(before){
        alerts.delete(file.id);
        alertChanged(file.id,before,null);
      }
      return;
    }
    const next={path:file.path,name:owners.values().next().value,owners:[]};
    for(const key of owners.keys()){
      const {title,runId}=threads.get(key);
      next.owners.push({key,title,runId});
    }
    alerts.set(file.id,next);
    alertChanged(file.id,before,next);
  }
  function findFile(thread,name) {
    const path=fullPath(name,thread.root);
    if(!path)return;
    const id=JSON.stringify([thread.env,path]);
    return thread.paths.get(id)??{id,path};
  }
  function changedAt(before,after){
    const shared=Math.min(before.length,after.length);
    let i=0;
    while(i<shared&&before[i]===after[i])i++;
    if(i===shared){
      if(before.length===after.length)return -1;
      return Math.abs(before.length-after.length)===1?i:-2;
    }
    if(before.length!==after.length)return -2;
    for(let j=i+1;j<shared;j++)if(before[j]!==after[j])return -2;
    return i;
  }
  function updateOne(key,thread,files,index){
    const {raw,paths}=thread;
    const had=index<thread.files.length,has=index<files.length;
    const before=thread.files[index],name=files[index];
    const old=raw.get(before)?.file;
    if(old?.count>1||has&&raw.has(name))return false;
    const file=has?findFile(thread,name):undefined;
    if(file&&file!==old&&paths.has(file.id))return false;
    if(had)raw.delete(before);
    if(old&&old!==file){
      membership(key,old,undefined);
      paths.delete(old.id);
    }
    if(has)raw.set(name,{file});
    if(file){
      file.count=1;
      file.index=index;
      file.name=name;
      paths.set(file.id,file);
      membership(key,file,name);
      file.publishedName=name;
    }
    thread.files=files;
    return true;
  }
  function update(key,record) {
    let thread=threads.get(key);
    const files=record?.files;
    if(!files?.length){
      if(thread){
        for(const file of thread.paths.values())membership(key,file,undefined);
        threads.delete(key);
      }
      return;
    }
    const sameBase=thread&&record.root===thread.root&&record.env===thread.env;
    const sameOwner=thread&&record.title===thread.title&&record.runId===thread.runId;
    const change=sameBase?files===thread.files?-1:changedAt(thread.files,files):-2;
    const sameFiles=change===-1;
    if(sameOwner&&(sameFiles||change>=0&&updateOne(key,thread,files,change)))return;
    if(!thread){
      thread={raw:new Map(),paths:new Map(),rows:new Map(),generation:0};
      threads.set(key,thread);
    }
    const {raw,paths}=thread;
    Object.assign(thread,record);
    if(!sameFiles){
      if(!sameBase)raw.clear();
      const generation=++thread.generation;
      let current=0;
      for(let i=0;i<files.length;i++){
        const name=files[i];
        let entry=raw.get(name);
        if(!entry){
          const file=findFile(thread,name);
          if(file)paths.set(file.id,file);
          raw.set(name,entry={file});
        }
        if(entry.generation!==generation){
          entry.generation=generation;
          current++;
        }
        const file=entry.file;
        if(!file)continue;
        if(file.generation!==generation){
          file.generation=generation;
          file.index=i;
          file.count=0;
        }
        file.count++;
        file.name=name;
      }
      if(current!==raw.size){
        for(const [name,entry] of raw)if(entry.generation!==generation)raw.delete(name);
      }
      for(const [id,file] of paths){
        if(file.generation!==generation){
          membership(key,file,undefined);
          paths.delete(id);
        }
      }
    }
    for(const file of paths.values()){
      if(!sameOwner||file.publishedName!==file.name){
        membership(key,file,file.name);
        file.publishedName=file.name;
      }
    }
  }
  function read(key){
    const thread=threads.get(key);
    if(!thread?.rows.size)return undefined;
    return thread.snapshot??=[...thread.rows.entries()]
      .sort((a,b)=>thread.paths.get(a[0]).index-thread.paths.get(b[0]).index).map(([,row])=>row);
  }
  return {
    update,read,
    all:()=>all??=[...alerts.values()],
    listenAll(fn){allListeners.add(fn);return ()=>allListeners.delete(fn)},
    listen(key,fn){
      if(!subscriptions.has(key))subscriptions.set(key,new Set());
      const set=subscriptions.get(key);set.add(fn);
      return ()=>{set.delete(fn);if(!set.size)subscriptions.delete(key)};
    }
  };
}
export const conflicts=createConflictIndex();

// Workflow entries have state and millisecond timestamps. Ordinary agents use
// status and desktop dates. Do not count the workflow container as a worker.
export function agentRows(p,runId,env) {
  const rows=new Map();
  for(const parent of p.subagents??[]){
    const workflow=parent.workflow?.agents;
    for(const a of workflow?.length?workflow:[parent]){
      let status=a.state??a.status;
      if(a!==parent&&active.has(status)&&!active.has(parent.status))status=parent.status;
      if(parent.runId!==runId&&!active.has(status))continue;
      const id=a.remoteChild?.threadId??a.childThreadId;
      const environmentId=a.remoteChild?.environmentId??env;
      if(id===p.thread.id&&env===environmentId)continue;
      const key=id?JSON.stringify([environmentId,id]):JSON.stringify([parent.id,a.index??'agent']);
      const start=time(a.startedAt);
      const end=time(a.completedAt??(number(a.durationMs)?start+a.durationMs:null));
      const target=id?{environmentId,threadId:id}:null;
      const name=a.label||a.title||a.remoteChild?.title||a.remoteChild?.label||'子 Agent '+(rows.size+1);
      rows.set(key,{key,target,name,status,active:active.has(status),queued:time(a.queuedAt),start,end,
        model:a.executedModel??a.model??parent.model,signature:parent.id+':'+(a.attempt??0)});
    }
  }
  return [...rows.values()];
}

// Keep the most recent spans for drawing. The evicted edges are shared
// between immutable snapshots so old waits still affect the peak and total.
const pastWaits=new WeakMap();
// Only color waiting time that the visible monitor actually observed.
export function trackWait(rows,previous,now) {
  const next=new Map();
  const order=previous?.keys();
  let unchanged=previous?.size===rows.length;
  for(const row of rows){
    const old=previous?.get(row.key);
    if(unchanged&&order.next().value!==row.key)unchanged=false;
    if(old&&old.signature===row.signature&&old.status===row.status&&old.name===row.name&&
       old.model===row.model&&Object.is(old.start,row.start)&&Object.is(old.end,row.end)&&
       Object.is(old.queued,row.queued)&&(row.status!=='waiting'||number(old.since))){
      next.set(row.key,old);
      continue;
    }
    unchanged=false;
    const history=old?.signature===row.signature&&Object.is(old?.start,row.start)?old:null;
    const waits=history?.waits?.slice()??[];
    const waiting=row.status==='waiting';
    if(!waiting&&number(history?.since)){
      const end=number(row.end)?Math.min(row.end,now):now;
      if(end>history.since)waits.push([history.since,end]);
    }
    const tracked={...row,target:old?.target??row.target,waits,since:waiting?history?.since??now:null};
    let past=pastWaits.get(history);
    if(waits.length+(waiting?1:0)>32){
      const [start,end]=waits.shift();
      past={start,end,first:past?.first??start,ms:(past?.ms??0)+end-start,previous:past};
    }
    if(past)pastWaits.set(tracked,past);
    next.set(row.key,tracked);
  }
  return unchanged?previous:next;
}

function timeline(rows,now,details) {
  const edges=new Map();
  const bars=details?[]:null;
  const edge=(at,delta)=>edges.set(at,(edges.get(at)??0)+delta);
  let first=Infinity,last=-Infinity,active=0;
  for(const row of rows){
    if(row.active)active++;
    const end=row.active?now:row.end;
    const started=number(row.start);
    const queueEnd=started?row.start:end;
    const valid=started&&number(end)&&end>=row.start;
    const spans=details?[]:null;
    let waiting=0;
    if(number(row.queued)&&row.queued<queueEnd){
      first=Math.min(first,row.queued);
      last=Math.max(last,queueEnd);
      spans?.push({kind:'queued',start:row.queued,end:queueEnd});
      waiting+=queueEnd-row.queued;
    }
    if(valid){
      first=Math.min(first,row.start);
      last=Math.max(last,end);
      const past=pastWaits.get(row);
      // Evicted waits still contribute edges. Leave the omitted spans
      // unpainted so the chart does not show them as continuous execution.
      let cursor=past?Math.min(end,Math.max(row.start,past.end)):row.start;
      edge(row.start,1);
      edge(end,-1);
      const entirePast=past&&past.first>=row.start&&past.end<=end;
      if(entirePast)waiting+=past.ms;
      for(let wait=past;wait;wait=wait.previous){
        const start=Math.max(row.start,wait.start),stop=Math.min(end,wait.end);
        if(start>=stop)continue;
        if(!entirePast)waiting+=stop-start;
        edge(start,-1);
        edge(stop,1);
      }
      function wait(from,to){
        const start=Math.max(cursor,from),stop=Math.min(end,to);
        if(start>=stop)return;
        if(start>cursor)spans?.push({kind:'exec',start:cursor,end:start});
        spans?.push({kind:'wait',start,end:stop});
        edge(start,-1);
        edge(stop,1);
        waiting+=stop-start;
        cursor=stop;
      }
      for(const [start,stop] of row.waits??[])wait(start,stop);
      if(number(row.since))wait(row.since,end);
      if(end>cursor)spans?.push({kind:'exec',start:cursor,end});
    }
    bars?.push({...row,spans,elapsed:valid?end-row.start:null,waiting});
  }
  let peak=0,parallel=0;
  for(const at of [...edges.keys()].sort((a,b)=>a-b)){
    parallel+=edges.get(at);
    peak=Math.max(peak,parallel);
  }
  const span=first===Infinity?null:last-first;
  return details?{bars,first:span===null?null:first,last:span===null?null:last,peak,span}:{active,peak,span};
}

export function gantt(rows,now) {
  return timeline(rows,now,true);
}
gantt.summary=(rows,now)=>timeline(rows,now,false);
