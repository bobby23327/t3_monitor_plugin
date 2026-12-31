const num=Number.isFinite;
const dash='—';
const pc=n=>num(n)?n.toFixed(1)+'%':dash;
const count=n=>num(n)?n<10000?String(n):(n/1000).toFixed(1)+'k':dash;
const rate=n=>num(n)?n.toFixed(1):dash;
const generating=a=>a.active&&!['waiting','pending','queued'].includes(a.status);
const strip={display:'flex',alignItems:'center',gap:'12px',minWidth:0,overflowX:'auto',scrollbarWidth:'none',whiteSpace:'nowrap',fontSize:'11px',lineHeight:'22px',fontVariantNumeric:'tabular-nums'};
const speedHint='最近 1 秒的输出速度';
const timeLabel=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format;
function reportHint(r){
  if(!r) return '等待 Codex 上报输出量和可用的请求区间';
  return timeLabel(r.from)+' – '+timeLabel(r.at)+'\n'+r.output+' 个输出 Token（含 '+r.reasoning+' 个推理 Token）'+
    '\n有效用时 '+(r.ms/1000).toFixed(3)+' 秒，已扣除 '+(r.waitMs/1000).toFixed(3)+' 秒等待、工具或结束后的时间'+
    '\n按用量上报时间计算，可能包含首字和网络延迟';
}
const numberStyle={color:'var(--foreground)',fontWeight:500};
export function createMetrics({React,monitor,seconds},widgets) {
  const {createElement:h,useState,useEffect,useRef,useMemo,useSyncExternalStore}=React;
  function useStore(target) {
    return useMemo(()=>monitor(target),[target.environmentId,target.threadId]);
  }
  function fixed(value,width='6ch',fontWeight=numberStyle.fontWeight) {
    return h('span',{style:{...numberStyle,fontWeight,display:'inline-block',inlineSize:width,textAlign:'right',
      overflow:'hidden',textOverflow:'ellipsis',verticalAlign:'bottom'}},value);
  }
  function metric(key,label,value,title) {
    return h('span',{key,title,style:{whiteSpace:'nowrap'}},label+' ',fixed(value));
  }
  function values(m,compact,arrow) {
    const estimated=!num(m.rate)&&num(m.thinkingRate);
    const hint=m.held?timeLabel(m.held.at):
      estimated?'上次上报的推理 Token 数 ÷ 有效秒数\n'+reportHint(m.reported):speedHint;
    return [
      !compact&&h('span',{key:'status'},arrow,m.label),
      h('span',{key:'speed',title:hint,'data-t3-held':m.held?'true':undefined,'data-t3-tps':'',
        style:{...numberStyle,fontWeight:600}},'TPS ',fixed(rate(m.effectiveRate),'9ch',600)),
      h('span',{key:'reported','data-t3-reported':'',title:reportHint(m.reported)},'上报 TPS ',
        fixed(rate(m.reported?.rate),'9ch')),
      metric('first','首字',m.first,'从发出请求到首段可见回复，≈ 表示按消息时间估算'),
      metric('cache','缓存',pc(m.cache),m.scope+'的缓存读取量占输入量的比例'),
      h('span',{key:'tokens',style:{display:'inline-flex',gap:10}},
        metric('input','↑',count(m.input),m.scope+'输入 Token'),
        metric('output','↓',count(m.output),m.scope+'输出 Token')),
      h('span',{key:'time',title:'整轮耗时'},fixed(seconds(m.elapsed),'8ch'))
    ];
  }
  function UsageRow({name,card,m}) {
    return h('div',{style:{...strip,padding:card?'0 10px 3px 16px':'1px 0',gap:card?8:12},
      className:'text-muted-foreground',title:name},
      !card&&h('span',{style:{minWidth:75,maxWidth:140,overflow:'hidden',textOverflow:'ellipsis'}},name),
      ...(m?values(m,card):['暂无用量']));
  }
  const Child=React.memo(function Child({target,name,card,hidden,updateRate,onSettled}) {
    const store=useStore(target);
    const readRate=useMemo(()=>()=>{
      const m=store.get()?.info;
      return m?.active?m.effectiveRate??undefined:undefined;
    },[store]);
    // The folded strip keeps its sum live through a scalar subscription.
    const value=useSyncExternalStore(store.subscribe,hidden?readRate:store.get);
    const snapshot=hidden?null:value, m=snapshot?.info;
    const liveRate=hidden?value:m?.active?m.effectiveRate??undefined:undefined;
    const id=target.environmentId+':'+target.threadId;
    useEffect(()=>{
      updateRate?.(id,liveRate);
    },[id,updateRate,liveRate]);
    useEffect(()=>()=>updateRate?.(id,undefined),[id,updateRate]);
    useEffect(()=>{
      if(!onSettled||!snapshot?.thread||m?.active)return;
      if(!m){onSettled(null);return}
      // Keep just the displayed fields. Unmount the observer after settlement.
      const {label,reported,first,cache,scope,input,output,elapsed}=m;
      onSettled({label,reported,first,cache,scope,input,output,elapsed});
    },[snapshot,m,onSettled]);
    return hidden?null:h(UsageRow,{name,card,m});
  });
  const History=React.memo(function History({target,name,card}) {
    const [show,setShow]=useState(false);
    const [summary,save]=useState();
    if(summary!==undefined)return h(UsageRow,{name,card,m:summary});
    if(show)return h(Child,{target,name,card,onSettled:save});
    return h('button',{type:'button',className:'text-muted-foreground',title:name,
      'data-t3-load-usage':'',style:{...strip,fontSize:card?10:11,paddingLeft:card?16:0,cursor:'pointer'},
      onClick:()=>setShow(true)},
      !card&&h('span',{style:{minWidth:75,maxWidth:140,overflow:'hidden',textOverflow:'ellipsis'}},name),
      '查看用量 ›');
  });
  function Panel({target}) {
    const store=useStore(target);
    const m=useSyncExternalStore(store.subscribe,store.get)?.info;
    const [open,setOpen]=useState(false);
    const rates=useRef(new Map());
    const {children,running}=useMemo(()=>({children:m?.workers.filter(a=>a.target)??[],
      running:m?.workers.filter(generating).length??0}),[m?.workers]);
    const [rateVersion,refresh]=useState(0);
    const show=React.useCallback(()=>setOpen(true),[]);
    const updateRate=React.useCallback((id,value)=>{
      const old=rates.current.get(id);
      if(value===old)return;
      if(value==null) rates.current.delete(id);
      else rates.current.set(id,value);
      refresh(n=>n+1);
    },[]);
    const rows=useMemo(()=>children.map(a=>generating(a)?
      h(Child,{target:a.target,name:a.name,updateRate,hidden:!open,key:a.key}):
      open&&h(History,{target:a.target,name:a.name,key:JSON.stringify([m.id,a.key,a.signature,a.start,a.end])})),
      [children,open,updateRate,m?.id]);
    const childRate=useMemo(()=>children.reduce((sum,a)=>generating(a)?
      sum+(rates.current.get(a.target.environmentId+':'+a.target.threadId)??0):sum,0),[children,rateVersion]);
    if(!m) return null;
    const total=(m.effectiveRate??0)+childRate;
    return h('section',{'data-t3-metrics':'tps',className:'text-muted-foreground bg-background',
      style:{margin:'0 2px 5px',padding:'2px 9px',border:'1px solid var(--border)',borderRadius:10}},
      h('div',{style:{display:'flex',alignItems:'center',gap:8}},
      h('button',{type:'button','aria-expanded':open,onClick:()=>setOpen(v=>!v),
        style:{...strip,flex:1,cursor:'pointer',textAlign:'left',flexWrap:'wrap',gap:'0 14px',justifyContent:'space-between'}},
        ...values(running&&!m.active&&m.label==='已完成'?{...m,label:'子任务运行中'}:m,false,
          h('span',{style:{marginRight:6,color:m.active||running?'var(--success-foreground,var(--foreground))':'inherit'}},open?'▾':'▸')),
      m.workers.length>0&&h('span',{title:'运行中 / 本轮子 Agent。Σ 为本会话与直接子 Agent 的速度总和'},'Agents '+running+'/'+m.workers.length+(running&&total>0?'  Σ '+rate(total):''))),
      h(widgets.warning,{target,workers:m.workers,onClick:show}),
      h(widgets.trigger,{target})),
      open&&h('div',{'data-t3-details':'',style:{...strip,display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 110px),1fr))',gap:'0 12px',padding:'3px 0 2px',borderTop:'1px solid var(--border)'}},
        metric('reasoning','推理',count(m.reasoning),m.scope+'推理 Token'),
        metric('cached','缓存读取',count(m.cached),m.scope+'缓存读取 Token'),
        metric('context','上下文',pc(m.context),'上下文窗口占用率'),
        metric('tools','工具耗时',seconds(m.tool),'并行调用的重叠时间只计一次')),
      open&&h(widgets.chart,{data:m.chart,inline:true}),
      open&&h(widgets.work,{target,inline:true}),
      h('div',{hidden:!open,style:{maxHeight:'22vh',overflowY:'auto'}},rows));
  }
  return function Metrics(props) {
    if(!props.card) return h(Panel,props);
    return h(props.active?Child:History,{...props,name:'子 Agent',key:JSON.stringify([props.target.environmentId,props.target.threadId])});
  };
}
