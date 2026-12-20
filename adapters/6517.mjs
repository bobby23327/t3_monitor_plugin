import assert from 'node:assert/strict';

// The only references to the desktop build and its minified renderer bindings.
export const version = '0.1.18-nightly.20261220.6517';
export const directory = '6517';
export const chat = 'assets/ChatView-BvPRDeeQ.js';
export const sidebar = 'assets/main-tXULJr54.js';
export const timeline = 'assets/ReadOnlyThreadTimeline-utKBrOHB.js';
export const store = 'assets/PierreEntryIcon-ChSi3COz.js';
export const react = 'assets/ownerWindow-DXrSB4gk.js';
// Read the same local shell list the desktop keep-alive already mounts.
// Keep release-specific store names out of the generic dashboard.
export function localBindings(base){
  return `import {gO as registry} from "${base+react}";
import {Eb as shells,ab as projects} from "${base+store}";
function localWorkspace(workspace){
  if(!workspace?.watchRunning||workspace.watchThreads)return workspace;
  return {...workspace,
    watchThreads:(env,notify)=>registry.subscribe(shells.environmentThreadsAtom(env),notify,{immediate:true}),
    projectName:(environmentId,projectId)=>{
      const project=registry.get(projects.projectAtom({environmentId,projectId}));
      return project?.isScratch?'无项目':project?.name??project?.title;
    }};
}`;
}
export const hashes = {
  [sidebar]: '94f94e75a0a4642b9ab48b98703cb1066035fb680ab08563f58ae7908435589d',
  [timeline]: '103bf3d6d4f1519cadf95b11f032a28942d72fe89838b7f7ff1f0e333a5ab903',
  [chat]: '94ef08a6d0cf31030c13b790ae6ace03dd42ba71d2dc216c7cb34c6ed5576b39',
  [store]: 'f0e4afb53cd13e8c819f9ba50c566752f5c411d3315cbc926d51e6c9fde33a7c',
  [react]: '108e36a38a71cf9e13bbe87d186a0ead0061a3ef5fdeeca191e6da90547b3bd5'
};

function once(src, before, after) {
  assert.equal(src.split(before).length,2,before);
  return src.replace(before,()=>after);
}

export function adaptChat(src,slot) {
  assert.ok(src.includes('Tb as Y_,') && src.includes('gO as Po,'));
  // Native keep-alive holds a Map<environmentId, Set<threadId>> of local runs.
  // Share the host's mounted projections, never open a project via a shell or CLI.
  src=once(src,'Tb as Y_,','Ab as T3Running,ab as T3Projects,Tb as Y_,');
  const blocks='(0,$.jsx)(rL,{order:r,blocks:d,density:t})';
  src=once(src,blocks,blocks+',t==="full"&&e.isServerThread&&e.threadId&&!e.draftId?'+
    '(0,$.jsx)(T3PluginSlot,{surface:"work",target:gu(e.environmentId,e.threadId)},e.environmentId+":"+e.threadId):null');
  // Keep the original memoized composer. The metrics subscribe independently.
  const context='(0,$.jsx)(RF,{usage:e.usage.contextWindow})';
  src=once(src,context,'(0,$.jsxs)($.Fragment,{children:['+context+
    ',e.isServerThread&&e.threadId?(0,$.jsx)(T3PluginSlot,{surface:"context",target:gu(e.environmentId,e.threadId),usage:e.usage.contextWindow},e.environmentId+":"+e.threadId):null]})');
  src=once(src,'Kv=(0,$.jsx)(U5,{threadRef:ba})',
    'Kv=(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(U5,{threadRef:ba}),o==="server"&&ba?(0,$.jsx)(T3PluginSlot,{target:ba},R(ba)):null]})');
  src=once(src,'children:[U,d!==null&&h&&S?',
    'children:[U,u?(0,$.jsx)(T3PluginSlot,{target:gu(n.threadRef.environmentId,u),card:true,active:p},u):null,d!==null&&h&&S?');
  src=once(src,'children:(0,$.jsx)(yw,{rowId:x,depth:S,avatar:w,title:h,titleBadge:T,trailing:k,meta:j,updatedAt:M,triggerProps:N,tooltip:L})',
    'children:(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(yw,{rowId:x,depth:S,avatar:w,title:h,titleBadge:T,trailing:k,meta:j,updatedAt:M,triggerProps:N,tooltip:L}),d?(0,$.jsx)(T3PluginSlot,{target:l,card:true,active:a.active},R(l)):null]})');
  src=once(src,'children:(0,$.jsx)(yw,{depth:m+1,rail:!0,',
    'children:(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(yw,{depth:m+1,rail:!0,');
  src=once(src,'})}),o.map(e=>(0,$.jsx)(xw,',
    '}),t?(0,$.jsx)(T3PluginSlot,{target:gu(n.threadRef.environmentId,t),card:true,active:e.status==="running"},t):null]})}),o.map(e=>(0,$.jsx)(xw,');
  // Keep optional plugin imports out of the chat module's static dependency graph.
  src=once(src,'var Z=e(qt(),1),a5=','var Z=e(qt(),1),T3PluginSlot=('+slot+')(Z,'+
    '(target,notify)=>Po.subscribe(Y_.threadAtom(target),data=>notify(data?.projection),{immediate:true}),undefined,{'+
    'watchRunning:fn=>Po.subscribe(T3Running,fn,{immediate:true}),'+
    'projectRoot:(environmentId,projectId)=>{if(!projectId)return null;const p=Po.get(T3Projects.projectAtom({environmentId,projectId}));return p&&!p.isScratch?p.workspaceRoot:null}}),a5=');
  return src;
}

export function adaptSidebar(src,slot) {
  const marker='function vY(e){let t=(0,$.c)(15)';
  src=once(src,marker,'var T3Status=('+slot+')(Z);'+marker);
  // Use the shell's existing status. Keep native glyphs, elapsed time and hover actions.
  const badge=(state,thread,fallback)=>'(0,Q.jsx)(T3Status,{surface:"status",state:'+state+',thread:'+thread+',fallback:'+fallback+'})';
  src=once(src,
    'return t[10]!==s||t[11]!==c||t[12]!==l||t[13]!==n.label?(u=(0,Q.jsxs)(`span`,{className:s,children:[c,n.label,l]}),t[10]=s,t[11]=c,t[12]=l,t[13]=n.label,t[14]=u):u=t[14],u',
    'return(0,Q.jsxs)(`span`,{className:s,children:[c,'+badge('r','i','n.label')+',l]})');
  src=once(src,'r?null:Oe.label]}','r?null:'+badge('Ee','C','Oe.label')+']}');
  const time='(0,Q.jsx)(tY,{timestamp:Di(C)})';
  src=once(src,'fr&&Bn!==null?Bn:ur?'+time,'fr&&Bn!==null?Bn:ur?'+badge('Ee','C',time));
  const slim='(0,Q.jsx)(tY,{timestamp:E===`unsettle`?Uee(C):Di(C)})';
  src=once(src,slim,badge('Ee','C',slim));
  return src;
}

// A work row has its own nested virtual list. Use the same scroll key T3 uses
// when restoring a group, or scroll its already mounted list directly.
export function groupNavigation(React) {
  const mounted=new WeakMap();
  return {
    useList(view,key,entries,ref) {
      React.useLayoutEffect(()=>{
        if(!mounted.has(view))mounted.set(view,new Map());
        const lists=mounted.get(view);
        lists.set(key,{ref,entries});
        return ()=>lists.delete(key);
      },[view,key,entries,ref]);
    },
    seek(view,key,entryId) {
      const list=mounted.get(view)?.get(key);
      if(!list?.ref.current){
        view.scrollPositions.set(key,{entryId,offset:0});
        return;
      }
      const index=list.entries.findIndex(entry=>entry.id===entryId);
      if(index>=0)list.ref.current.scrollToIndex({index,animated:false,viewOffset:0});
    }
  };
}

export function adaptTimeline(src,slot) {
  const marker='var I3=(0,$.memo)(function(e){let t=(0,Q.c)(492)';
  src=once(src,marker,'var T3Nav=('+slot+')($),T3Groups=('+groupNavigation.toString()+')($);'+marker);
  const work='[d,f]=(0,$.useState)(u!==void 0),p=(0,$.useRef)(null),[m,h]=(0,$.useState)(0),g;';
  src=once(src,work,work+'T3Groups.useList(o,n,r,p);');
  src=once(src,'groupId:n,hiddenCount:u.length,expanded:r,summary:',
    'groupId:n,t3Entries:u,hiddenCount:u.length,expanded:r,summary:');
  // Reuse the native minimap's existing measurement and virtual list navigation.
  src=once(src,'let i=Sg(n);Li(e=>e.left===i.left&&e.width===i.width?e:i)',
    'let i={...Sg(n),gutter:Math.floor(n)};Li(e=>e.left===i.left&&e.width===i.width&&e.gutter===i.gutter?e:i)');
  const jump='e=>{Wr(),F.current?.scrollToIndex({index:e.rowIndex,animated:!window.matchMedia(`(prefers-reduced-motion: reduce)`).matches,viewOffset:24})}';
  src=once(src,'children:[ws,Fs,Is]','children:[ws,Fs,Is,_n&&K===Mt?(0,Z.jsx)(T3Nav,'+
    '{surface:"timeline",target:_n,entries:I,rows:or,working:h,gutter:Ii.gutter,jump:'+jump+',openTurn:On,openAttempt:Mn,openGroup:An,'+
    'seek:(row,id)=>T3Groups.seek(hn,row,id)},K):null]');
  return src;
}
