import {groupNavigation, mountQueueShell, mountStatusLabel, once, queueBindings, statusBadge} from './6746.mjs';

// macOS arm64 release, matched against the installed T3 Code (Beta) app.asar.
export const version = '0.1.18';
export const directory = '0118';
export const chat = 'assets/ChatView-C7QGXF8Z.js';
export const sidebar = 'assets/main-Bg2NIYRp.js';
export const timeline = 'assets/ReadOnlyThreadTimeline-MHu2wcTA.js';
export const store = 'assets/PierreEntryIcon-DWjsIoyw.js';
export const react = 'assets/ownerWindow-yERPV0Qm.js';

export const hashes = {
  [chat]: '18134442ae2fe7a85bb198f8ea551ef8c585855c4947f87388fe001a596a278a',
  [sidebar]: 'f9b58045e8065aa07fcba2c268cc4eb01753d83966ea3e7f2826f37d2ebe2993',
  [timeline]: 'b051ff6d66c49688db5c585b04fa919e60e89da2860341d22c173b2bc5ccf8b0',
  [store]: '7280dd558f3f53bfb7db113e6c8d9a465fa72607ea9eb56f34453215206a4032',
  [react]: '2dc565745bb7a56081108171026219d25a3dc8f2b698c6c0de3675c5f287744a',
  'index.html': 'c047243ae467487f317f0ece29a68db653b15a971bddfbff4054fcdeacb694e1',
  'assets/index-DUCFexyl.js': 'c4347e72bfb98d923486126ad696a90f92faf6cde95e14d4ba8d1d98efe67753'
};

export function localBindings(base) {
  return queueBindings(base + react, base + store,
    'pj as registry,Da as catalog,Ot as conn,sN as runQuery,si as serverQueries,SM as makeRef,tA as keyOfRef',
    'Px as shells,fx as projects,mx as projectFiles');
}

// Chat and the read-only timeline both use the same projection and keep-alive atoms.
const fullImports = 'import {pj as T3Registry,SM as T3Ref,tA as T3Key} from "./' + react.slice('assets/'.length) + '";' +
  'import {Nx as T3Threads,Rx as T3Running,fx as T3Projects} from "./' + store.slice('assets/'.length) + '";';

function fullSlot(slot, react, jsx) {
  return 'T3PluginSlot=(' + slot + ')(' + react + ',' +
    '(target,notify)=>T3Registry.subscribe(T3Threads.threadAtom(target),data=>notify(data?.projection),{immediate:true}),undefined,{' +
    'watchRunning:fn=>T3Registry.subscribe(T3Running,fn,{immediate:true}),' +
    'projectRoot:(environmentId,projectId)=>{if(!projectId)return null;const p=T3Registry.get(T3Projects.projectAtom({environmentId,projectId}));return p&&!p.isScratch?p.workspaceRoot:null}}),' +
    'T3AgentUsage=(e,t,active)=>{if(!e||!t)return null;const target=T3Ref(e,t);return(0,' + jsx +
    '.jsx)(T3PluginSlot,{target,card:true,active},T3Key(target))}';
}

export function adaptChat(src, slot) {
  const reactStart = 'var Z=e(gt(),1),$5=(0,Z.createContext)(null)';
  src = once(src, reactStart, 'var Z=e(gt(),1),' + fullSlot(slot, 'Z', '$') + ',$5=(0,Z.createContext)(null)');
  const context = '(0,$.jsx)(hF,{usage:t.usage.contextWindow})';
  src = once(src, context, '(0,$.jsxs)($.Fragment,{children:[' + context +
    ',t.isServerThread&&t.threadId?(0,$.jsx)(T3PluginSlot,{surface:"context",target:T3Ref(t.environmentId,t.threadId),usage:t.usage.contextWindow},t.environmentId+":"+t.threadId):null]})');
  const blocks = '(0,$.jsx)(vL,{order:f,blocks:v})';
  src = once(src, blocks, blocks + ',h===`full`&&t.isServerThread&&t.threadId&&!t.draftId?' +
    '(0,$.jsx)(T3PluginSlot,{surface:"work",target:T3Ref(t.environmentId,t.threadId)},t.environmentId+":"+t.threadId):null');

  const composer = 'function $$(e){let n=(0,Q.c)';
  src = once(src, composer + '(918)', composer + '(919)');
  const approvalBar = '(0,$.jsx)(n9,{threadRef:Ji,onOpenThread:mh})';
  src = once(src, 'n[598]!==Ji||n[599]!==mh?(fv=' + approvalBar + ',n[598]=Ji,n[599]=mh,n[600]=fv)',
    'n[598]!==Ji||n[599]!==mh||n[918]!==s?(fv=(0,$.jsxs)($.Fragment,{children:[' + approvalBar +
    ',s===`server`&&Ji?(0,$.jsx)(T3PluginSlot,{target:Ji},T3Key(Ji)):null]}),n[598]=Ji,n[599]=mh,n[600]=fv,n[918]=s)');

  // W4 renders the timeline's shared subagent card. dC handles its background fallback.
  src = once(src, 't[25]=v):v=t[25],v}function fC(',
    't[25]=v):v=t[25],(0,$.jsxs)($.Fragment,{children:[v,T3AgentUsage(n,r,u===`running`)]})}function fC(');
  src = once(src, 'function bk(e){let t=(0,Q.c)(64),', 'function bk(e){let t=(0,Q.c)(67),');
  const remote = '(0,$.jsx)(yk,{rowId:x,depth:S,avatar:w,title:h,titleBadge:T,trailing:k,meta:A,updatedAt:j,triggerProps:M,tooltip:I})';
  src = once(src, 't[62]!==h?(L=(0,$.jsx)(`div`,{role:`listitem`,children:' + remote + '}),',
    't[62]!==h||t[64]!==l||t[65]!==a.active||t[66]!==g?.mode?(L=(0,$.jsxs)(`div`,{role:`listitem`,children:[' + remote +
    ',g?.mode===`linked`?T3AgentUsage(l.environmentId,l.threadId,a.active):null]}),');
  src = once(src, 't[63]=L):L=t[63],L}function xk(',
    't[63]=L,t[64]=l,t[65]=a.active,t[66]=g?.mode):L=t[63],L}function xk(');
  src = once(src, 'children:[ve,d!==null&&g&&C?',
    'children:[ve,T3AgentUsage(n.threadRef.environmentId,u,p),d!==null&&g&&C?');
  src = once(src, '(0,$.jsx)(`div`,{role:`listitem`,children:(0,$.jsx)(yk,{depth:t+1,rail:!0,',
    '(0,$.jsxs)(`div`,{role:`listitem`,children:[(0,$.jsx)(yk,{depth:t+1,rail:!0,');
  src = once(src, '})}),p.map(e=>(0,$.jsx)(xk,{row:e,depthOverride:t+1+e.depth}',
    '}),T3AgentUsage(e.threadRef.environmentId,u,l.status===`running`)]}),p.map(e=>(0,$.jsx)(xk,{row:e,depthOverride:t+1+e.depth}');

  // Root workflow cards render one native nk row per member. Carry the parent environment to those rows.
  src = once(src, '(0,$.jsx)(rk,{group:h,providerInstanceId:', '(0,$.jsx)(rk,{group:h,environmentId:e.environmentId,providerInstanceId:');
  src = once(src, 'function rk(e){let t=(0,Q.c)(43),{group:n,', 'function rk(e){let t=(0,Q.c)(44),{group:n,environmentId:T3Environment,');
  src = once(src, 't[16]!==d){let e=n.phases.filter(ck)', 't[16]!==d||t[43]!==T3Environment){let e=n.phases.filter(ck)');
  src = once(src, 'e.map(ak(_,p,m,i,a,o,s,c,l,v)),n.unphasedMembers.map(ik(i,a,o,s,c,l))',
    'e.map(ak(_,p,m,i,a,o,s,c,l,v,T3Environment)),n.unphasedMembers.map(ik(i,a,o,s,c,l,T3Environment))');
  src = once(src, 't[16]=d,t[17]=b}else b=t[17];return b}function ik(',
    't[16]=d,t[17]=b,t[43]=T3Environment}else b=t[17];return b}function ik(');
  src = once(src, 'function ik(e,t,n,r,i,a){return o=>(0,$.jsx)(nk,{member:o,',
    'function ik(e,t,n,r,i,a,T3Environment){return o=>(0,$.jsx)(nk,{member:o,environmentId:T3Environment,');
  src = once(src, 'function ak(e,t,n,r,i,a,o,s,c,l){', 'function ak(e,t,n,r,i,a,o,s,c,l,T3Environment){');
  src = once(src, 'u.members.map(e=>(0,$.jsx)(nk,{member:e,', 'u.members.map(e=>(0,$.jsx)(nk,{member:e,environmentId:T3Environment,');
  src = once(src, 'function nk(e){let t=(0,Q.c)(52),', 'function nk(e){let t=(0,Q.c)(55),');
  const member = 'return t[49]!==C||t[50]!==k?(A=(0,$.jsx)(`li`,{children:(0,$.jsxs)(Ht,{children:[C,k]})}),t[49]=C,t[50]=k,t[51]=A):A=t[51],A}function rk(';
  src = once(src, member, 'return t[49]!==C||t[50]!==k||t[52]!==d||t[53]!==n.status||t[54]!==e.environmentId?' +
    '(A=(0,$.jsxs)(`li`,{children:[(0,$.jsxs)(Ht,{children:[C,k]}),T3AgentUsage(e.environmentId,d,n.status===`running`)]}),' +
    't[49]=C,t[50]=k,t[51]=A,t[52]=d,t[53]=n.status,t[54]=e.environmentId):A=t[51],A}function rk(');
  return fullImports + src;
}

export function adaptSidebar(src, slot) {
  src = mountStatusLabel(src, slot, 'HJ');
  src = once(src, 'r?null:Te.label]}', 'r?null:' + statusBadge('Ce', 'S', 'Te.label') + ']}');
  const time = '(0,Q.jsx)(TJ,{timestamp:Xf(S)})';
  src = once(src, 'pr&&Vn!==null?Vn:dr?' + time, 'pr&&Vn!==null?Vn:dr?' + statusBadge('Ce', 'S', time));
  const slim = '(0,Q.jsx)(TJ,{timestamp:T===`unsettle`?he(S):Xf(S)})';
  src = once(src, slim, statusBadge('Ce', 'S', slim));
  return mountQueueShell(src, {shell:'Tye', layout:'$oe', provider:'XP', router:'ki', ref:'ma', routeParams:'ve', itemKey:'Kf'});
}

export function adaptTimeline(src, slot) {
  const reactStart = '$=e(pe(),1),Nf=(0,$.createContext)(null)';
  src = once(src, reactStart, '$=e(pe(),1),' + fullSlot(slot, '$', 'Z') +
    ',T3Nav=(' + slot + ')($),T3Groups=(' + groupNavigation.toString() + ')($),Nf=(0,$.createContext)(null)');

  const card = 'o?d?.mode===`linked`?T3AgentUsage(o.environmentId,o.threadId,v===`running`):null:' +
    'T3AgentUsage(e.parentRef.environmentId,l,v===`running`)';
  src = once(src, 'if(M!==Symbol.for(`react.early_return_sentinel`))return M;let z;',
    'if(M!==Symbol.for(`react.early_return_sentinel`))return(0,Z.jsxs)(Z.Fragment,{children:[M,' + card + ']});let z;');
  src = once(src, 't[143]=te):te=t[143],te}function oh(',
    't[143]=te):te=t[143],(0,Z.jsxs)(Z.Fragment,{children:[te,' + card + ']})}function oh(');

  const work = '[d,f]=(0,$.useState)(u!==void 0),p=(0,$.useRef)(null),[m,h]=(0,$.useState)(0),g;';
  src = once(src, work, work + 'T3Groups.useList(o,n,r,p);');
  src = once(src, 'groupId:n,hiddenCount:u.length,expanded:r,summary:', 'groupId:n,t3Entries:u,hiddenCount:u.length,expanded:r,summary:');
  src = once(src, 'let o=U0(i);t(e=>e.left===o.left&&e.width===o.width?e:o)',
    'let o={...U0(i),gutter:Math.max(0,Math.floor(i))};t(e=>e.left===o.left&&e.width===o.width&&e.gutter===o.gutter?e:o)');

  // cr, Gr and N drive the official virtual list and minimap. Track the new props in its memo cache.
  const deps = ['vn','ne','P','cr','p','Li.gutter','Gr','N','An','Pn','Mn','gn'];
  const memo = 'var K9=(0,$.memo)(function(e){let t=(0,Q.c)';
  src = once(src, memo + '(520)', memo + '(' + (520 + deps.length) + ')');
  src = once(src, 't[509]!==Ls?(Rs=', 't[509]!==Ls||' + deps.map((name, i) => 't[' + (520 + i) + ']!==' + name).join('||') + '?(Rs=');
  src = once(src, 't[510]=Rs):Rs=t[510]', deps.map((name, i) => 't[' + (520 + i) + ']=' + name).join(',') + ',t[510]=Rs):Rs=t[510]');
  src = once(src, 'children:[Es,Is,Ls]', 'children:[Es,Is,Ls,vn&&ne===Nt?(0,Z.jsx)(T3Nav,' +
    '{surface:"timeline",target:vn,entries:P,rows:cr,working:p,gutter:Li.gutter,jump:NC(Gr,N),openTurn:An,openAttempt:Pn,openGroup:Mn,' +
    'seek:(row,id)=>T3Groups.seek(gn,row,id)},ne):null]');
  return fullImports + src;
}
