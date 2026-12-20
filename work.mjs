const tone={
  dim:'var(--muted-foreground)',normal:'var(--foreground)',live:'var(--info-foreground,#548df1)',
  good:'var(--success-foreground,#21b485)',bad:'var(--destructive,#e75959)',wait:'var(--warning-foreground,#d69522)'
};
const line={display:'flex',alignItems:'center',gap:6,minWidth:0};
const between={...line,justifyContent:'space-between'};
const action={background:'transparent',border:0,color:'inherit',padding:0,font:'inherit',cursor:'pointer',textAlign:'left'};
const heading={...between,fontSize:12,color:tone.normal,fontWeight:550,width:'100%',minHeight:22};
const truncate={overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',minWidth:0};
const labels={build:'构建',test:'测试',lint:'静态检查'};
const checkLabels={unchecked:'未运行',running:'运行中',passed:'通过',failed:'失败',stale:'待复验',
  unknown:'结果未知',stopped:'已中断'};
const agentLabels={pending:'待启动',queued:'排队',running:'执行中',waiting:'等待',completed:'完成',
  failed:'失败',interrupted:'中断',cancelled:'取消',idle:'空闲'};
const tint=s=>({passed:tone.good,completed:tone.good,failed:tone.bad,stale:tone.wait,waiting:tone.wait,
  queued:tone.wait,running:tone.live})[s]??tone.dim;
function duration(ms){
  if(!Number.isFinite(ms))return '—';
  const s=Math.max(0,Math.floor(ms/1000));
  if(s<60)return s===0&&ms>0?'<1s':s+'s';
  if(s<3600)return Math.floor(s/60)+'m '+s%60+'s';
  return Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m';
}
const timeLabel=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format;
const clock=at=>Number.isFinite(at)?timeLabel(at):'—';
const bandColor=(span,worker)=>span.kind==='exec'?worker.status==='waiting'?tone.live:tint(worker.status):tone.wait;

export function createWork({React,monitor,conflicts,activity,gantt},locate) {
  const {createElement:h,useState,useMemo,useSyncExternalStore}=React;
  function useWarnings(target,workers){
    const list=useSyncExternalStore(conflicts.listenAll,conflicts.all);
    return useMemo(()=>{
      if(!list.length)return list;
      const keys=new Set([activity.key(target)]);
      for(const w of workers)if(w.target)keys.add(activity.key(w.target));
      return list.filter(file=>file.owners.some(owner=>keys.has(owner.key)));
    },[list,target.environmentId,target.threadId,workers]);
  }

  function Warning({target,workers,onClick}){
    const alerts=useWarnings(target,workers);
    if(!alerts.length)return null;
    return h('button',{type:'button',onClick,'aria-label':'查看同文件预警',
      title:alerts.map(a=>a.path+' · '+a.owners.map(o=>o.title).join(' / ')).join('\n'),
      style:{...action,whiteSpace:'nowrap',fontWeight:600,color:tone.bad,fontSize:11}},'⚠ 同文件 '+alerts.length);
  }
  function Alerts({alerts}){
    return h('div',{'data-t3-conflicts':alerts.length,role:'status',
        style:{borderRadius:7,background:'color-mix(in srgb,var(--warning-foreground) 8%,transparent)',padding:'6px 8px'}},
      h('div',{style:{...heading,color:tone.wait}},'同文件预警',h('span',null,alerts.length+' 个文件')),
      h('div',{style:{maxHeight:128,overflowY:'auto',scrollbarWidth:'thin'}},
        alerts.map(a=>h('div',{key:a.path,title:a.path,style:{padding:'4px 0',overflowWrap:'anywhere'}},
          h('div',{style:{color:tone.normal,fontFamily:'var(--font-mono,monospace)'}},a.name),
          h('div',null,a.owners.map(o=>o.title).join(' / '))))));
  }

  const Review=React.memo(function Review({review,target}){
    const [open,setOpen]=useState(true);
    const [hint,setHint]=useState('');
    if(!review?.status)return null;
    const rows=Object.keys(labels).flatMap(kind=>{
      const row=review.rows.find(r=>r.kind===kind);
      return row?[row]:review.edit&&kind!=='lint'?[{kind,outcome:'unchecked'}]:[];
    });
    const names=review.files.join('\n');
    return h('div',{'data-t3-review':review.status},
      h('button',{type:'button','aria-expanded':open,'aria-label':'本轮验证',onClick:()=>setOpen(!open),
        style:{...action,...heading}},
        h('span',null,open?'▾ ':'▸ ','本轮验证'),
        h('span',{style:{color:tone.dim,fontSize:11,fontWeight:400},title:names},
          review.edit?(review.editing?'正在修改':review.files.length?'改动 '+review.files.length+' 个文件':'有文件改动'):'按命令记录')),
      open&&h('div',{style:{marginTop:3}},
        rows.map(row=>{
          const name=labels[row.kind],result=checkLabels[row.outcome];
          const info=row.command?[row.command,clock(row.start),Number.isFinite(row.code)?'退出码 '+row.code:'',result,'点击定位命令'].filter(Boolean).join('\n'):'本轮未观察到'+name+'命令';
          return h(row.id?'button':'div',{key:row.kind,...row.id?{type:'button',onClick:()=>{
              setHint(locate(target,row.id)?'':'当前记录尚未载入时间轴');
            }}:{},title:info,'data-t3-check':row.kind,
            style:{...row.id?action:{},...line,width:'100%',minHeight:23,fontSize:11}},
            h('span',{style:{width:7,height:7,flexShrink:0,borderRadius:'50%',background:tint(row.outcome)}}),
            h('span',{style:{flex:1,color:tone.normal}},name),
            h('span',{style:{...truncate,color:tone.dim}},row.outcome==='failed'&&Number.isFinite(row.code)?'退出 '+row.code:
              Number.isFinite(row.elapsed)?duration(row.elapsed):''),
            h('span',{style:{color:tint(row.outcome),textAlign:'right',minWidth:45}},result));
        }),
        hint&&h('div',{role:'status'},hint)));
  });

  const Parallel=React.memo(function Parallel({workers,now}){
    const [open,setOpen]=useState(true);
    const [selected,select]=useState(null);
    const chart=useMemo(()=>gantt(workers,now),[workers,now]);
    const current=chart.bars.find(r=>r.key===selected);
    const grid={display:'grid',alignItems:'center',gap:6,gridTemplateColumns:'minmax(42px,30%) minmax(40px,1fr) minmax(39px,auto)'};
    const location=ms=>100*ms/Math.max(1,chart.span)+'%';
    return h('div',{'data-t3-gantt':workers.length},
      h('button',{type:'button','aria-label':'Agent 并行时间','aria-expanded':open,style:{...action,...heading},
        onClick:()=>setOpen(!open)},
        h('span',null,open?'▾ ':'▸ ','Agent 并行'),
        h('span',{style:{fontSize:11,color:tone.dim,fontWeight:400}},chart.peak?'峰值 '+chart.peak+'  ·  '+duration(chart.span):workers.length+' 个任务')),
      open&&h('div',null,
        h('div',{style:{...grid,fontSize:10,lineHeight:'16px',marginTop:2}},
          h('span',null,'任务'),h('span',{style:between},
            h('span',null,chart.first==null?'—':'+0s'),h('span',null,chart.span==null?'—':'+'+duration(chart.span))),
          h('span',{style:{textAlign:'right'}},'耗时')),
        h('div',{style:{maxHeight:155,overflowY:'auto',scrollbarWidth:'thin'}},
          chart.bars.map(worker=>{
            const state=agentLabels[worker.status]??worker.status;
            const description=[worker.name,worker.model,state,clock(worker.start)+' → '+(worker.active?'现在':clock(worker.end)),
              '耗时 '+duration(worker.elapsed),worker.waiting>0?'排队及观测等待 '+duration(worker.waiting):null].filter(Boolean).join('\n');
            return h('button',{key:worker.key,type:'button',title:description,'aria-label':worker.name+' '+state+' '+duration(worker.elapsed),
              'aria-expanded':worker.key===selected,onClick:()=>select(worker.key===selected?null:worker.key),
              style:{...action,...grid,width:'100%',height:25,borderRadius:4,
                background:worker.key===selected?'color-mix(in srgb,var(--foreground) 6%,transparent)':'transparent'}},
              h('span',{style:{...truncate,color:tone.normal}},worker.name),
              h('span',{style:{position:'relative',height:10,borderRadius:3,overflow:'hidden',
                background:'repeating-linear-gradient(90deg,var(--border) 0 1px,transparent 1px 25%),color-mix(in srgb,var(--foreground) 5%,transparent)'}},
                worker.spans.map((span,i)=>h('span',{key:i,'data-t3-span':span.kind,
                  style:{position:'absolute',insetBlock:1,minWidth:1,left:location(span.start-chart.first),width:location(span.end-span.start),
                    background:bandColor(span,worker),opacity:span.kind==='exec'?.92:.8,borderRadius:2}}))),
              h('span',{style:{textAlign:'right',whiteSpace:'nowrap',color:tint(worker.status)}},
                worker.status==='waiting'||worker.status==='failed'||worker.elapsed==null?state:duration(worker.elapsed)));
          })),
        current&&h('div',{style:{padding:'4px 0',overflowWrap:'anywhere'}},
          h('div',{style:{color:tone.normal}},current.name, ' · ',agentLabels[current.status]??current.status),
          h('div',null,clock(current.start),' → ',current.active?'现在':clock(current.end)),
          current.model&&h('div',null,current.model),
          current.waiting>0&&h('div',null,'排队及观测等待 '+duration(current.waiting))),
        h('div',{style:{...line,flexWrap:'wrap',gap:9,fontSize:10,marginTop:4}},
          [['live','执行'],['wait','等待'],['good','完成'],['bad','失败']].map(([color,label])=>
            h('span',{key:color,style:{...line,gap:3}},h('i',{style:{width:7,height:7,borderRadius:2,background:tone[color]}}),label)))));
  });

  function Work({target,inline=false}){
    const store=useMemo(()=>monitor(target),[target.environmentId,target.threadId]);
    const m=useSyncExternalStore(store.subscribe,store.get)?.info;
    const workers=m?.workers??[];
    const alerts=useWarnings(target,workers);
    if(!m||!workers.length&&!m.review.status&&!alerts.length)return null;
    const style={display:'grid',gap:9,gridTemplateColumns:'minmax(0,1fr)',fontSize:11,lineHeight:'17px',
      fontVariantNumeric:'tabular-nums',borderTop:'1px solid var(--border)',color:tone.dim,
      padding:inline?'6px 1px':'9px 1.125rem',...inline?{maxHeight:'26vh',overflowY:'auto'}:{}};
    return h('section',{'data-t3-work':inline?'inline':'details','aria-label':'并行与验证',style},
      alerts.length>0&&h(Alerts,{alerts}),
      workers.length>0&&h(Parallel,{workers,now:m.parallel?m.now:null,key:'agents'+m.id}),
      m.review.status&&h(Review,{review:m.review,target,key:'checks'+m.id}));
  }
  return {work:Work,warning:Warning};
}
