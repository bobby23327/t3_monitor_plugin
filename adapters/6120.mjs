import assert from 'node:assert/strict';

// The only references to the desktop build and its minified renderer bindings.
export const version = '0.1.17-nightly.20261212.6120';
export const directory = '6120';
export const chat = 'assets/ChatView-Djp1alx4.js';
export const sidebar = 'assets/main-Cdkt5aF1.js';
export const timeline = 'assets/ReadOnlyThreadTimeline-BkVwn5bR.js';
export const store = 'assets/collapsible-C3ZUPDRi.js';
export const react = 'assets/diffRendering-DlYsxf8m.js';
// Read the same local shell list the desktop keep-alive already mounts.
// Keep release-specific store names out of the generic dashboard.
export function localBindings(base){
  return `import {aD as registry} from "${base+react}";
import {nS as shells,Wp as projects} from "${base+store}";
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
  [sidebar]: '135b70d52df7f28a774cd309d9d87d7cbae5e2221b0668be9a24bf732b7503e2',
  [timeline]: 'ab1b4ce9847cb700f30ea41515f35bebbbf5398078ffcdb772a07eb6659d42aa',
  [chat]: '80d4c65c74b1ee626cc3e420f95fbab5b209cf092bc5f8ac6c765c5947ceb3b2',
  [store]: 'b41f58117deadf03d660e766b52409991ff7d30df754c6cc7dcfa0035e04343f',
  [react]: 'ac488e969ec298d770546e0a6ad87b1168bb1096587cd38929ab0447e9d1e59a'
};

export function adaptChat(src,slot) {
  assert.ok(src.includes('tS as Rh,') && src.includes('aD as Ti,'));
  function replace(before, after) {
    assert.equal(src.split(before).length,2,before);
    src=src.replace(before,()=>after);
  }
  // Native keep-alive holds a Map<environmentId, Set<threadId>> of local runs.
  // Share the host's mounted projections, never open a project via a shell or CLI.
  replace('tS as Rh,','aS as T3Running,Wp as T3Projects,tS as Rh,');
  const blocks='(0,$.jsx)(jP,{order:r,blocks:l,density:t})';
  replace(blocks,blocks+',t==="full"&&e.isServerThread&&e.threadId&&!e.draftId?'+
    '(0,$.jsx)(T3PluginSlot,{surface:"work",target:rc(e.environmentId,e.threadId)},e.environmentId+":"+e.threadId):null');
  // Keep the original memoized composer. The metrics subscribe independently.
  const context = '(0,$.jsx)(uN,{usage:e.usage.contextWindow})';
  replace(context,'(0,$.jsxs)($.Fragment,{children:['+context+
    ',e.isServerThread&&e.threadId?(0,$.jsx)(T3PluginSlot,{surface:"context",target:rc(e.environmentId,e.threadId),usage:e.usage.contextWindow},e.environmentId+":"+e.threadId):null]})');
  replace('_v=(0,$.jsx)(f8,{threadRef:oa})',
    '_v=(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(f8,{threadRef:oa}),s==="server"&&oa?(0,$.jsx)(T3PluginSlot,{target:oa},Ns(oa)):null]})');
  replace('children:[W,f!==null&&g&&C?', 'children:[W,d?(0,$.jsx)(T3PluginSlot,{target:rc(n.threadRef.environmentId,d),card:true,active:m},d):null,f!==null&&g&&C?');
  replace('children:(0,$.jsx)(B9,{rowId:x,depth:S,avatar:w,title:h,titleBadge:T,trailing:k,meta:A,updatedAt:j,triggerProps:M,tooltip:I})',
    'children:(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(B9,{rowId:x,depth:S,avatar:w,title:h,titleBadge:T,trailing:k,meta:A,updatedAt:j,triggerProps:M,tooltip:I}),d?(0,$.jsx)(T3PluginSlot,{target:l,card:true,active:a.active},Ns(l)):null]})');
  replace('children:(0,$.jsx)(B9,{depth:h+1,rail:!0,','children:(0,$.jsxs)($.Fragment,{children:[(0,$.jsx)(B9,{depth:h+1,rail:!0,');
  replace('})}),o.map(e=>(0,$.jsx)(H9,','}),t?(0,$.jsx)(T3PluginSlot,{target:rc(n.threadRef.environmentId,t),card:true,active:e.status==="running"},t):null]})}),o.map(e=>(0,$.jsx)(H9,');
  // Keep optional plugin imports out of the chat module's static dependency graph.
  replace('var Z=e(Un(),1),t8=', 'var Z=e(Un(),1),T3PluginSlot=('+slot+')(Z,'+
    '(target,notify)=>Ti.subscribe(Rh.threadAtom(target),data=>notify(data?.projection),{immediate:true}),undefined,{'+
    'watchRunning:fn=>Ti.subscribe(T3Running,fn,{immediate:true}),'+
    'projectRoot:(environmentId,projectId)=>{if(!projectId)return null;const p=Ti.get(T3Projects.projectAtom({environmentId,projectId}));return p&&!p.isScratch?p.workspaceRoot:null}}),t8=');
  return src;
}

function once(src, before, after) {
  assert.equal(src.split(before).length,2,before);
  return src.replace(before,()=>after);
}

export function adaptSidebar(src,slot) {
  const marker='GO=(0,Z.memo)(function(e){let t=(0,$.c)(350)';
  src=once(src,marker,'T3Status=('+slot+')(Z),'+marker);
  // Use the shell's existing status. Keep native glyphs, elapsed time and hover actions.
  const badge=fallback=>'(0,Q.jsx)(T3Status,{surface:"status",state:Ce,thread:S,fallback:'+fallback+'})';
  src=once(src,'Ae.label,Ce===`preparing`',badge('Ae.label')+',Ce===`preparing`');
  src=once(src,'r?null:Ae.label]}','r?null:'+badge('Ae.label')+']}');
  const time='(0,Q.jsx)(_O,{timestamp:Dc(S)})';
  src=once(src,'cr&&Bn!==null?Bn:or?'+time,'cr&&Bn!==null?Bn:or?'+badge(time));
  const slim='(0,Q.jsx)(_O,{timestamp:T===`unsettle`?bu(S):Dc(S)})';
  src=once(src,slim,badge(slim));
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
  const marker='var I4=(0,Q.memo)(function(e){let t=(0,Z.c)(465)';
  src=once(src,marker,'var T3Nav=('+slot+')(Q),T3Groups=('+groupNavigation.toString()+')(Q);'+marker);
  const work='[d,f]=(0,Q.useState)(u!==void 0),p=(0,Q.useRef)(null),[m,h]=(0,Q.useState)(0),g;';
  src=once(src,work,work+'T3Groups.useList(o,n,r,p);');
  src=once(src,'groupId:n,hiddenCount:c.length,expanded:r,summary:', 'groupId:n,t3Entries:c,hiddenCount:c.length,expanded:r,summary:');
  // Reuse the native minimap's existing measurement and virtual list navigation.
  src=once(src,'let i=$m(n);li(e=>e.left===i.left&&e.width===i.width?e:i)',
    'let i={...$m(n),gutter:Math.floor(n)};li(e=>e.left===i.left&&e.width===i.width&&e.gutter===i.gutter?e:i)');
  src=once(src,'children:[Bo,Xo,Qo]', 'children:[Bo,Xo,Qo,ln&&G===kt?(0,$.jsx)(T3Nav,'+
    '{surface:"timeline",target:ln,entries:P,rows:Qn,working:m,gutter:ci.gutter,jump:Zo,openTurn:yn,openAttempt:Cn,openGroup:xn,'+
    'seek:(row,id)=>T3Groups.seek(sn,row,id)},G):null]');
  return src;
}
