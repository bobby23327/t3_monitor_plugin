// UI and navigation work on host summaries and already-loaded timeline entries.
const colors = {
  normal:'var(--muted-foreground)', active:'var(--info-foreground,var(--foreground))',
  change:'var(--success-foreground,var(--foreground))', error:'var(--error-foreground,var(--foreground))',
  wait:'var(--warning-foreground,var(--foreground))', ask:'var(--foreground)'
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

function queueBadge(badge) {
  if (!badge) return null;
  if (Object.hasOwn(badge,'text'))
    return badge.text?{text:badge.text,tooltip:badge.tooltip??badge.text,tone:badge.tone??'normal'}:null;
  if (badge.running) {
    const stalled = badge.stalled || badge.running.stalled;
    const stage = QUEUE_STAGE_SHORT[badge.running.stage] || '队列';
    const pct = badge.running.progress?.pct;
    const text = stalled ? '静默' : number(pct) ? `${stage} ${Math.round(pct)}%` : `${stage}中`;
    return {text,tooltip:badge.running.label?`${text} · ${badge.running.label}`:text,tone:stalled?'wait':'active'};
  }
  if (badge.waitingLease > 0) return {text:'等租约',tooltip:`${badge.waitingLease} 项等租约`,tone:'wait'};
  if (badge.queued > 0) return {text:`排 ×${badge.queued}`,tooltip:`${badge.queued} 项排队`,tone:'normal'};
  return null;
}

export function queueBadgeLabel(badge) {
  const display=queueBadge(badge);
  return display?[display.text,display.tone]:null;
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

const priorityStates=new Set(['approval','input','action','request','limited','failed']);
const badgeTones={info:'active',success:'change',warning:'wait',muted:'normal'};
function threadBadge(thread,state,hint,shared,key,queued) {
  if(!priorityStates.has(state)){
    const runId=thread.latestRun?.runId;
    if(shared?.some(c=>c.owners.some(o=>o.key===key&&o.runId===runId)))
      return {text:'同文件 '+shared.length,tone:'error',
        tooltip:shared.map(c=>c.path+' · '+c.owners.map(o=>o.title).join(' / ')).join('\n')};
    if(hint?.id===runId&&hint?.check==='failed')return {text:'验证失败',tooltip:'本轮验证失败',tone:'error'};
    const display=queueBadge(queued);
    if(display)return display;
  }
  const status=statusLabel(thread,state,hint);
  if(!status)return null;
  const [text,tone]=status;
  return {text,tone,tooltip:text==='待复验'?'本轮验证成功后又有文件改动，尚未观察到该项的新验证':text};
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
const itemKey=e=>extract(e)?.id??e?.structuredPayload?.id??e?.id;
const categories=['all','question','edit','failed','check','compact'];
const categoryOf={ask:'question',error:'failed'};
const rowType={question:'ask',failed:'error'};

function eventRecord(e,previous,isCheck) {
  const item=extract(e);
  const kind=item?.type??e.entry?.itemType;
  const user=e.kind==='message'&&e.message?.role==='user';
  const status=item?.status,code=item?.exitCode,lifecycle=e.entry?.toolLifecycleStatus;
  const outputFailed=item?.outputIndicatesFailure===true;
  const command=kind==='command_execution'?(e.entry?.rawCommand||item?.input||e.entry?.command):undefined;
  const itemId=item?.id??e.entry?.id, entryId=e.entry?.id;
  if(previous?.entry===e&&previous.item===item&&previous.kind===kind&&previous.status===status&&
     previous.code===code&&previous.lifecycle===lifecycle&&previous.outputFailed===outputFailed&&
     previous.command===command&&previous.itemId===itemId&&previous.entryId===entryId&&
     previous.user===user&&previous.userText===(user?e.message.text:undefined))return previous;

  let category;
  if(user)category='question';
  else if(status==='failed'||kind==='error'||lifecycle==='failed'||
      kind==='command_execution'&&(number(code)&&code!==0||outputFailed))category='failed';
  else if(kind==='file_change'&&status!=='cancelled'&&status!=='interrupted')category='edit';
  else if(kind==='compaction'&&status==='completed')category='compact';
  else if(kind==='command_execution'&&isCheck(item))category='check';
  return {entry:e,item,kind,status,code,lifecycle,outputFailed,command,itemId,entryId,user,
    userText:user?e.message.text:undefined,category};
}

function navigationEvent({entry:e,item,itemId}) {
  return {id:e.id,itemId,runId:item?.runId??e.entry?.runId??e.message?.runId,
    attemptId:e.attempt?.id,ordinal:item?.ordinal};
}

function formatEvent(record) {
  const {entry:e,item,category,code,command,userText}=record;
  let label;
  if(category==='question')label=short(userText)||'用户提问';
  if(category==='failed'){
    const task=short(command)||short(item?.input)||short(item?.title)||short(e.entry?.label)||'执行失败';
    label=number(code)&&code!==0?'退出 '+code+' · '+task:task;
  }
  if(category==='edit'){
    const paths=item?.changes?.length?item.changes:e.entry?.changedFiles;
    const first=item?.changes?.length?paths[0]?.path:paths?.[0];
    const name=(first??item?.fileName??'').split(/[\\/]/).pop();
    label=paths?.length>1?'修改 '+paths.length+' 个文件':name||'文件改动';
  }
  if(category==='compact')label=number(item.beforeTokenCount)&&number(item.afterTokenCount)?
    '压缩 '+compact(item.beforeTokenCount)+' → '+compact(item.afterTokenCount):'上下文压缩';
  if(category==='check')label=short(command);
  return {...navigationEvent(record),type:rowType[category]??category,label,
    time:clock(e.createdAt??item?.startedAt),command};
}

function bucketPosition(bucket,index) {
  let lo=0,hi=bucket.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(bucket[mid]<index)lo=mid+1;
    else hi=mid;
  }
  return lo;
}

export function createTimelineIndex(isCheck) {
  const buckets=Object.fromEntries(categories.map(key=>[key,[]]));
  let records=[],revision=0;
  const byItem=new Map();
  function bind(record,i) {
    if(record.itemId!=null&&!byItem.has(record.itemId))byItem.set(record.itemId,i);
    if(record.entryId!=null&&!byItem.has(record.entryId))byItem.set(record.entryId,i);
  }
  function bucketFor(filter) {return buckets[categoryOf[filter]??filter]}

  return {
    update(entries){
      // Appends and item replacements touch only their buckets. History loads
      // or rollbacks rebuild the order while reusing unchanged event records.
      const reordered=records.length>entries.length||records.some((r,i)=>r.entry.id!==entries[i].id);
      const old=reordered?new Map(records.map(r=>[r.entry.id,r])):null;
      if(reordered){
        records=[];
        byItem.clear();
        for(const bucket of Object.values(buckets))bucket.length=0;
      }
      let changed=reordered,aliasesChanged=false;
      for(let i=0;i<entries.length;i++){
        const previous=records[i];
        const next=eventRecord(entries[i],previous??old?.get(entries[i].id),isCheck);
        if(previous===next)continue;
        records[i]=next;
        if(!previous)bind(next,i);
        else if(previous.itemId!==next.itemId||previous.entryId!==next.entryId)aliasesChanged=true;
        const before=previous?.category,after=next.category;
        if(before!==after){
          if(before){
            const bucket=buckets[before];
            bucket.splice(bucketPosition(bucket,i),1);
          }
          if(after){
            const bucket=buckets[after];
            if(!bucket.length||i>bucket.at(-1))bucket.push(i);
            else bucket.splice(bucketPosition(bucket,i),0,i);
          }
          if(!before&&after){
            const all=buckets.all;
            if(!all.length||i>all.at(-1))all.push(i);
            else all.splice(bucketPosition(all,i),0,i);
          }else if(before&&!after)buckets.all.splice(bucketPosition(buckets.all,i),1);
        }
        if(before||after)changed=true;
      }
      if(aliasesChanged){
        byItem.clear();
        records.forEach(bind);
      }
      if(changed)revision++;
      return revision;
    },
    count:filter=>bucketFor(filter)?.length??0,
    page(filter,start,end){
      const bucket=bucketFor(filter);
      if(!bucket)return [];
      const rows=[];
      for(let i=start;i<Math.min(end,bucket.length);i++){
        const record=records[bucket[bucket.length-1-i]];
        rows.push(record.view??=formatEvent(record));
      }
      return rows;
    },
    find(itemId){
      const record=records[byItem.get(itemId)];
      return record&&navigationEvent(record);
    },
    command:itemId=>records[byItem.get(itemId)]?.command
  };
}

export function timelineEvents(entries,isCheck,limit=120,filter='all') {
  const index=createTimelineIndex(isCheck);
  index.update(entries);
  return index.page(filter,0,limit);
}

// Resolve a fresh virtual row index at click time. A collapsed run, attempt
// or tool group may need to be revealed before the target row exists.
export function destination(rows,event) {
  let turn,attempt,group,nearest;
  for(let i=0;i<rows.length;i++){
    const r=rows[i];
    if(r.id===event.id)return {index:i};
    if(event.itemId!=null&&itemKey(r)===event.itemId)return {index:i};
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

const controls=new Map(), ports=new Map(), locators=new Map(), pendingLocates=new Map();
function register(id,action) {
  if(action)controls.set(id,action);else controls.delete(id);
  ports.get(id)?.forEach(fn=>fn());
}
function subscribe(id,fn) {
  if(!ports.has(id))ports.set(id,new Set());
  const set=ports.get(id);set.add(fn);
  return ()=>{set.delete(fn);if(!set.size)ports.delete(id)};
}
function flushLocates(key,locator) {
  const requests=pendingLocates.get(key);
  if(!requests)return;
  for(const [id,request] of requests){
    if(locator.go(id))request.finish(true);
  }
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
const eventHeight=32, pageSize=80, listHeight=380;

export function createWidgets({React,activity,checkCommand,monitor,conflicts},Overview,queueStore=null) {
  const {createElement:h,useMemo,useState,useRef,useEffect,useLayoutEffect,useSyncExternalStore,useCallback}=React;
  function glyph(name,size=14) {
    return h('svg',{width:size,height:size,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.6,
      strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,style:{flexShrink:0}},
      icons[name].map((d,i)=>h('path',{key:i,d})));
  }
  function sameFallback(a,b) {
    if(a===b)return true;
    if(!React.isValidElement(a)||!React.isValidElement(b)||a.type!==b.type||a.key!==b.key)return false;
    const keys=Object.keys(a.props);
    return keys.length===Object.keys(b.props).length&&keys.every(k=>Object.hasOwn(b.props,k)&&Object.is(a.props[k],b.props[k]));
  }

  const Status=React.memo(function Status({thread,state,fallback}) {
    const key=activity.key(thread);
    const listen=useMemo(()=>notify=>activity.listen(key,notify),[key]);
    const hint=useSyncExternalStore(listen,()=>activity.read(key));
    const onFiles=useMemo(()=>notify=>conflicts.listen(key,notify),[key]);
    const shared=useSyncExternalStore(onFiles,()=>conflicts.read(key));
    const onQueue=useMemo(()=>queueStore?notify=>queueStore.listenBadge(key,notify):noopSub,[key]);
    const qBadge=useSyncExternalStore(onQueue,queueStore?()=>queueStore.readBadge(key):nullSnap);
    const badge=threadBadge(thread,state,hint,shared,key,qBadge);
    if(!badge)return fallback;
    const {text,tone,tooltip}=badge;
    return h('span',{'data-t3-status':text,title:tooltip,
      style:{...mono,color:colors[badgeTones[tone]??tone]??colors.normal,fontWeight:550,fontSize:'11px',padding:'1px 5px',lineHeight:'16px',
        background:'color-mix(in srgb, currentColor 8%, transparent)',borderRadius:5}},text);
  },(a,b)=>{
    const x=a.thread,y=b.thread;
    return a.state===b.state&&x.environmentId===y.environmentId&&(x.threadId??x.id)===(y.threadId??y.id)&&
      x.latestRun?.runId===y.latestRun?.runId&&
      x.latestRun?.status===y.latestRun?.status&&x.runtime?.status===y.runtime?.status&&
      x.blockedOnThreadWait===y.blockedOnThreadWait&&x.runningSubagentCount===y.runningSubagentCount&&sameFallback(a.fallback,b.fallback);
  });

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
    const control=useSyncExternalStore(listen,()=>controls.get(id));
    return control?h('button',{type:'button',style:{...flat,...flex,padding:3},
      'aria-label':'切换执行时间轴','aria-expanded':control.expanded,title:'执行时间轴',
      onClick:e=>control.toggle(e.currentTarget)},glyph('list',15)):null;
  }

  function useRailBounds(ref,wide) {
    const [bounds,setBounds]=useState(null);
    useLayoutEffect(()=>{
      const nav=ref.current, container=nav.offsetParent??nav.parentElement;
      const view=nav.ownerDocument.defaultView;
      const panel=container.closest('[data-chat-workspace-drop-target]')??container.closest('[data-chat-column]');
      const composer=panel?.querySelector('[data-chat-composer-overlay]');
      const stack=composer?.querySelector('[data-chat-composer-stack]');
      const measure=()=>{
        const area=container.getBoundingClientRect();
        const viewportHeight=view.visualViewport?.height??view.innerHeight;
        const viewportTop=view.visualViewport?.offsetTop??0;
        const top=Math.ceil(Math.max(0,viewportTop-area.top)+(wide?Math.min(23,area.height*.04):8));
        const overlay=composer?.getBoundingClientRect();
        // Some host layouts use a full-height overlay around the composer stack.
        const composerTop=overlay?.height?
          (overlay.top>area.top?overlay.top:stack?.getBoundingClientRect().top):undefined;
        const bottom=Math.min(area.bottom,viewportTop+viewportHeight,composerTop??Infinity);
        const height=Math.max(0,Math.floor(bottom-area.top-top-8));
        const inset=Math.ceil(area.bottom-bottom)+8;
        const density=height<=250||viewportHeight<=480?'tight':height<=440||viewportHeight<=700?'compact':'normal';
        setBounds(b=>b?.height===height&&b.top===top&&b.inset===inset&&b.density===density?b:{height,top,inset,density});
      };
      const observer=new view.ResizeObserver(measure);
      observer.observe(container);
      if(composer)observer.observe(composer);
      if(stack)observer.observe(stack);
      measure();
      view.addEventListener('resize',measure);
      view.visualViewport?.addEventListener('resize',measure);
      return ()=>{
        observer.disconnect();
        view.removeEventListener('resize',measure);
        view.visualViewport?.removeEventListener('resize',measure);
      };
    },[ref,wide]);
    return bounds;
  }

  function EventList({index,filter,setFilter,limit,setLimit,selected,go,clearNote}) {
    const list=useRef(null);
    const [range,setRange]=useState({start:0,end:Math.ceil(listHeight/eventHeight)});
    const count=Math.min(index.count(filter),limit);
    const measure=useCallback(()=>{
      const {scrollTop,clientHeight}=list.current;
      const start=Math.floor(scrollTop/eventHeight), end=Math.ceil((scrollTop+clientHeight)/eventHeight);
      setRange(r=>r.start===start&&r.end===end?r:{start,end});
    },[]);
    useLayoutEffect(()=>{
      const node=list.current;
      const observer=new node.ownerDocument.defaultView.ResizeObserver(measure);
      observer.observe(node);
      return ()=>observer.disconnect();
    },[measure]);
    useLayoutEffect(measure,[measure,count]);

    const start=Math.max(0,Math.min(range.start,count-1)-2);
    const end=Math.min(count,Math.max(start+1,range.end)+2);
    return [
      h('div',{key:'filters',style:{...flex,gap:2,flexWrap:'wrap',marginBottom:5,borderBottom:'1px solid var(--border)',paddingBottom:5}},
        categories.map(k=>h('button',{key:k,type:'button','aria-pressed':filter===k,
          style:{...flat,fontSize:11,padding:'1px 1px',borderRadius:5,flex:'1 0 auto',whiteSpace:'nowrap',
            color:filter===k?colors.ask:colors.normal,background:filter===k?'color-mix(in srgb,var(--foreground) 9%,transparent)':'transparent'},
          onClick:()=>{setFilter(k);setLimit(pageSize);clearNote();list.current.scrollTop=0;measure()}},labels[rowType[k]??k]))),
      h('div',{key:'list',ref:list,tabIndex:0,'aria-label':'事件记录',onScroll:measure,
        style:{overflowY:'auto',overflowAnchor:'none',overscrollBehavior:'contain',scrollbarWidth:'thin',
          minHeight:eventHeight,maxHeight:listHeight,flex:'1 1 auto'}},
        !count&&h('div',{style:{fontSize:11,padding:'7px 4px'}},'暂无'+(filter==='all'?'事件':labels[rowType[filter]??filter]+'记录')),
        count>0&&h('div',{style:{paddingTop:start*eventHeight,paddingBottom:(count-end)*eventHeight}},
          index.page(filter,start,end).map((e,i)=>h('button',{key:e.id,type:'button','data-t3-event':e.type,'aria-current':selected===e.id,
            title:labels[e.type]+' · '+e.label+(e.command&&e.command!==e.label?'\n'+e.command:''),
            'aria-label':labels[e.type]+' '+e.label,onClick:()=>go(e),
            style:{...flat,...flex,position:'relative',width:'100%',height:eventHeight,gap:7,borderRadius:6,textAlign:'left',padding:'0 5px',
              color:e.type==='ask'||selected===e.id?colors.ask:colors.normal}},
            h('span',{style:{...flex,color:colors[tones[e.type]]}},glyph(e.type,13)),
            start+i+1<count&&h('span',{style:{position:'absolute',height:13,left:11,top:26,width:1,background:'var(--border)'}}),
            h('span',{style:{whiteSpace:'nowrap',minWidth:0,flex:1,overflow:'hidden',textOverflow:'ellipsis'}},e.label),
            h('span',{style:{...mono,color:colors.normal,fontSize:10}},e.time)))),
        index.count(filter)>limit&&h('button',{type:'button',style:{...flat,width:'100%',padding:6},
          onClick:()=>{list.current.focus({preventScroll:true});setLimit(n=>n+pageSize)}},'更早的事件'))
    ];
  }

  const Rail=React.memo(function Rail({gutter,wide,toggle,note,...events}) {
    const nav=useRef(null);
    const bounds=useRailBounds(nav,wide);
    const tight=bounds?.density==='tight';
    const width=wide?Math.min(207,gutter-100):216;
    const surface='color-mix(in srgb,var(--background) 97%,var(--foreground))';
    const maxHeight=bounds?
      'min('+bounds.height+'px, max(0px, calc(100% - '+(bounds.top+bounds.inset)+'px)))':'calc(100% - 16px)';
    const overview=Overview&&h(Overview,{key:'overview',density:bounds?.density,
      maxHeight:bounds&&Math.max(28,Math.min(335,Math.floor(bounds.height*(tight ? .35 : .48))))});
    return h('nav',{ref:nav,'aria-label':'执行时间轴','data-t3-timeline':wide?'rail':'popup',
      style:{position:'absolute',left:wide?gutter-width-24:14,top:bounds?.top??8,zIndex:wide?12:42,
        boxSizing:'border-box',display:'flex',flexDirection:'column',width,maxWidth:'calc(100% - 28px)',
        maxHeight,visibility:bounds?.height===0?'hidden':undefined,overflowY:'auto',scrollbarWidth:'thin',
        color:colors.normal,fontSize:12,lineHeight:'18px',pointerEvents:'auto',padding:wide?'4px 0':8,
        borderRadius:12,background:wide?'transparent':surface,
        boxShadow:wide?'none':'0 8px 28px #0002',border:wide?'none':'1px solid var(--border)'}},
      h('style',null,'[data-t3-timeline] button:hover,[data-t3-timeline] button[aria-current=true]{color:var(--foreground)!important;background:color-mix(in srgb,var(--foreground) 7%,transparent)!important} [data-t3-timeline] :focus-visible{outline:1px solid var(--ring);outline-offset:-1px}'),
      !tight&&overview,
      h('div',{key:'events',style:{display:'flex',flexDirection:'column',minHeight:90,maxHeight:448,flex:'1 1 auto'}},
        h('div',{style:{...between,padding:'0 4px 3px',flexShrink:0}},
          h('span',{style:{...flex,gap:6,color:colors.ask,fontWeight:550}},glyph('list'),'执行时间轴'),
          h('button',{type:'button',style:{...flat,...flex,padding:4,borderRadius:6},onClick:()=>toggle(),
            title:'收起到 TPS 栏','aria-label':'收起执行时间轴'},glyph('close',13))),
        h(EventList,events),
        note&&h('span',{role:'status',style:{padding:4,fontSize:11}},note)),
      tight&&overview);
  });

  function TimelineSurface({threadKey,index,revision,rows,gutter=0,jump,openTurn,openAttempt,openGroup,seek}) {
    const wide=gutter>=260;
    const [expanded,setExpanded]=useState(null);
    const [filter,setFilter]=useState('all');
    const [limit,setLimit]=useState(pageSize);
    const [selected,select]=useState();
    const [note,setNote]=useState('');
    const pending=useRef(null), latest=useRef(null), opener=useRef(null);
    const visible=expanded??wide;
    const toggle=useCallback(button=>{
      if(button)opener.current=button;
      setExpanded(v=>!(v??wide));
    },[wide]);
    useLayoutEffect(()=>()=>register(threadKey,null),[threadKey]);
    useLayoutEffect(()=>register(threadKey,{toggle,expanded:visible}),[threadKey,toggle,visible]);
    useEffect(()=>{
      if(!visible||wide)return;
      const esc=e=>{
        if(e.key!=='Escape')return;
        setExpanded(false);
        opener.current?.focus({preventScroll:true});
      };
      document.addEventListener('keydown',esc);
      return ()=>document.removeEventListener('keydown',esc);
    },[wide,visible]);

    function navigate(event,depth=0,quiet=false) {
      const to=destination(rows,event);
      pending.current=null;
      if(!to){
        if(!quiet)setNote('这条记录尚未载入');
        return false;
      }
      setNote(to.approximate?'已定位到所在步骤':'');
      select(event.id);
      if(depth<3&&(to.turn||to.attempt||to.group)){
        pending.current={event,rows,depth:depth+1};
        if(to.turn)openTurn(to.turn);
        else if(to.attempt)openAttempt(to.attempt);
        else {
          if(event.itemId!=null)seek?.(to.group+':details',event.itemId);
          openGroup(to.group,to.row);
        }
        return true;
      }
      const row=rows[to.index];
      if(row.isExpandedToolGroup&&event.itemId!=null)seek?.(row.id,event.itemId);
      jump({rowIndex:to.index});
      if(!wide)setExpanded(false);
      return true;
    }
    const go=useCallback(event=>latest.current.navigate(event),[]);
    const clearNote=useCallback(()=>setNote(''),[]);
    const locator=useMemo(()=>({
      go(id){
        const event=latest.current?.index.find(id);
        return event?latest.current.navigate(event,0,true):false;
      },
      command:id=>latest.current?.index.command(id)
    }),[]);
    useLayoutEffect(()=>{
      locators.set(threadKey,locator);
      return ()=>{if(locators.get(threadKey)===locator)locators.delete(threadKey)};
    },[threadKey,locator]);
    useLayoutEffect(()=>{
      latest.current={index,navigate};
      const next=pending.current;
      if(next&&next.rows!==rows)navigate(next.event,next.depth);
      flushLocates(threadKey,locator);
    });
    return visible?h(Rail,{index,revision,gutter,wide,toggle,filter,setFilter,limit,setLimit,selected,go,clearNote,note}):null;
  }

  function Timeline({target,entries,...props}) {
    const threadKey=activity.key(target);
    const index=useMemo(()=>createTimelineIndex(checkCommand),[threadKey]);
    const revision=index.update(entries);
    return h(TimelineSurface,{key:threadKey,threadKey,index,revision,...props});
  }

  const keyFor=target=>typeof target==='string'?target:activity.key(target);
  function locate(target,id) {
    const key=keyFor(target);
    const found=locators.get(key)?.go(id)??false;
    if(found)pendingLocates.get(key)?.get(id)?.finish(true);
    return found;
  }
  locate.command=(target,id)=>locators.get(keyFor(target))?.command(id);
  locate.whenMounted=(target,id,timeoutMs=1500)=>{
    const key=keyFor(target);
    const existing=pendingLocates.get(key)?.get(id);
    if(existing)return existing.promise;
    if(locate(key,id))return Promise.resolve(true);
    if(timeoutMs<=0)return Promise.resolve(false);
    let requests=pendingLocates.get(key);
    if(!requests)pendingLocates.set(key,requests=new Map());
    let resolve;
    const promise=new Promise(done=>{resolve=done});
    const finish=found=>{
      clearTimeout(timer);
      requests.delete(id);
      if(!requests.size)pendingLocates.delete(key);
      resolve(found);
    };
    const timer=setTimeout(()=>finish(false),timeoutMs);
    requests.set(id,{promise,finish});
    return promise;
  };
  return {status:Status,context:Context,chart:Chart,timeline:Timeline,trigger:Trigger,locate};
}
