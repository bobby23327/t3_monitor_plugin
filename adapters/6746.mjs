import assert from 'node:assert/strict';

// The only references to the desktop build and its minified renderer bindings.
export const version = '0.1.18-nightly.20261224.6746';
export const directory = '6746';
export const chat = 'assets/ChatView-D0jiTpSv.js';
export const sidebar = 'assets/main-ZTL_lhdH.js';
export const timeline = 'assets/ReadOnlyThreadTimeline-DEF0uKUI.js';
export const store = 'assets/PierreEntryIcon-DcLllUu4.js';
export const react = 'assets/ownerWindow-BGFSSmjz.js';

// Read the desktop keep-alive store, linked T3 Connect environments, projects,
// host resources, and read-only project file RPCs through T3 Code's own runtime.
export function localBindings(base){
  return `import {TA as registry,Ta as catalog,Dt as conn,gM as runQuery,oi as serverQueries,Pj as makeRef,Ij as keyOfRef} from "${base+react}";
import {rS as shells,Fx as projects,Lx as projectFiles} from "${base+store}";
function localWorkspace(workspace){
  if(!workspace?.watchRunning||workspace.watchThreads)return workspace;
  return {...workspace,
    watchThreads:(env,notify)=>registry.subscribe(shells.environmentThreadsAtom(env),notify,{immediate:true}),
    projectName:(environmentId,projectId)=>{
      const project=registry.get(projects.projectAtom({environmentId,projectId}));
      return project?.isScratch?'无项目':project?.name??project?.title;
    }};
}
function createQueueHost(){
  const readPresentations=()=>{
    const map=registry.get(conn.presentationsAtom);
    const cat=registry.get(catalog.catalogValueAtom);
    const out=[];
    const entries=cat?.entries;
    if(entries&&typeof entries.entries==='function'){
      for(const [environmentId,entry] of entries.entries()){
        const pres=map?.get?.(environmentId);
        const target=entry?.target;
        const primary=target?._tag==='PrimaryConnectionTarget';
        const phase=pres?.connection?.phase??(primary?'connected':'disconnected');
        const label=pres?.serverConfig?.environment?.label||entry?.label||target?.label||environmentId.slice(0,8);
        out.push({environmentId,label,primary,phase,connected:phase==='connected',transport:primary?'本机直连':'T3 Connect'});
      }
    }
    return out;
  };
  return {
    watchEnvironments(notify){
      const emit=()=>notify(readPresentations());
      const u1=registry.subscribe(catalog.catalogValueAtom,emit,{immediate:false});
      const u2=registry.subscribe(conn.presentationsAtom,emit,{immediate:true});
      return ()=>{u1();u2()};
    },
    getProjects(environmentId){
      const list=registry.get(projects.environmentProjectsAtom(environmentId));
      return Array.isArray(list)?list.filter(p=>p&&!p.isScratch&&p.workspaceRoot):[];
    },
    watchProjects(environmentId,notify){
      return registry.subscribe(projects.environmentProjectsAtom(environmentId),list=>{
        notify(Array.isArray(list)?list.filter(p=>p&&!p.isScratch&&p.workspaceRoot):[]);
      },{immediate:true});
    },
    watchThreads(environmentId,notify){
      return registry.subscribe(shells.environmentThreadsAtom(environmentId),list=>{
        notify(Array.isArray(list)?list:[]);
      },{immediate:true});
    },
    watchHostResources(environmentId,notify){
      return registry.subscribe(serverQueries.liveHostResources({environmentId,input:{}}),res=>{
        notify(res?._tag==='Success'?res.value:null);
      },{immediate:true});
    },
    async readProjectFile(environmentId,cwd,relativePath,timeoutMs=6000){
      const signal=typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(timeoutMs):undefined;
      const res=await runQuery(registry,projectFiles.readFile({
        environmentId,input:{cwd,relativePath,allowMissing:true}
      }),{label:'Read Moze queue snapshot',reportFailure:false,refresh:true,signal});
      if(res?._tag!=='Success'||res.value?.exists===false||typeof res.value?.contents!=='string')return null;
      return res.value.contents;
    },
    threadItemKey:(environmentId,threadId)=>keyOfRef(makeRef(environmentId,threadId))
  };
}`;
}

export const hashes = {
  [sidebar]: 'c321e5f82e15a67117cea86b6b9791f87b33c6d064fcbbaec1a47368524c4266',
  [timeline]: '5536c0813d9fc65e777ea9f073bc35519b2dec82539a84a34c8e5ee65cf0a295',
  [chat]: 'be144d76975c10c0c608a0f0e71c694127c7616d1cec4584663fa0539b9a6c46',
  [store]: '9ff529f3aa9c3377d7708179d026be15f9c60a2766c163c7a0fe8ccbc5c93a4b',
  [react]: '787a9278d6981362a1abdf7339cb6190bcb3888203cae2617505e704b97d92c5'
};

function once(src, before, after) {
  assert.equal(src.split(before).length, 2, before);
  return src.replace(before, () => after);
}

export function adaptChat(src, slot) {
  assert.ok(src.includes('nS as Ly,') && src.includes('TA as Lr,'));
  // Native keep-alive holds a Map<environmentId, Set<threadId>> of local runs.
  src = once(src, 'nS as Ly,', 'sS as T3Running,Fx as T3Projects,nS as Ly,');
  const blocks = '(0,$.jsx)(DA,{order:r,blocks:d})';
  src = once(src, blocks, blocks + ',t==="full"&&e.isServerThread&&e.threadId&&!e.draftId?' +
    '(0,$.jsx)(T3PluginSlot,{surface:"work",target:Gn(e.environmentId,e.threadId)},e.environmentId+":"+e.threadId):null');
  // Keep the original memoized composer. The metrics subscribe independently.
  const context = '(0,$.jsx)(ok,{usage:e.usage.contextWindow})';
  src = once(src, context, '(0,$.jsxs)($.Fragment,{children:[' + context +
    ',e.isServerThread&&e.threadId?(0,$.jsx)(T3PluginSlot,{surface:"context",target:Gn(e.environmentId,e.threadId),usage:e.usage.contextWindow},e.environmentId+":"+e.threadId):null]})');
  src = once(src, 'qv=(0,$.jsx)(Y7,{threadRef:sa,onOpenThread:Ph})',
    'qv=(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(Y7,{threadRef:sa,onOpenThread:Ph}),s==="server"&&sa?(0,$.jsx)(T3PluginSlot,{target:sa},_t(sa)):null]})');
  src = once(src, 'children:[ve,d!==null&&g&&C?',
    'children:[ve,u?(0,$.jsx)(T3PluginSlot,{target:Gn(n.threadRef.environmentId,u),card:true,active:p},u):null,d!==null&&g&&C?');
  src = once(src, 'children:(0,$.jsx)(GT,{rowId:x,depth:S,avatar:w,title:h,titleBadge:T,trailing:k,meta:A,updatedAt:j,triggerProps:M,tooltip:I})',
    'children:(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(GT,{rowId:x,depth:S,avatar:w,title:h,titleBadge:T,trailing:k,meta:A,updatedAt:j,triggerProps:M,tooltip:I}),d?(0,$.jsx)(T3PluginSlot,{target:l,card:true,active:a.active},_t(l)):null]})');
  src = once(src, 'children:(0,$.jsx)(GT,{depth:m+1,rail:!0,',
    'children:(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(GT,{depth:m+1,rail:!0,');
  src = once(src, '})}),o.map(e=>(0,$.jsx)(qT,',
    '}),t?(0,$.jsx)(T3PluginSlot,{target:Gn(n.threadRef.environmentId,t),card:true,active:e.status==="running"},t):null]})}),o.map(e=>(0,$.jsx)(qT,');
  // Keep optional plugin imports out of the chat module's static dependency graph.
  src = once(src, 'var Z=e(zt(),1),r7=', 'var Z=e(zt(),1),T3PluginSlot=(' + slot + ')(Z,' +
    '(target,notify)=>Lr.subscribe(Ly.threadAtom(target),data=>notify(data?.projection),{immediate:true}),undefined,{' +
    'watchRunning:fn=>Lr.subscribe(T3Running,fn,{immediate:true}),' +
    'projectRoot:(environmentId,projectId)=>{if(!projectId)return null;const p=Lr.get(T3Projects.projectAtom({environmentId,projectId}));return p&&!p.isScratch?p.workspaceRoot:null}}),r7=');
  return src;
}

export function adaptSidebar(src, slot) {
  const marker = 'function kJ(e){let t=(0,$.c)(15)';
  src = once(src, marker, 'var T3Status=(' + slot + ')(Z);' + marker);
  // Use the shell's existing status. Keep native glyphs, elapsed time and hover actions.
  const badge = (state, thread, fallback) => '(0,Q.jsx)(T3Status,{surface:"status",state:' + state + ',thread:' + thread + ',fallback:' + fallback + '})';
  src = once(src,
    'return t[10]!==s||t[11]!==c||t[12]!==l||t[13]!==n.label?(u=(0,Q.jsxs)(`span`,{className:s,children:[c,n.label,l]}),t[10]=s,t[11]=c,t[12]=l,t[13]=n.label,t[14]=u):u=t[14],u',
    'return(0,Q.jsxs)(`span`,{className:s,children:[c,' + badge('r', 'i', 'n.label') + ',l]})');
  src = once(src, 'r?null:Te.label]}', 'r?null:' + badge('Ce', 'S', 'Te.label') + ']}');
  const time = '(0,Q.jsx)(fJ,{timestamp:Tf(S)})';
  src = once(src, 'gr&&Wn!==null?Wn:mr?' + time, 'gr&&Wn!==null?Wn:mr?' + badge('Ce', 'S', time));
  const slim = '(0,Q.jsx)(fJ,{timestamp:w===`unsettle`?ru(S):Tf(S)})';
  src = once(src, slim, badge('Ce', 'S', slim));

  // Mount the cross-machine read-only 2-row Global Queue Ribbon spanning the full top of the window.
  src = once(src, 'function Tpe(e){let t=(0,$.c)(35),', 'function Tpe(e){let T3Router=ur(),t=(0,$.c)(35),');
  src = once(src, 'Wae,{className:`h-dvh! min-h-0!`,', 'Wae,{className:`min-h-0!`,');
  src = once(src, 'storageKey:`chat_thread_sidebar_open`,style:j,', 'storageKey:`chat_thread_sidebar_open`,style:{...j,flex:`1 1 0%`,minHeight:0,height:`auto`,position:`relative`},');
  src = once(src,
    'B=(0,Q.jsx)(EP,{value:f,children:z})',
    'B=(0,Q.jsx)(EP,{value:f,children:(0,Q.jsxs)(`div`,{"data-t3-queue-shell":``,' +
    'style:{display:`flex`,flexDirection:`column`,height:`100dvh`,width:`100%`,minHeight:0,overflow:`hidden`,...D},children:[' +
    '(0,Q.jsx)(T3Status,{surface:"queue",navigate:(e,t)=>T3Router.navigate({to:`/$environmentId/$threadId`,params:wi(Fr(e,t))}),threadItemKey:(e,t)=>Lt(Fr(e,t))}),z]})})');
  return src;
}

// A work row has its own nested virtual list. Use the same scroll key T3 uses
// when restoring a group, or scroll its already mounted list directly.
export function groupNavigation(React) {
  const mounted = new WeakMap();
  return {
    useList(view, key, entries, ref) {
      React.useLayoutEffect(() => {
        if (!mounted.has(view)) mounted.set(view, new Map());
        const lists = mounted.get(view);
        lists.set(key, { ref, entries });
        return () => lists.delete(key);
      }, [view, key, entries, ref]);
    },
    seek(view, key, entryId) {
      const list = mounted.get(view)?.get(key);
      if (!list?.ref.current) {
        view.scrollPositions.set(key, { entryId, offset: 0 });
        return;
      }
      const index = list.entries.findIndex(entry => entry.id === entryId);
      if (index >= 0) list.ref.current.scrollToIndex({ index, animated: false, viewOffset: 0 });
    }
  };
}

export function adaptTimeline(src, slot) {
  const marker = 'var F8=(0,$.memo)(function(e){let t=(0,Q.c)(499)';
  src = once(src, marker, 'var T3Nav=(' + slot + ')($),T3Groups=(' + groupNavigation.toString() + ')($);' + marker);
  const work = '[d,f]=(0,$.useState)(u!==void 0),p=(0,$.useRef)(null),[m,h]=(0,$.useState)(0),g;';
  src = once(src, work, work + 'T3Groups.useList(o,n,r,p);');
  src = once(src, 'groupId:n,hiddenCount:u.length,expanded:r,summary:',
    'groupId:n,t3Entries:u,hiddenCount:u.length,expanded:r,summary:');
  // Reuse the native minimap's existing measurement and virtual list navigation.
  src = once(src, 'let i=D1(n);Ri(e=>e.left===i.left&&e.width===i.width?e:i)',
    'let i={...D1(n),gutter:Math.floor(n)};Ri(e=>e.left===i.left&&e.width===i.width&&e.gutter===i.gutter?e:i)');
  const jump = 'e=>{Kr(),M.current?.scrollToIndex({index:e.rowIndex,animated:!window.matchMedia(`(prefers-reduced-motion: reduce)`).matches,viewOffset:24})}';
  src = once(src, 'children:[ws,Ps,Fs]', 'children:[ws,Ps,Fs,vn&&W===Pt?(0,Z.jsx)(T3Nav,' +
    '{surface:"timeline",target:vn,entries:P,rows:sr,working:p,gutter:Li.gutter,jump:' + jump + ',openTurn:kn,openAttempt:Nn,openGroup:jn,' +
    'seek:(row,id)=>T3Groups.seek(gn,row,id)},W):null]');
  return src;
}
