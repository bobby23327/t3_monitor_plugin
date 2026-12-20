// Only structured tool events count as evidence. Never infer success from chat text.
const number=Number.isFinite;
const time=t=>t==null?NaN:typeof t==='number'?t:t.epochMilliseconds??Date.parse(t);
const active=new Set(['running','pending','waiting','queued','preparing','starting']);
const checkPatterns=[
  ['build',/^(?:dotnet build|cargo build|go build|cmake --build|msbuild|mvn (?:compile|package)|gradle(?:w)? (?:assemble|build)|(?:npm|yarn|pnpm|bun) (?:run )?build)(?:\s|$)/i],
  ['test',/^(?:dotnet test|go test|cargo test|ctest|pytest|(?:py|python3?) -m (?:pytest|unittest)|(?:npx |pnpm exec )?(?:jest|vitest(?: run)?|playwright test)|node --test|node (?:\.\/)?test(?:[-.][\w-]+)*\.[cm]?js|(?:npm|yarn|pnpm|bun) (?:run )?test|(?:mvn|gradle(?:w)?) test)(?:\s|$)/i],
  ['lint',/^(?:dotnet format --verify-no-changes|cargo (?:clippy|check)|go vet|(?:npx |pnpm exec )?(?:eslint|tsc --noEmit)|ruff check|(?:npm|yarn|pnpm|bun) (?:run )?(?:check|lint|typecheck))(?:\s|$)/i]
];
export function checkType(item) {
  if(item?.type!=='command_execution'||item.toolNonExecutionKind||typeof item.input!=='string')return null;
  const command=item.input.trim();
  // A compound command's final exit code is not the outcome of each step.
  if(!command||/[;&|\r\n]/.test(command)||/(?:^|\s)(?:--help|-h|--version|--list-tests|--dry-run|--collect-only|--no-run)(?:\s|$)/i.test(command))return null;
  const head=command.slice(0,140).replace(/[ \t]+/g,' ');
  return checkPatterns.find(([,re])=>re.test(head))?.[0]??null;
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

// A new edit invalidates all checks that started before it, including a
// command that finished successfully after the edit.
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
      const kind=checkType(i);
      if(!kind)return;
      const start=time(i.startedAt);
      const old=checks.get(kind);
      if(old&&start<old.start)return;
      const end=time(i.completedAt);
      checks.set(kind,{kind,index,start,id:i.id,outcome:outcome(i),code:i.exitCode,
        elapsed:end>=start?end-start:null,command:i.input.trim().slice(0,150)});
    },
    result() {
      const rows=[];
      for(const [kind] of checkPatterns){
        const check=checks.get(kind);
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
  if(windows)value=value.replaceAll('\\','/').toLowerCase();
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
  if(t.worktreePath||scope?.cwd)return t.worktreePath??scope.cwd;
  const provider=p.providerThreads?.find(a=>a.id===t.activeProviderThreadId);
  const cwd=provider?.providerSessionId&&p.providerSessions?.find(s=>s.id===provider.providerSessionId)?.cwd;
  return cwd||workspace?.projectRoot?.(t.projectId);
}

// A single index for all active local projections. Snapshot references only
// change for rows whose set of conflicts actually changed.
export function createConflictIndex() {
  const threads=new Map(),byFile=new Map(),alerts=new Map(),conflicts=new Map();
  const subscriptions=new Map(),allListeners=new Set();
  let all=[];
  function update(key,record) {
    const last=threads.get(key),files=record?.files;
    if(!files?.length&&!last)return;
    const sameBase=last&&record&&last.root===record.root&&last.env===record.env;
    const sameOwner=sameBase&&last.title===record.title&&last.runId===record.runId;
    if(sameOwner&&(last.files===files||last.files.length===files?.length&&
      last.files.every((file,i)=>file===files[i])))return;

    // Only resolve new raw names in this thread. Keep both rename endpoints
    // and collapse aliases that resolve to the same environment and path.
    const normalized=new Map(),raw=new Map();
    for(const name of files??[]){
      let file=sameBase&&last.raw.get(name);
      if(!file){
        const path=fullPath(name,record.root);
        if(!path)continue;
        file={id:JSON.stringify([record.env,path]),path,name};
      }
      raw.set(name,file);
      normalized.set(file.id,file);
    }
    if(normalized.size)threads.set(key,{...record,normalized,raw});
    else threads.delete(key);

    const affected=new Set();
    function change(file,add){
      let owners=byFile.get(file.id);
      if(!owners)byFile.set(file.id,owners=new Map());
      if(add)owners.set(key,file.name);
      else owners.delete(key);
      if(!owners.size)byFile.delete(file.id);
      const before=alerts.get(file.id);
      if(before)for(const owner of before.owners)affected.add(owner.key);
      if(owners.size<2){
        alerts.delete(file.id);
        return;
      }
      const next={path:file.path,name:owners.values().next().value,owners:[]};
      for(const id of owners.keys()){
        const {title,runId}=threads.get(id);
        next.owners.push({key:id,title,runId});
        affected.add(id);
      }
      alerts.set(file.id,next);
    }
    if(last)for(const file of last.normalized.values()){
      if(!normalized.has(file.id))change(file,false);
    }
    for(const file of normalized.values()){
      if(!sameOwner||last.normalized.get(file.id)?.name!==file.name)change(file,true);
    }
    if(!affected.size)return;
    // Publish one consistent snapshot before any synchronous React subscriber runs.
    all=[...alerts.values()];
    for(const id of affected){
      const rows=[];
      for(const k of threads.get(id)?.normalized.keys()??[]){
        const alert=alerts.get(k);
        if(alert)rows.push(alert);
      }
      if(rows.length)conflicts.set(id,rows);
      else conflicts.delete(id);
    }
    allListeners.forEach(fn=>fn());
    for(const id of affected)subscriptions.get(id)?.forEach(fn=>fn());
  }
  return {
    update,read:key=>conflicts.get(key),
    all:()=>all,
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
    const history=old?.signature===row.signature&&old?.start===row.start?old:null;
    const waits=history?.waits?.slice()??[];
    const waiting=row.status==='waiting';
    if(!waiting&&number(history?.since)){
      const end=number(row.end)?Math.min(row.end,now):now;
      if(end>history.since)waits.push([history.since,end]);
    }
    next.set(row.key,{...row,target:old?.target??row.target,waits:waits.slice(-32),since:waiting?history?.since??now:null});
  }
  return unchanged?previous:next;
}

export function gantt(rows,now) {
  const points=[],edges=[];
  const bars=rows.map(row=>{
    const end=row.active?now:row.end;
    const started=number(row.start);
    const queued=number(row.queued)&&row.queued<(started?row.start:end)?row.queued:null;
    if(number(queued))points.push(queued,started?row.start:end);
    const valid=started&&number(end)&&end>=row.start;
    const waits=[...(row.waits??[])];
    if(number(row.since))waits.push([row.since,end]);
    const spans=[];
    if(number(queued))spans.push({kind:'queued',start:queued,end:started?row.start:end});
    if(valid){
      points.push(row.start,end);
      let cursor=row.start;
      const execute=until=>{
        if(until<=cursor)return;
        spans.push({kind:'exec',start:cursor,end:until});
        edges.push([cursor,1],[until,-1]);
      };
      for(const [a,b] of waits){
        const start=Math.max(cursor,a),stop=Math.min(end,b);
        if(start>=stop)continue;
        execute(start);
        spans.push({kind:'wait',start,end:stop});
        cursor=stop;
      }
      execute(end);
    }
    return {...row,spans,elapsed:valid?end-row.start:null,
      waiting:spans.reduce((n,s)=>s.kind==='exec'?n:n+s.end-s.start,0)};
  });
  let peak=0,parallel=0;
  for(const [,delta] of edges.sort((a,b)=>a[0]-b[0]||a[1]-b[1])){
    parallel+=delta;
    peak=Math.max(peak,parallel);
  }
  const first=points.length?Math.min(...points):null;
  const last=points.length?Math.max(...points):null;
  return {bars,first,last,peak,span:first===null?null:last-first};
}
