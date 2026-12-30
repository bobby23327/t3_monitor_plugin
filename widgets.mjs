// UI and navigation work on host summaries and already-loaded timeline entries.
const colors = {
  normal:'var(--muted-foreground)', active:'var(--info-foreground,#5098f6)',
  change:'var(--success-foreground,#26ad83)', error:'var(--destructive,#e75959)',
  wait:'var(--warning-foreground,#cc8a21)', ask:'var(--foreground)'
};
const number = Number.isFinite;
const compact = n => !number(n)?'—':n>=1e6?+(n/1e6).toFixed(2)+'m':n>=1000?+(n/1000).toFixed(1)+'k':String(n);
const short = value => typeof value==='string'?value.slice(0,160).replace(/\s+/g,' ').trim():'';
const clock = at => {
  if(at==null)return '';
  const d=new Date(at.epochMilliseconds??at);
  return number(d.getTime())?String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'):'';
};

const QUEUE_STAGE_SHORT = {
  compile: '编译', configure: '配置', link: '链接', shader: '着色器',
  gpu: 'GPU', play: '试玩', bench: '基准', test: '测试', lease: '租约'
};

export function queueBadgeLabel(badge) {
  if (!badge) return null;
  if (badge.running) {
    if (badge.stalled || badge.running.stalled) return ['静默', 'wait'];
    const st = QUEUE_STAGE_SHORT[badge.running.stage] || '队列';
    const pct = badge.running.progress?.pct;
    return [Number.isFinite(pct) ? `${st} ${Math.round(pct)}%` : `${st}中`, 'active'];
  }
  if (badge.waitingLease > 0) return ['等租约', 'wait'];
  if (badge.queued > 0) return [`排 ×${badge.queued}`, 'normal'];
  return null;
}

export function statusLabel(thread,state,hint) {
  const run=thread.latestRun;
  const observed=run?.runId!=null&&hint?.id===run.runId?hint:null;
  if(state==='approval')return ['待审批','wait'];
  if(state==='input')return ['待回答','wait'];
  if(state==='request')return ['待处理','wait'];
  if(state==='limited')return ['额度受限','wait'];
  if(state==='failed'||(state==='ready'&&run?.status==='failed'))return ['失败','error'];
  if(state==='preparing')return ['准备中','active'];
  if(state==='waiting')return [thread.blockedOnThreadWait||thread.runningSubagentCount>0?'等子任务':'等待中','wait'];
  if(state==='working'){
    if(thread.runtime?.status==='queued')return ['排队中','normal'];
    const label=observed?.phase||'运行中';
    const n=thread.runningSubagentCount;
    return [label+(n>0?' +'+n:''),'active'];
  }
  if(state==='ready'&&observed?.stale&&run.status==='completed')return ['待复验','wait'];
  return null;
}

export function graphData(data,usage) {
  const u=usage??data?.usage;
  if(!number(u?.usedTokens)||u.usedTokens<0)return null;
  const used=u.usedTokens;
  const max=number(u.maxTokens)&&u.maxTokens>0?u.maxTokens:null;
  const threshold=number(u.autoCompactThreshold)&&u.autoCompactThreshold>0?u.autoCompactThreshold:null;
  const values=(data?.points??[]).map(p=>p.used);
  if(values.at(-1)!==used)values.push(used);
  if(values.length>32)values.shift();
  const low=Math.min(...values), high=Math.max(...values);
  const line=values.map((v,i)=>[2+i*116/Math.max(1,values.length-1),high===low?14:25-22*(v-low)/(high-low)]);
  return {used,max,threshold,values,line,delta:used-values[0],remaining:max==null?null:Math.max(0,max-used)};
}

const extract=e=>e?.entry?.projectedItem?.item??e?.entry?.structuredPayload??e?.projectedItem?.item;
const itemKey=e=>e?.projectedItem?.item?.id??e?.id;
function asEvent(e,isCheck) {
  const item=extract(e);
  const kind=item?.type??e.entry?.itemType;
  const message=e.kind==='message'&&e.message.role==='user';
  let type, label;
  if(message){
    type='ask'; label=short(e.message.text)||'用户提问';
  }else if(item?.status==='failed'||kind==='error'||e.entry?.toolLifecycleStatus==='failed'||
      (kind==='command_execution'&&((number(item?.exitCode)&&item.exitCode!==0)||item?.outputIndicatesFailure===true))){
    type='error';
    const task=short(item?.input)||short(item?.title)||short(e.entry?.label)||'执行失败';
    label=number(item?.exitCode)&&item.exitCode!==0?'退出 '+item.exitCode+' · '+task:task;
  }else if(kind==='file_change'&&item?.status!=='cancelled'&&item?.status!=='interrupted'){
    type='edit';
    const paths=item?.changes?.length?item.changes.map(c=>c.path):e.entry?.changedFiles;
    const name=(paths?.[0]??item?.fileName??'').split(/[\\/]/).pop();
    label=paths?.length>1?'修改 '+paths.length+' 个文件':name||'文件改动';
  }else if(kind==='compaction'&&item?.status==='completed'){
    type='compact';
    label=number(item.beforeTokenCount)&&number(item.afterTokenCount)?'压缩 '+compact(item.beforeTokenCount)+' → '+compact(item.afterTokenCount):'上下文压缩';
  }else if(isCheck(item)){
    type='check';label=short(item.input);
  }else return null;
  return {id:e.id,itemId:item?.id??e.entry?.id,runId:item?.runId??e.entry?.runId??e.message?.runId,
    attemptId:e.attempt?.id,ordinal:item?.ordinal,type,label,time:clock(e.createdAt??item?.startedAt)};
}

export function timelineEvents(entries,isCheck,limit=120,filter='all') {
  const events=[];
  for(let i=entries.length-1;i>=0;i--){
    const event=asEvent(entries[i],isCheck);
    if(!event||filter!=='all'&&filter!==event.type)continue;
    events.push(event);
    if(events.length>=limit)break;
  }
  return events;
}

// Resolve a fresh virtual row index at click time. A collapsed run, attempt
// or tool group may need to be revealed before the target row exists.
export function destination(rows,event) {
  let turn,attempt,group,nearest;
  for(let i=0;i<rows.length;i++){
    const r=rows[i];
    if(r.id===event.id)return {index:i};
    if(event.itemId!=null&&r.projectedItem?.item?.id===event.itemId)return {index:i};
    if(r.kind==='turn-fold'&&r.runId===event.runId&&!r.expanded)turn={index:i,turn:r.runId};
    if(r.kind==='attempt-fold'&&r.attemptId===event.attemptId&&!r.expanded)attempt={index:i,attempt:r.attemptId};
    if(event.itemId!=null&&(r.t3Entries??r.groupedEntries)?.some(entry=>itemKey(entry)===event.itemId)){
      if(!r.groupId)return {index:i};
      group=r.expanded?{index:i}:{index:i,group:r.groupId,row:r.id};
    }
    if(!nearest&&number(event.ordinal)&&r.historyEndOrdinal>=event.ordinal&&r.runId===event.runId)nearest={index:i,approximate:true};
  }
  return group??turn??attempt??nearest;
}

const controls=new Map(), ports=new Map(), locators=new Map();
function register(id,action) {
  if(action)controls.set(id,action);else controls.delete(id);
  ports.get(id)?.forEach(fn=>fn());
}
function subscribe(id,fn) {
  if(!ports.has(id))ports.set(id,new Set());
  const set=ports.get(id);set.add(fn);
  return ()=>{set.delete(fn);if(!set.size)ports.delete(id)};
}
const icons={
  ask:['M3 3h14v10H8l-5 4z','M7 7h6M7 10h3'],
  edit:['M4 12 13 3l4 4-9 9-5 1zM11 5l4 4'],
  error:['M10 2 18 17H2zM10 7v4M10 14v.2'],
  check:['M3 10l5 5 9-10'],
  compact:['M2 10h6M5 7l3 3-3 3M18 10h-6m3-3-3 3 3 3M3 3h14M3 17h14'],
  list:['M3 4h1M3 10h1M3 16h1M8 4h9M8 10h9M8 16h9'],
  close:['M5 5l10 10M5 15 15 5'],
  more:['M5 8l5 5 5-5']
};
const tones={ask:'ask',edit:'change',check:'change',error:'error',compact:'active'};
const labels={all:'全部',ask:'提问',edit:'改动',error:'失败',check:'验证',compact:'压缩'};
const flat={color:'inherit',background:'transparent',border:0,padding:0,cursor:'pointer',font:'inherit'};
const flex={display:'flex',alignItems:'center'};
const between={...flex,justifyContent:'space-between',gap:6};
const mono={fontVariantNumeric:'tabular-nums',whiteSpace:'nowrap'};
const noopSub=()=>()=>{}, nullSnap=()=>null;
export function createWidgets({React,activity,checkCommand,monitor,conflicts},Overview,queueStore=null) {
  const {createElement:h,useMemo,useState,useRef,useEffect,useLayoutEffect,useSyncExternalStore}=React;
  function glyph(name,size=14) {
    return h('svg',{width:size,height:size,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.6,
      strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,style:{flexShrink:0}},
      icons[name].map((d,i)=>h('path',{key:i,d})));
  }
  function Status({thread,state,fallback}) {
    const key=activity.key(thread);
    const listen=useMemo(()=>notify=>activity.listen(key,notify),[key]);
    const hint=useSyncExternalStore(listen,()=>activity.read(key));
    const onFiles=useMemo(()=>notify=>conflicts.listen(key,notify),[key]);
    const shared=useSyncExternalStore(onFiles,()=>conflicts.read(key));
    const onQueue=useMemo(()=>queueStore?notify=>queueStore.listenBadge(key,notify):noopSub,[key]);
    const qBadge=useSyncExternalStore(onQueue,queueStore?()=>queueStore.readBadge(key):nullSnap);
    const collision=shared?.some(c=>c.owners.some(o=>o.key===key&&o.runId===thread.latestRun?.runId));
    const priority=['approval','input','action','request','limited','failed'].includes(state);
    const failed=hint?.id===thread.latestRun?.runId&&hint?.check==='failed';
    const qStatus=queueBadgeLabel(qBadge);
    const status=priority?statusLabel(thread,state,hint):collision?['同文件 '+shared.length,'error']:
      failed?['验证失败','error']:qStatus??statusLabel(thread,state,hint);
    if(!status)return fallback;
    const [label,tone]=status;
    const qTitle=qStatus&&qBadge?(qBadge.running?`队列任务：${qBadge.running.label}`:`排队中：${qBadge.waitingLease?qBadge.waitingLease+' 项等租约 ':''}${qBadge.queued?qBadge.queued+' 项排队':''}`.trim()):null;
    return h('span',{'data-t3-status':label,
      title:collision?shared.map(c=>c.path+' · '+c.owners.map(o=>o.title).join(' / ')).join('\n'):
        qTitle??(label==='待复验'?'本轮验证成功后又有文件改动，尚未观察到该项的新验证':label),
      style:{...mono,color:colors[tone],fontWeight:550,fontSize:'11px',padding:'1px 5px',lineHeight:'16px',
        background:'color-mix(in srgb, currentColor 11%, transparent)',borderRadius:5}},label);
  }

  const Chart=React.memo(function Chart({data,usage,inline=false}) {
    const [open,setOpen]=useState(false);
    const graph=useMemo(()=>graphData(data,usage),[data,usage]);
    if(!graph)return null;
    const {used,max,remaining,delta,threshold,line,values}=graph;
    const color=threshold&&used>=threshold||max&&used/max>=.9?colors.wait:colors.change;
    const full=n=>n.toLocaleString('zh-CN');
    const change=(delta>0?'+':delta<0?'−':'')+compact(Math.abs(delta));
    const pct=max?(100*used/max).toFixed(1)+'%':null;
    const remainingText=remaining==null?'已用 '+compact(used):'剩余 '+compact(remaining);
    const detail='已用 '+full(used)+(max?' / '+full(max)+' Token，剩余 '+full(remaining):' Token')+
      (values.length>1?'。近 '+values.length+' 次上报变化 '+change:'');
    const [cx,cy]=line.at(-1);
    const d=line.map(([x,y],i)=>(i?'L':'M')+x.toFixed(1)+' '+y.toFixed(1)).join(' ');
    return h('div',{'data-t3-chart':'context',style:{fontSize:11,color:colors.normal,minWidth:0,lineHeight:'18px',margin:inline?'0 0 3px':'-3px 1.125rem 8px'}},
      h('button',{type:'button',title:detail,'aria-label':'上下文趋势，'+detail,'aria-expanded':open,onClick:()=>setOpen(v=>!v),
        style:{...flat,...between,width:'100%',textAlign:'left',minWidth:0,flexWrap:'wrap',rowGap:1}},
        values.length>1?h('svg',{viewBox:'0 0 120 28',preserveAspectRatio:'none','aria-hidden':true,
            style:{flex:'1 1 60px',minWidth:42,maxWidth:inline?176:120,height:27,overflow:'visible',color}},
          h('path',{d:d+' L118 28 L2 28Z',fill:'currentColor',opacity:.09}),
          h('path',{d,stroke:'currentColor',strokeWidth:1.6,strokeLinejoin:'round',vectorEffect:'non-scaling-stroke',fill:'none'}),
          h('circle',{cx,cy,r:2.2,fill:'currentColor'})):
          h('span',{style:{...mono,color}},pct??'上下文'),
        values.length>1&&h('span',{style:{...mono,color}},change),
        h('span',{style:{...mono,marginLeft:'auto'}},remainingText),
        h('span',{style:{...flex,transform:open?'rotate(180deg)':undefined}},glyph('more',12))),
      open&&h('div',{style:{borderTop:'1px solid var(--border)',paddingTop:5,marginTop:4}},
        h('div',{style:between},h('span',null,'已用 '+(pct??'')),h('span',{style:mono},full(used)+(max?' / '+full(max):''))),
        values.length>1&&h('div',{style:between},'近 '+values.length+' 次上报',h('span',{style:mono},change+' Token')),
        threshold!=null&&h('div',{style:between},'自动压缩阈值',h('span',{style:mono},full(threshold))),
        h('div',{style:between},'压缩记录',h('span',null,data?.count>4?'最近 4 / '+data.count:(data?.count??0)+' 次')),
        data?.compacts.slice().reverse().map((c,i)=>h('div',{key:i,style:between},clock(c.at)||'已压缩',
          h('span',{style:mono},number(c.before)&&number(c.after)?compact(c.before)+' → '+compact(c.after):'未上报用量')))));
  });
  function Context({target,usage}) {
    const store=useMemo(()=>monitor(target),[target.environmentId,target.threadId]);
    const get=()=>store.get()?.info?.chart;
    const data=useSyncExternalStore(store.subscribe,get);
    return h(Chart,{data,usage});
  }

  function Trigger({target}) {
    const id=activity.key(target);
    const listen=useMemo(()=>fn=>subscribe(id,fn),[id]);
    const toggle=useSyncExternalStore(listen,()=>controls.get(id));
    return toggle?h('button',{type:'button',style:{...flat,...flex,padding:3},
      'aria-label':'切换执行时间轴',title:'执行时间轴',onClick:toggle},glyph('list',15)):null;
  }
  function Timeline({target,entries,rows,gutter=0,jump,openTurn,openAttempt,openGroup,seek,working}) {
    const key=activity.key(target);
    const wide=gutter>=260;
    const [expanded,setExpanded]=useState(null);
    const [filter,setFilter]=useState('all');
    const [limit,setLimit]=useState(80);
    const [selected,select]=useState();
    const [note,setNote]=useState('');
    const pending=useRef(null), list=useRef(null), latestNavigate=useRef(null);
    const visible=expanded??wide;
    const toggle=React.useCallback(()=>setExpanded(v=>!(v??wide)),[wide]);
    useEffect(()=>{
      register(key,toggle);
      return ()=>register(key,null);
    },[key,toggle]);
    useEffect(()=>{
      if(!visible||wide)return;
      const esc=e=>{if(e.key==='Escape')setExpanded(false)};
      document.addEventListener('keydown',esc);
      return ()=>document.removeEventListener('keydown',esc);
    },[wide,visible]);

    // A streamed text delta does not change a navigation marker.
    const tail=entries.slice(-6).map(e=>{
      const i=extract(e);
      return [e.id,i?.status,i?.exitCode,i?.changes?.length,e.message?.role==='user'?e.message.text?.length:0].join('/');
    }).join('|');
    const events=useMemo(()=>visible?timelineEvents(entries,checkCommand,limit+1,filter):[],
      [visible,key,filter,limit,entries.length,entries[0]?.id,tail,working]);
    function navigate(event,depth=0) {
      const to=destination(rows,event);
      pending.current=null;
      if(!to){setNote('这条记录尚未载入');return}
      setNote(to.approximate?'已定位到所在步骤':'');
      select(event.id);
      if(depth<3&&(to.turn||to.attempt||to.group)){
        pending.current={event,depth:depth+1};
        if(to.turn)openTurn(to.turn);
        else if(to.attempt)openAttempt(to.attempt);
        else {
          if(event.itemId!=null)seek?.(to.group+':details',event.itemId);
          openGroup(to.group,to.row);
        }
        return;
      }
      const row=rows[to.index];
      if(row.isExpandedToolGroup&&event.itemId!=null)seek?.(row.id,event.itemId);
      jump({rowIndex:to.index});
      if(!wide)setExpanded(false);
    }
    useLayoutEffect(()=>{latestNavigate.current=navigate});
    useLayoutEffect(()=>{
      locators.set(key,itemId=>{
        const entry=entries.find(e=>extract(e)?.id===itemId||e.entry?.id===itemId);
        const event=entry&&asEvent(entry,checkCommand);
        if(!event)return false;
        latestNavigate.current(event);
        return true;
      });
      return ()=>locators.delete(key);
    },[key,entries]);
    useLayoutEffect(()=>{
      const next=pending.current;
      if(next)navigate(next.event,next.depth);
    },[rows]);
    // Streaming changes the virtual rows on every chunk. Keep the rail stable,
    // but always resolve a click against the most recently committed rows.
    return useMemo(()=>{
    if(!visible)return null;
    const width=wide?Math.min(207,gutter-100):216;
    const surface='color-mix(in srgb,var(--background) 97%,var(--foreground))';
    return h('nav',{'aria-label':'执行时间轴','data-t3-timeline':wide?'rail':'popup',
      style:{position:'absolute',left:wide?gutter-width-24:14,top:wide?'4%':54,zIndex:wide?12:42,
        display:'flex',flexDirection:'column',width,maxWidth:'calc(100% - 28px)',maxHeight:wide?'min(90%,812px)':'min(80%,650px)',
        color:colors.normal,fontSize:12,lineHeight:'18px',pointerEvents:'auto',
        padding:wide?'6px 0':12,borderRadius:12,background:wide?'transparent':surface,
        boxShadow:wide?'none':'0 8px 28px #0002',border:wide?'none':'1px solid var(--border)'}},
      h('style',null,'[data-t3-timeline] button:hover,[data-t3-timeline] button[aria-current=true]{color:var(--foreground)!important;background:color-mix(in srgb,var(--foreground) 7%,transparent)!important} [data-t3-timeline] button:focus-visible{outline:1px solid var(--ring);outline-offset:-1px}'),
      Overview&&h(Overview),
      h('div',{style:{...between,padding:'0 4px 6px',flexShrink:0}},
        h('span',{style:{...flex,gap:6,color:colors.ask,fontWeight:550}},glyph('list'),'执行时间轴'),
        h('button',{type:'button',style:{...flat,...flex,padding:4,borderRadius:6},onClick:toggle,
          title:'收起到 TPS 栏','aria-label':'收起执行时间轴'},glyph('close',13))),
      h('div',{style:{...flex,gap:2,marginBottom:7,borderBottom:'1px solid var(--border)',paddingBottom:6}},
        ['all','ask','edit','error'].map(k=>h('button',{key:k,type:'button','aria-pressed':filter===k,
          style:{...flat,fontSize:11,padding:'1px 5px',borderRadius:5,flex:'1 1 0',whiteSpace:'nowrap',
            color:filter===k?colors.ask:colors.normal,background:filter===k?'color-mix(in srgb,var(--foreground) 9%,transparent)':'transparent'},
          onClick:()=>{setFilter(k);setLimit(80);setNote('');list.current.scrollTop=0}},labels[k]))),
      h('div',{ref:list,style:{overflowY:'auto',overscrollBehavior:'contain',scrollbarWidth:'thin',minHeight:58,maxHeight:380,flexShrink:3}},
        !events.length&&h('div',{style:{fontSize:11,padding:'7px 4px'}},'暂无'+(filter==='all'?'事件':labels[filter]+'记录')),
        events.slice(0,limit).map((e,i)=>h('button',{key:e.id,type:'button','data-t3-event':e.type,'aria-current':selected===e.id,
          title:labels[e.type]+' · '+e.label,'aria-label':labels[e.type]+' '+e.label,onClick:()=>latestNavigate.current(e),
          style:{...flat,...flex,position:'relative',width:'100%',minHeight:32,gap:7,borderRadius:6,textAlign:'left',padding:'0 5px',
            color:e.type==='ask'||selected===e.id?colors.ask:colors.normal}},
          h('span',{style:{...flex,color:colors[tones[e.type]]}},glyph(e.type,13)),
          i+1<Math.min(events.length,limit)&&h('span',{style:{position:'absolute',height:13,left:11,top:26,width:1,background:'var(--border)'}}),
          h('span',{style:{whiteSpace:'nowrap',minWidth:0,flex:1,overflow:'hidden',textOverflow:'ellipsis'}},e.label),
          h('span',{style:{...mono,color:colors.normal,fontSize:10}},e.time))),
        events.length>limit&&h('button',{type:'button',style:{...flat,width:'100%',padding:6},onClick:()=>setLimit(n=>n+80)},'更早的事件')),
      note&&h('span',{role:'status',style:{padding:4,fontSize:11}},note));
    },[visible,events,gutter,selected,filter,limit,note,toggle]);
  }
  return {status:Status,context:Context,chart:Chart,timeline:Timeline,trigger:Trigger,
    locate:(target,id)=>locators.get(activity.key(target))?.(id)??false};
}
