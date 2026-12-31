// One graph per visible desktop renderer. Root IDs come from the local
// keep-alive store. Shells fill in waits, parentage and project metadata.
const busy=new Set(['preparing','starting','running']);
const keyOf=t=>JSON.stringify([t.environmentId,t.threadId]);
const numeric=Number.isFinite;
const statusOf=s=>s?.activityRunStatus??s?.status;
const waiting=s=>s?.blockedOnThreadWait||statusOf(s)==='waiting'||s?.status==='waiting';
const active=s=>!waiting(s)&&busy.has(statusOf(s));
const isChild=t=>t?.delegatedFrom||t?.lineage?.workflowStep||
  (t?.lineage?.relationshipToParent==='subagent'&&!t.lineage.sideChat);

export function createDashboard(){
  const listeners=new Set();
  let current=null,trend=null;
  return {
    get:()=>current,
    recent:()=>trend,
    subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)},
    publish(value,retained=null){
      trend=retained;
      if(current===value)return;
      current=value;
      for(const fn of listeners)fn();
    }
  };
}
export const dashboard=createDashboard();

function childrenOf(entry){
  const p=entry.projection;
  if(!p)return [];
  if(entry.childSource===p.subagents&&entry.children)return entry.children;
  const children=[];
  for(const parent of p.subagents??[]){
    const steps=parent.workflow?.agents;
    if(steps?.length&&parent.childThreadId)children.push({container:true,id:parent.childThreadId});
    if(!steps?.length&&parent.status==='waiting'){
      const threadId=parent.remoteChild?.threadId??parent.childThreadId;
      const environmentId=parent.remoteChild?.environmentId??entry.target.environmentId;
      if(threadId)children.push({waiting:true,key:keyOf({environmentId,threadId})});
      continue;
    }
    if(!busy.has(parent.status)&&!(steps?.length&&parent.status==='waiting'))continue;
    for(const a of steps?.length?steps:[parent]){
      const status=a.state??a.status;
      if(!busy.has(status))continue;
      const id=a.remoteChild?.threadId??a.childThreadId;
      const env=a.remoteChild?.environmentId??entry.target.environmentId;
      const target=id?{environmentId:env,threadId:id}:null;
      const key=target?keyOf(target):JSON.stringify([entry.key,parent.id,a.index??null]);
      if(key===entry.key)continue;
      children.push({key,target,env,status,link:parent.id,attempt:a.attempt,started:a.startedAt,
        title:a.label||a.title||a.remoteChild?.title||'子 Agent',
        model:a.executedModel||a.model||a.modelSelection?.model||parent.model,
        effort:a.effort});
    }
  }
  entry.childSource=p.subagents;
  return entry.children=children;
}

const rankOrder=(a,b)=>a.rank-b.rank||(a.key<b.key?-1:a.key>b.key?1:0);
const time=value=>value==null?NaN:typeof value==='number'?value:value.epochMilliseconds??Date.parse(value);
const sameLink=(a,b)=>a.parent===b.parent&&a.edge.link===b.edge.link&&
  a.edge.attempt===b.edge.attempt&&Object.is(time(a.edge.started),time(b.edge.started));
function prefer(a,b,nodes){
  if(a.parent!==b.parent)return rankOrder(nodes.get(a.parent),nodes.get(b.parent))<0;
  if(a.edge.attempt!==b.edge.attempt)return (a.edge.attempt??0)>(b.edge.attempt??0);
  const started=time(a.edge.started),previous=time(b.edge.started);
  if(numeric(started)&&numeric(previous)&&started!==previous)return started>previous;
  return a.edge.link<b.edge.link;
}
function removeCycles(nodes){
  const visited=new Set();
  for(const start of nodes.values()){
    let node=start;
    const path=new Set();
    while(node&&!visited.has(node.key)&&!path.has(node.key)){
      path.add(node.key);
      node=nodes.get(node.parent);
    }
    if(node&&path.has(node.key)){
      // Keep authoritative parentage first. If all links in a cycle have
      // equal evidence, make the highest-priority root the top of the branch.
      let root=node;
      for(let other=nodes.get(node.parent);other!==node;other=nodes.get(other.parent)){
        if(root.explicit&&!other.explicit||!!root.explicit===!!other.explicit&&rankOrder(other,root)<0)root=other;
      }
      root.parent=undefined;
      root.parentTitle=undefined;
      root.edge=undefined;
      root.child=false;
    }
    for(const key of path)visited.add(key);
  }
}

// Build a reachability set, never reference-count edges. That also releases
// a whole disconnected branch when the last root leaves, even with cycles.
export function createFleet(workspace,store,wake){
  const environments=new Map();
  let roots=new Map(),nodes=new Map(),dirty=false,last=null,history=null;
  function invalidate(){
    if(dirty)return;
    dirty=true;
    wake();
  }
  function running(groups){
    roots=groups;
    for(const [id,env] of environments)if(!groups.has(id)){
      env.stop?.();
      environments.delete(id);
    }
    for(const [id] of groups){
      if(environments.has(id))continue;
      const env={shells:new Map(),projects:new Map()};
      environments.set(id,env);
      env.stop=workspace.watchThreads?.(id,threads=>{
        env.pending=threads;
        invalidate();
      });
    }
    invalidate();
  }
  function reconcile(observe,entries){
    const next=new Map(),containers=new Set(),waitingParents=new Map();
    for(const [environmentId,env] of environments){
      if(env.pending){
        env.shells=new Map();
        for(const t of env.pending){
          if(!t.deletedAt&&!t.archivedAt&&(active(t)||t.runningSubagentCount>0||t.status==='queued'||waiting(t)))
            env.shells.set(t.id,t);
        }
        env.pending=null;
      }
      const root=(id,rank)=>{
        const target={environmentId,threadId:id},key=keyOf(target);
        const shell=env.shells.get(id);
        if(next.has(key)||shell&&!active(shell)&&!shell.runningSubagentCount)return;
        next.set(key,{key,target,shell,rank:rank+(entries.get(key)?.listeners.size?0:1)});
      };
      for(const id of roots.get(environmentId))root(id,0);
      for(const [id,t] of env.shells)if(active(t)||t.runningSubagentCount>0)root(id,2);
    }
    // A visible run can arrive before the shell list catches up. Never infer
    // locality from a tab alone, especially for a linked environment.
    for(const e of entries.values()){
      if(!e.listeners.size||!e.projection||next.has(e.key)||!environments.has(e.target.environmentId))continue;
      const p=e.projection;
      if(busy.has(p.runs.at(-1)?.status)||!p.runs.length&&busy.has(p.providerTurns.at(-1)?.status)||
        childrenOf(e).some(a=>a.env))next.set(e.key,{key:e.key,target:e.target,rank:4});
    }
    const queue=[...next.values()],visited=new Set();
    for(let i=0;i<queue.length;i++){
      const node=queue[i];
      if(!node.target||visited.has(node.key))continue;
      const {environmentId,threadId}=node.target;
      const env=environments.get(environmentId);
      node.shell??=env.shells.get(threadId);
      if(waiting(node.shell)&&!node.shell.runningSubagentCount&&!entries.get(node.key)?.listeners.size){
        node.skip=true;
        continue;
      }
      const previous=nodes.get(node.key);
      if(previous?.done&&previous.shell?.latestRunId===node.shell?.latestRunId&&!active(node.shell)&&
        node.incoming?.every(candidate=>previous.incoming?.some(old=>sameLink(candidate,old)))){
        node.done=true;
        node.thread=previous.thread;
        continue;
      }
      visited.add(node.key);
      const e=node.entry=observe(node.target);
      node.thread=e.projection?.thread;
      for(const edge of childrenOf(e)){
        if(edge.waiting){
          let parents=waitingParents.get(edge.key);
          if(!parents)waitingParents.set(edge.key,parents=new Set());
          parents.add(node.key);
          continue;
        }
        if(edge.container){
          containers.add(keyOf({environmentId,threadId:edge.id}));
          continue;
        }
        if(!environments.has(edge.env))continue;
        let child=next.get(edge.key);
        if(!child){
          child={key:edge.key,target:edge.target,rank:5};
          next.set(edge.key,child);
          queue.push(child);
        }
        const candidate={parent:node.key,edge};
        (child.incoming??=[]).push(candidate);
        if(child.done&&!nodes.get(child.key)?.incoming?.some(old=>sameLink(candidate,old))){
          child.done=false;
          queue.push(child);
        }
      }
    }
    for(const node of next.values()){
      node.container=containers.has(node.key);
      const t=node.thread;
      const origin=t?.delegatedFrom??node.shell?.delegatedFrom;
      const lineage=t?.lineage??node.shell?.lineage;
      const viaLineage=lineage?.workflowStep||lineage?.relationshipToParent==='subagent'&&!lineage.sideChat;
      const threadId=origin?.threadId??(viaLineage?lineage.parentThreadId:null);
      const environmentId=origin?.environmentId??node.target?.environmentId;
      const explicit=threadId?keyOf({environmentId,threadId}):null;
      node.explicit=explicit&&explicit!==node.key?explicit:null;
      let chosen;
      for(const candidate of node.incoming??[]){
        if(node.explicit&&candidate.parent!==node.explicit)continue;
        if(!chosen||prefer(candidate,chosen,next))chosen=candidate;
      }
      node.edge=chosen?.edge;
      node.parent=node.explicit??chosen?.parent;
      node.child=!!node.parent||!!isChild(t)||!!isChild(node.shell);
      const waits=waitingParents.get(node.key);
      if(waits&&(!node.parent||waits.has(node.parent)))node.skip=true;
      const env=node.target&&environments.get(node.target.environmentId);
      const id=t?.projectId??node.shell?.projectId;
      if(env&&id){
        if(!env.projects.has(id)){
          if(env.projects.size>=64)env.projects.delete(env.projects.keys().next().value);
          env.projects.set(id,workspace.projectName?.(node.target.environmentId,id));
        }
        node.project=env.projects.get(id);
      }
      if(node.explicit)node.parentTitle=environments.get(environmentId)?.shells.get(threadId)?.title;
    }
    removeCycles(next);
    nodes=next;
    dirty=false;
  }
  function reset(keepTrend=false){
    for(const env of environments.values())env.stop?.();
    environments.clear();
    roots=new Map();
    nodes.clear();
    dirty=false;
    // A delayed route transition may span more than one React commit.
    // Keep only bounded numeric points, never subscriptions or thread data.
    history=keepTrend?(last?{points:last.points,second:last.second}:history):null;
    last=null;
    store.publish(null,history);
  }
  const titleOf=n=>n?.entry?.projection?.thread?.title||n?.shell?.title||n?.edge?.title;
  function publish(now){
    const rows=[];
    for(const n of nodes.values()){
      if(n.container||n.done||n.skip)continue;
      const e=n.entry,m=e?.snapshot?.info,t=e?.projection?.thread??n.shell;
      if(waiting(n.shell)||m?.state==='waiting'||m?.state==='pending'||m?.state==='running'&&m.blocked)continue;
      if(!m&&!n.edge&&n.shell&&!active(n.shell))continue;
      if(m&&!m.active){
        // A settled child can precede its parent's completion notification.
        // Drop the extra observer now, but remember this edge until a retry.
        if(n.edge&&!active(n.shell)&&!childrenOf(e).some(a=>a.env)&&
           !roots.get(n.target.environmentId)?.has(n.target.threadId)){
          n.entry=null;
          n.done=true;
        }
        continue;
      }
      const parent=nodes.get(n.parent);
      const label=m?.label??'未取到';
      const held=m?.held??null;
      const estimate=!numeric(m?.rate)&&numeric(m?.thinkingRate);
      const output=!estimate&&!!m?.stream&&numeric(e.outputAt)&&now-e.outputAt<1000;
      const pending=!m||(!numeric(m.effectiveRate)&&(m.thinking||output||label==='运行中'||label==='输出中'));
      const phase=output?'输出中':label==='输出中'?'暂停':label;
      const model=m?.executedModel||n.edge?.model||m?.requestedModel||t?.modelSelection?.model||'未知模型';
      const row={key:n.key,child:n.child,title:titleOf(n)||'未命名会话',
        parent:n.parent&&(titleOf(parent)||n.parentTitle||t?.delegatedFrom?.title),
        project:n.project||parent?.project,model,effort:m?.effort||n.edge?.effort,phase,
        output,pending,estimate,held,rate:m?.effectiveRate??null,reported:m?.reported};
      const old=last?.rows[rows.length];
      rows.push(old&&sameRow(old,row)?old:row);
    }
    const second=Math.floor(now/1000);
    const unchanged=last&&last.rows.length===rows.length&&rows.every((r,i)=>last.rows[i]===r);
    if(unchanged&&(last.second===second||!rows.length))return;
    last=unchanged?{...last,second,points:trendPoints(last.rows,second,last,last)}:aggregate(rows,second,last??history);
    history=null;
    store.publish(last);
  }
  return {running,reset,invalidate,reconcile,publish,get dirty(){return dirty},
    holds:key=>!!nodes.get(key)?.entry,
    blocked(key){const n=nodes.get(key);return !!(n?.skip||waiting(n?.shell))}};
}

function sameRow(a,b){
  return a.key===b.key&&a.title===b.title&&a.child===b.child&&a.parent===b.parent&&a.project===b.project&&
    a.model===b.model&&a.effort===b.effort&&a.phase===b.phase&&a.rate===b.rate&&a.reported===b.reported&&
    a.pending===b.pending&&a.output===b.output&&a.estimate===b.estimate&&a.held===b.held;
}

function trendPoints(rows,second,previous,{rate,partial,estimates,held}){
  // No interpolated samples across a sleep or a hidden window.
  const prev=previous?.points.at(-1);
  let points=previous?.points;
  if(!prev||prev.second!==second||prev.rate!==rate||prev.partial!==partial||prev.estimates!==estimates||prev.held!==held){
    points=previous&&second>=previous.second?
      previous.points.filter(p=>p.second>second-60&&p.second<second):[];
    // The graph has two opportunities per second. A missing second
    // sample must not erase a good first one. A confirmed zero still wins.
    if(rows.length||points.length){
      const keep=prev?.second===second&&numeric(prev.rate)&&prev.rate>0&&
        (rate===null||held&&rate===prev.rate&&!prev.held&&!prev.partial);
      points.push(keep?prev:{second,rate,partial,estimates,held});
    }
  }
  return points;
}

export function aggregate(rows,second,previous){
  let total=0,agents=0,output=0,measured=0,pending=0,estimates=0,thinkingTotal=0,held=0;
  const groups=new Map();
  for(const row of rows){
    let group=groups.get(row.model);
    if(!group)groups.set(row.model,group={model:row.model,total:0,rows:[],partial:false,estimates:0,held:0});
    group.rows.push(row);
    if(row.child)agents++;
    if(row.output)output++;
    if(row.pending)pending++;
    if(numeric(row.rate)){
      group.total+=row.rate;
      total+=row.rate;
      if(row.held){
        group.held++;
        held++;
      }else if(row.estimate){
        group.estimates++;
        estimates++;
        thinkingTotal+=row.rate;
      }else measured++;
    }else if(row.pending||row.output)group.partial=true;
  }
  const partial=measured<output||pending>0;
  const rate=partial&&!measured&&!estimates&&!held?null:total;
  const points=trendPoints(rows,second,previous,{rate,partial,estimates,held});
  return {rows,groups:[...groups.values()],second,points,agents,threads:rows.length-agents,
    output,measured,pending,partial,rate,estimates,thinkingTotal,held};
}
