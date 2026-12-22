import assert from 'node:assert/strict';

// The only references to the desktop build and its minified renderer bindings.
export const version = '0.1.18-nightly.20261220.6546';
export const directory = '6546';
export const chat = 'assets/ChatView-Ba4cJO5V.js';
export const sidebar = 'assets/main-BWLNtmVY.js';
export const timeline = 'assets/ReadOnlyThreadTimeline-B0jK_axb.js';
export const store = 'assets/PierreEntryIcon-BTK82Icm.js';
export const react = 'assets/ownerWindow-Cf1w7R0v.js';
// Read the same local shell list the desktop keep-alive already mounts.
// Keep release-specific store names out of the generic dashboard.
export function localBindings(base){
  return `import {SO as registry} from "${base+react}";
import {kb as shells,sb as projects} from "${base+store}";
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
  [sidebar]: 'ee31b4e996d3bbab3bd12d5647f8f31a531a4c41a64fea7cc457719c6672cdb5',
  [timeline]: '519facd7ec179f194a4e0c7dfc386f2ece8391ad963f546e29921544630c6af3',
  [chat]: 'f504815682eca65c8b8ef32417377fc9e95ee8fbee7fcc7b541c0989c30869f1',
  [store]: '9e2f423b712efec37144d35f5dba04c55cf75bd448a003a184f7851522a3ba0b',
  [react]: '2ef75ee16b5d86972b7e5ed6f9efa56ac4212bd8c86b2a3e0c3307ca0ea3b83c'
};

function once(src, before, after) {
  assert.equal(src.split(before).length,2,before);
  return src.replace(before,()=>after);
}

export function adaptChat(src,slot) {
  assert.ok(src.includes('Ob as __,') && src.includes('SO as pr,'));
  // Native keep-alive holds a Map<environmentId, Set<threadId>> of local runs.
  // Share the host's mounted projections, never open a project via a shell or CLI.
  src=once(src,'Ob as __,','Nb as T3Running,sb as T3Projects,Ob as __,');
  // Dedicated aliases avoid local shadowing (e.g. local `oe` in Nw and `w` in Mw).
  src=once(src,'Dk as oe,','Dk as oe,Dk as T3ThreadRef,');
  src=once(src,'BM as w,','BM as w,BM as T3ThreadKey,');
  const blocks='(0,$.jsx)(kL,{order:r,blocks:d,density:t})';
  src=once(src,blocks,blocks+',t==="full"&&e.isServerThread&&e.threadId&&!e.draftId?'+
    '(0,$.jsx)(T3PluginSlot,{surface:"work",target:T3ThreadRef(e.environmentId,e.threadId)},e.environmentId+":"+e.threadId):null');
  // Keep the original memoized composer. The metrics subscribe independently.
  const context='(0,$.jsx)(uI,{usage:e.usage.contextWindow})';
  src=once(src,context,'(0,$.jsxs)($.Fragment,{children:['+context+
    ',e.isServerThread&&e.threadId?(0,$.jsx)(T3PluginSlot,{surface:"context",target:T3ThreadRef(e.environmentId,e.threadId),usage:e.usage.contextWindow},e.environmentId+":"+e.threadId):null]})');
  src=once(src,'zv=(0,$.jsx)(t7,{threadRef:xa})',
    'zv=(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(t7,{threadRef:xa}),o==="server"&&xa?(0,$.jsx)(T3PluginSlot,{target:xa},T3ThreadKey(xa)):null]})');
  src=once(src,'children:[q,f!==null&&_&&C?',
    'children:[q,d?(0,$.jsx)(T3PluginSlot,{target:T3ThreadRef(n.threadRef.environmentId,d),card:true,active:m},d):null,f!==null&&_&&C?');
  src=once(src,'children:(0,$.jsx)(jw,{rowId:x,depth:S,avatar:w,title:h,titleBadge:T,trailing:k,meta:A,updatedAt:j,triggerProps:M,tooltip:I})',
    'children:(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(jw,{rowId:x,depth:S,avatar:w,title:h,titleBadge:T,trailing:k,meta:A,updatedAt:j,triggerProps:M,tooltip:I}),d?(0,$.jsx)(T3PluginSlot,{target:l,card:true,active:a.active},T3ThreadKey(l)):null]})');
  src=once(src,'children:(0,$.jsx)(jw,{depth:h+1,rail:!0,',
    'children:(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(jw,{depth:h+1,rail:!0,');
  src=once(src,'})}),o.map(e=>(0,$.jsx)(Nw,',
    '}),t?(0,$.jsx)(T3PluginSlot,{target:T3ThreadRef(n.threadRef.environmentId,t),card:true,active:e.status==="running"},t):null]})}),o.map(e=>(0,$.jsx)(Nw,');
  // Keep optional plugin imports out of the chat module's static dependency graph.
  src=once(src,'var Z=e(rr(),1),_5=','var Z=e(rr(),1),T3PluginSlot=('+slot+')(Z,'+
    '(target,notify)=>pr.subscribe(__.threadAtom(target),data=>notify(data?.projection),{immediate:true}),undefined,{'+
    'watchRunning:fn=>pr.subscribe(T3Running,fn,{immediate:true}),'+
    'projectRoot:(environmentId,projectId)=>{if(!projectId)return null;const p=pr.get(T3Projects.projectAtom({environmentId,projectId}));return p&&!p.isScratch?p.workspaceRoot:null}}),_5=');
  return src;
}

export function adaptSidebar(src,slot) {
  const marker='function rY(e){let t=(0,$.c)(15)';
  src=once(src,marker,'var T3Status=('+slot+')(Z);'+marker);
  // Use the shell's existing status. Keep native glyphs, elapsed time and hover actions.
  const badge=(state,thread,fallback)=>'(0,Q.jsx)(T3Status,{surface:"status",state:'+state+',thread:'+thread+',fallback:'+fallback+'})';
  src=once(src,
    'return t[10]!==s||t[11]!==c||t[12]!==l||t[13]!==n.label?(u=(0,Q.jsxs)(`span`,{className:s,children:[c,n.label,l]}),t[10]=s,t[11]=c,t[12]=l,t[13]=n.label,t[14]=u):u=t[14],u',
    'return(0,Q.jsxs)(`span`,{className:s,children:[c,'+badge('r','i','n.label')+',l]})');
  src=once(src,'r?null:Te.label]}','r?null:'+badge('Ce','S','Te.label')+']}');
  const time='(0,Q.jsx)(BJ,{timestamp:C(S)})';
  src=once(src,'pr&&Bn!==null?Bn:dr?'+time,'pr&&Bn!==null?Bn:dr?'+badge('Ce','S',time));
  const slim='(0,Q.jsx)(BJ,{timestamp:T===`unsettle`?xl(S):C(S)})';
  src=once(src,slim,badge('Ce','S',slim));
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
  const marker='var z3=(0,$.memo)(function(e){let t=(0,Q.c)(492)';
  src=once(src,marker,'var T3Nav=('+slot+')($),T3Groups=('+groupNavigation.toString()+')($);'+marker);
  const work='[d,f]=(0,$.useState)(u!==void 0),p=(0,$.useRef)(null),[m,h]=(0,$.useState)(0),g;';
  src=once(src,work,work+'T3Groups.useList(o,n,r,p);');
  src=once(src,'groupId:n,hiddenCount:u.length,expanded:r,summary:',
    'groupId:n,t3Entries:u,hiddenCount:u.length,expanded:r,summary:');
  // Reuse the native minimap's existing measurement and virtual list navigation.
  src=once(src,'let i=Ag(n);Ii(e=>e.left===i.left&&e.width===i.width?e:i)',
    'let i={...Ag(n),gutter:Math.floor(n)};Ii(e=>e.left===i.left&&e.width===i.width&&e.gutter===i.gutter?e:i)');
  const jump='e=>{Wr(),M.current?.scrollToIndex({index:e.rowIndex,animated:!window.matchMedia(`(prefers-reduced-motion: reduce)`).matches,viewOffset:24})}';
  src=once(src,'children:[Ts,Is,Ls]','children:[Ts,Is,Ls,_n&&ne===Nt?(0,Z.jsx)(T3Nav,'+
    '{surface:"timeline",target:_n,entries:N,rows:sr,working:m,gutter:Fi.gutter,jump:'+jump+',openTurn:On,openAttempt:Mn,openGroup:An,'+
    'seek:(row,id)=>T3Groups.seek(mn,row,id)},ne):null]');
  return src;
}
