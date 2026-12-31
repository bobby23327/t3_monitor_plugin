// The timeline and chat slots share a module-level external store. This view
// never opens a thread, fetches a model list or starts an animation timer.
const palette=['var(--info,#5998ed)','var(--success,#27ae87)','var(--chart-4,#bd8de9)','var(--chart-3,#d29946)'];
const number=Number.isFinite;
const rate=v=>number(v)?v.toFixed(1):'—';
const localTime=new Intl.DateTimeFormat('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'}).format;
const css=`
[data-t3-overview]{--dim:var(--muted-foreground);--fg:var(--foreground);--mint:var(--success-foreground,var(--foreground));
  --sample:var(--info-foreground,var(--foreground));--wash:color-mix(in srgb,var(--foreground) 6%,transparent);
  box-sizing:border-box;color:var(--fg);font:inherit;font-variant-numeric:tabular-nums;
  flex:0 0 auto;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;overscroll-behavior:contain;
  padding:1px 3px 9px;margin:0 0 10px;border-bottom:1px solid var(--border)}
[data-t3-overview] *{box-sizing:border-box}
[data-t3-overview] button{display:block;text-align:left;background:none;border:0;color:inherit;cursor:pointer;border-radius:5px;padding:3px;font:inherit;max-width:100%}
[data-t3-overview] .gline{display:flex;justify-content:space-between;align-items:center;gap:5px;min-width:0;width:100%}
[data-t3-overview] .gname{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
[data-t3-overview] .ghead{font-weight:600;min-height:23px}
[data-t3-overview] .ghead svg{color:var(--mint);flex:none}
[data-t3-overview] .gdim{font-size:10.5px;font-weight:400;color:var(--dim);white-space:nowrap}
[data-t3-overview] .gvalue{display:flex;width:100%;gap:4px;align-items:baseline;margin-top:3px;white-space:nowrap}
[data-t3-overview] .gvalue strong{font-size:23px;line-height:30px;letter-spacing:-.7px;font-weight:600}
[data-t3-overview] .gnum{display:flex;width:100%;padding:6px 0;margin:6px 0;border-block:1px solid var(--border)}
[data-t3-overview] .gnum button{text-align:center;flex:1;font-size:10.5px;white-space:nowrap;color:var(--dim);line-height:16px;padding:2px 0}
[data-t3-overview] .gnum button+button{border-left:1px solid var(--border)}
[data-t3-overview] .gnum b{display:block;font-size:16px;color:var(--fg);font-weight:550;line-height:20px}
[data-t3-overview] .gmodel{display:block;width:100%;font-size:11px;line-height:17px;padding:5px 3px}
[data-t3-overview] .gdot{width:6px;height:6px;flex:none;background:var(--tint);border-radius:50%}
[data-t3-overview] .gtrack{height:3px;background:var(--wash);margin-top:4px;border-radius:3px;overflow:hidden;display:block}
[data-t3-overview] .gtrack i{background:var(--tint);display:block;height:100%}
[data-t3-overview] .gitem{border-top:1px solid var(--border);padding:5px 2px;line-height:17px;font-size:11px}
[data-t3-overview] .gfilters{display:flex;gap:2px;margin:5px 0;font-size:10.5px}
[data-t3-overview] .gfilters button{flex:1;text-align:center;white-space:nowrap;padding:2px}
[data-t3-overview] .gfilters [aria-pressed=true]{background:var(--wash)}
[data-t3-overview] .glist{max-height:202px;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin}
[data-t3-overview] .gvalue strong,[data-t3-overview] .gmodel b{white-space:nowrap}
[data-t3-overview] .gitem .gline{gap:2px}
[data-t3-overview] .grate{flex:none;width:9ch;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-t3-overview] .gdetail{font-size:10.5px;color:var(--dim);overflow-wrap:anywhere;padding:1px 3px}
[data-t3-overview][data-density=compact], [data-t3-overview][data-density=tight]{margin-bottom:4px;padding-bottom:4px}
[data-t3-overview][data-density=tight]{margin:4px 0 0;padding:0 3px;border-top:1px solid var(--border);border-bottom:0}
[data-t3-overview]:not([data-density=normal]) .glist{max-height:none}
`;

function summarizeRates(rows){
  let total=0,measured=0,children=0;
  for(const row of rows){
    if(row.child)children++;
    if(number(row.rate)){
      total+=row.rate;
      measured++;
    }
  }
  return {total,measured,children};
}

export function createOverview({React,dashboard}){
  const {createElement:h,useState,useMemo,useCallback,useSyncExternalStore}=React;
  const dim=(v,title)=>h('span',{className:'gdim',title},v);
  const name=v=>h('span',{className:'gname',title:v},v);
  const line=(...children)=>h('span',{className:'gline'},...children);
  const icon=h('svg',{width:15,height:15,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.8,
    strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:'M1 10h4l3-7 4 14 3-7h4'}));

  const Trend=React.memo(function Trend({points}){
    const last=points.at(-1);
    if(!last)return null;
    let peak=null,second=null;
    for(const p of points){
      if(!number(p.rate))continue;
      if(peak==null||p.rate>peak){second=peak;peak=p.rate}
      else if(second==null||p.rate>second)second=p.rate;
    }
    // Give the ordinary samples most of the plot when one reading dominates.
    const compressed=second>0&&peak>4*second;
    const scale=r=>{
      if(!compressed)return r/Math.max(peak,1);
      return r<=second ? .85*r/second : 1-.15*second/r;
    };
    const x=p=>202-(last.second-p.second)*3.35;
    const y=p=>+(32-28*scale(p.rate)).toFixed(1);
    const coord=p=>x(p).toFixed(1)+' '+y(p);
    let path='',dashed='',dots='',prev;
    for(let i=0;i<points.length;i++){
      const p=points[i];
      if(!number(p.rate)){prev=null;continue}
      if(prev&&prev.second===p.second-1){
        const segment='M'+coord(prev)+'L'+coord(p);
        if(prev.held||p.held||prev.partial||p.partial)dashed+=segment;
        else path+=segment;
      }else if(!number(points[i+1]?.rate)||points[i+1].second!==p.second+1){
        dots+='M'+coord(p)+'h0.1';
      }
      prev=p;
    }
    const peakText='峰值 '+rate(peak);
    return h('div',{className:'gtrend',title:'近 60 秒 TPS · 虚线表示采样不完整'+
      (compressed?' · 尖峰采用压缩刻度，'+peakText+' TPS':'')},
      h('svg',{width:'100%',height:35,viewBox:'0 0 206 36',preserveAspectRatio:'none',style:{display:'block'},'aria-hidden':true},
        h('path',{d:'M3 32H202 M3 17H202',stroke:'var(--border)',strokeDasharray:'2 3'}),
        path&&h('path',{d:path,fill:'none',stroke:'var(--mint)',strokeWidth:1.7,strokeLinecap:'round'}),
        dashed&&h('path',{'data-t3-held-line':'',d:dashed,fill:'none',stroke:'var(--sample)',strokeWidth:1.7,strokeDasharray:'2 1.4'}),
        dots&&h('path',{d:dots,stroke:'var(--mint)',strokeWidth:2.6,strokeLinecap:'round'}),
        prev&&h('circle',{cx:x(prev),cy:y(prev),r:2.5,fill:'var(--mint)'}),
        compressed&&points.filter(p=>p.rate===peak).map(p=>
          h('circle',{key:p.second,cx:x(p),cy:y(p),r:2.5,fill:'var(--sample)','data-t3-trend-peak':peak}))),
      line(dim('近 60 秒'),dim(peakText)));
  });

  const DetailRow=React.memo(function DetailRow({row:r,modelDetail,open,toggle}){
    return h('div',{className:'gitem'},
      h('button',{'aria-expanded':open,onClick:()=>toggle(r.key),style:{width:'100%'}},
        line(name(r.title),h('span',{className:'grate',title:rate(r.rate),style:{color:number(r.rate)?'var(--mint)':'var(--dim)'}},rate(r.rate))),
        line(dim((r.child?'子任务':'会话')+' · '+r.phase),!modelDetail&&name(r.model))),
      modelDetail&&h('div',{className:'gdetail',title:'整体上报速度含推理和可见输出，不与实时速度相加'},
        r.reported?'上报 '+rate(r.reported.rate)+' · '+localTime(r.reported.at):'上报 —'),
      open&&h('div',{className:'gdetail'},r.title,
        r.parent&&h('div',null,'所属会话 · '+r.parent),
        r.project&&h('div',null,'项目 · '+r.project),
        h('div',null,[r.model,r.effort].filter(Boolean).join(' · '))));
  });

  function Details({data,group,mode,choose,back}){
    const [opened,setOpened]=useState(null);
    const all=group?.rows??data.rows;
    const rows=useMemo(()=>mode==='all'?all:all.filter(r=>mode==='agents'?r.child:mode==='threads'?!r.child:r.output),[all,mode]);
    const [limit,setLimit]=useState(24);
    const {measured,total}=useMemo(()=>summarizeRates(rows),[rows]);
    const toggle=useCallback(key=>setOpened(v=>v===key?null:key),[]);
    return h('div',{'data-t3-local-detail':group?.model??'all'},
      h('button',{className:'gline ghead',onClick:back,'aria-label':'返回本机总览'},'‹',name(group?.model??'全部模型'),dim(rows.length+' 项')),
      h('div',{className:'gfilters'},[['all','全部'],['threads','会话'],['agents','子任务'],['output','输出']].map(([k,label])=>
        h('button',{key:k,'aria-pressed':mode===k,onClick:()=>{choose(k);setLimit(24)}},label))),
      line(dim('合计'),h('b',null,measured>0?rate(total)+' TPS':'—')),
      h('div',{className:'glist',key:mode},
        rows.slice(0,limit).map(r=>h(DetailRow,{key:r.key,row:r,modelDetail:!!group,open:opened===r.key,toggle})),
        !rows.length&&h('div',{className:'gdetail'},'暂无符合条件的任务'),
        rows.length>limit&&h('button',{onClick:()=>setLimit(n=>n+24)},'显示更多')));
  }

  const ModelRow=React.memo(function ModelRow({model,select,count,childCount,total,share,tint}){
    return h('button',{className:'gmodel','data-t3-model':model,style:{'--tint':tint},onClick:()=>select(model),
      title:model+' · '+(count-childCount)+' 个主会话 · '+childCount+' 个子任务 · 占已测速度 '+share.toFixed(1)+'%'},
      line(h('i',{className:'gdot'}),name(model),dim('×'+count),
        h('span',{style:{flex:1}}),h('b',{className:'grate',title:rate(total)},rate(total)),dim('›')),
      h('span',{className:'gtrack'},h('i',{style:{width:share+'%'}})));
  });

  // The timeline slot is keyed by thread. Keep only global view preferences
  // in the shared component factory; never reuse the previous thread's data.
  const saved={fold:false,tightFold:true,selection:null,mode:'all',more:false};
  return React.memo(function Overview({density='normal',maxHeight}){
    const data=useSyncExternalStore(dashboard.subscribe,dashboard.get);
    const recent=!data&&dashboard.recent();
    const [fold,setFold]=useState(saved.fold),[selection,select]=useState(saved.selection),[mode,choose]=useState(saved.mode);
    const [tightFold,setTightFold]=useState(saved.tightFold);
    const [more,expand]=useState(saved.more);
    React.useLayoutEffect(()=>{Object.assign(saved,{fold,tightFold,selection,mode,more})},[fold,tightFold,selection,mode,more]);
    const collapsed=density==='tight'?tightFold:fold;
    const open=useCallback((model,kind='all')=>{select({model});choose(kind)},[]);
    const back=useCallback(()=>select(null),[]);
    const group=selection?.model&&data?.groups.find(g=>g.model===selection.model);
    const detail=selection&&(!selection.model||group);
    const value=data?rate(data.rate):'—';
    const idle=data&&!data.rows.length;
    return h('section',{'data-t3-overview':'','data-density':density,'aria-label':'本机总览',style:{maxHeight}},
      h('style',null,css),
      h('button',{className:'gline ghead','aria-expanded':!collapsed,'aria-label':'切换本机总览',
        onClick:()=> (density==='tight'?setTightFold:setFold)(v=>!v)},
        icon,name('本机总览'),h('span',{style:{flex:1}}),
        dim(collapsed||idle?(value==='—'?value:value+' TPS'):!data?'连接中':''),dim(collapsed?'▸':'▾')),
      !collapsed&&density==='normal'&&recent&&Date.now()/1000-recent.second<60&&h(Trend,{points:recent.points}),
      !collapsed&&data&&!idle&&h(React.Fragment,null,
        h('button',{className:'gvalue',onClick:()=>detail?select(null):open(null),
          title:'查看活跃任务明细'},
          h('strong',{'data-t3-local-rate':''},value),dim('TPS')),
        detail?h(Details,{key:group?.model??'all',data,group,mode,choose,back}):
        h(React.Fragment,null,
          density==='normal'&&h(Trend,{points:data.points}),
          h('div',{className:'gnum'},[['threads','主会话'],['agents','子 Agent'],['output','输出中']].map(([k,label])=>
            h('button',{key:k,onClick:()=>open(null,k),'data-t3-count':k},h('b',null,data[k]),label))),
          h('div',{style:{maxHeight:more?178:undefined,overflowY:more?'auto':undefined,scrollbarWidth:'thin'}},
            data.groups.slice(0,more?undefined:3).map((g,i)=>{
              const {measured,total,children}=summarizeRates(g.rows);
              const share=data.rate?100*total/data.rate:0;
              return h(ModelRow,{key:g.model,model:g.model,select:open,count:g.rows.length,childCount:children,
                total:measured>0?total:null,share,tint:palette[i%palette.length]});
            })),
          data.groups.length>3&&h('button',{className:'gdim',onClick:()=>expand(!more)},more?'收起模型':'全部 '+data.groups.length+' 个模型 ›'))));
  });
}
