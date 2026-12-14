import {useState,useLayoutEffect,useRef,useId,type KeyboardEvent} from 'react'
import {md,num,weekday} from './data'
import {useLanguage} from '../language'
import {Empty,tint} from './ui'

const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
function dayLabel(day:string,en:boolean,short=false){
  const label = en ? dayNames[new Date(day+'T12:00:00Z').getUTCDay()] : weekday(day)
  return !en && short ? label.slice(-1) : label
}

type Point={day:string;value:number|null;goal?:number|null;marker?:boolean;info?:string;partial?:boolean}
// Keyboard and pointer selection share the same date index. Missing dates keep their place.
function useGraph(n:number,through?:string,stretch=false) {
  const ref=useRef<HTMLDivElement>(null)
  const [width,set]=useState(400),[index,pick]=useState<number|null>(null)
  const [measuredHeight,resize]=useState(0)
  const pinned=useRef(false)
  useLayoutEffect(()=>{
    const el=ref.current!
    const measure=()=>{
      set(Math.max(100,Math.round(el.clientWidth)))
      if(stretch)resize(el.clientHeight)
    }
    measure()
    const watch=new ResizeObserver(measure);watch.observe(el)
    return ()=>watch.disconnect()
  },[stretch])
  useLayoutEffect(()=>{pinned.current=false;pick(null)},[n,through])
  const clamp=(v:number)=>Math.max(0,Math.min(n-1,v))
  function keyboard(e:KeyboardEvent<HTMLDivElement>){
    if(e.key==='Escape'){pick(null);pinned.current=false}
    if(['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();pick(clamp((index??n-1)+(e.key==='ArrowLeft'?-1:1)));pinned.current=true
    }
  }
  return {ref,width,measuredHeight,index,pick,clamp,keyboard,pinned}
}
function curve(points:[number,number][]){
  return points.map(([x,y],i)=>{
    if(i===0)return 'M'+x+' '+y
    const [a,b]=points[i-1],t=(x-a)*.35
    return 'C'+(a+t)+' '+b+' '+(x-t)+' '+y+' '+x+' '+y
  }).join(' ')
}
type PlotProps={data:Point[];unit:string;color?:string;bars?:boolean;height?:number;compact?:boolean;today?:string;label:string;
  stretch?:boolean;deficitBand?:{min:number;max:number}}
export function Plot({data,unit,color='blue',bars=false,height:preferred=180,compact=false,today,label,stretch=false,deficitBand}:PlotProps){
  const {language}=useLanguage()
  const en=language==='en'
  const {ref,width:w,measuredHeight,index,pick,clamp,keyboard,pinned}=useGraph(data.length,data.at(-1)?.day,stretch)
  const height=stretch&&measuredHeight?measuredHeight:preferred
  const id=useId()
  const valid=data.flatMap(d=>d.value==null?[]:[d.value])
  if(!valid.length){
    const reason=deficitBand ? (en?'Insufficient data · No day has both intake and burn estimates':'数据不足 · 没有同时具备摄入和消耗估算的日期') : null
    return <div ref={ref}><Empty>{reason??(en?'No records for this period.':'这个时段还没有可用记录')}</Empty></div>
  }
  const all=valid.concat(data.flatMap(d=>d.goal==null?[]:[d.goal]))
  // Deficit goals are stored as positive magnitudes. The chart plots intake minus burn.
  if(deficitBand)all.push(-deficitBand.min,-deficitBand.max)
  const hi=Math.max(...all,...(bars?[0]:[])),lo=Math.min(...all,...(bars?[0]:[]))
  const diff=Math.max(unit==='kg'?1:4,hi-lo)
  const step=bars?Math.max(100,Math.ceil(diff/500)*100):unit==='kg'?Math.ceil(diff*1.15/4*5)/5:Math.max(1,Math.ceil(diff*1.1/4/(hi>500?100:10))*(hi>500?100:10))
  const min=bars?Math.floor(lo/step)*step:unit==='kg'?Math.floor(((hi+lo)/2-2*step)*10)/10:Math.max(0,Math.floor((hi+lo)/2-2*step))
  const max=bars?Math.ceil(hi/step)*step:min+step*4
  const high=max===min?max+1:max
  const left=compact?8:unit==='kg'?39:bars?55:45, right=10, top=12, base=height-26,inner=w-left-right
  const dx=inner/(bars?data.length:Math.max(1,data.length-1)),x=(i:number)=>left+dx*(i+(bars?.5:0)),y=(v:number)=>top+(high-v)/(high-min)*(base-top)
  const runs=(field:'value'|'goal')=>{
    const groups:[number,number][][]=[]
    data.forEach((p,i)=>{
      const v=p[field]
      if(v==null)return
      if(!i||data[i-1][field]==null)groups.push([])
      groups.at(-1)!.push([x(i),y(v)])
    })
    return groups
  }
  // Keep weighing gaps missing in the data. Connect only the two observed ends,
  // with a single background fill so a missed day never cuts a white stripe.
  const lines=bars?[]:runs('value')
  const weight=unit==='kg'&&!bars
  const weightFill=weight?lines.map((ps,i)=>curve(ps).replace(/^M/,i?'L':'M')).join(' ')+
    ' L'+lines.at(-1)!.at(-1)![0]+' '+base+' L'+lines[0][0][0]+' '+base+' Z':''
  const count=deficitBand?data.length:Math.min(data.length,Math.max(3,Math.floor(inner/65)+1),7)
  const labels=Array.from({length:count},(_,i)=>Math.round(i*(data.length-1)/Math.max(1,count-1)))
  const ticks=bars?Array.from({length:Math.round((high-min)/step)+1},(_,i)=>min+step*i):Array.from({length:5},(_,i)=>min+step*i)
  const selected=index===null?null:data[index]
  const descr=(d:Point)=>d.info??(d.value==null?(en?'No record':'未记录'):num(d.value,unit==='kcal'?0:1)+' '+unit)
  const position=(e:{clientX:number})=>clamp(Math.round((e.clientX-ref.current!.getBoundingClientRect().left-left)/dx-(bars?.5:0)))
  return <div className="graph" ref={ref} tabIndex={0} role="slider" aria-label={label} aria-valuemin={1} aria-valuemax={data.length} aria-valuenow={(index??data.length-1)+1}
    aria-valuetext={md((selected??data.at(-1)!).day)+' '+descr(selected??data.at(-1)!)} style={tint(color)}
    onKeyDown={keyboard} onBlur={()=>{pick(null);pinned.current=false}}
    onPointerMove={e=>{if(e.pointerType!=='mouse'||!pinned.current)pick(position(e))}} onPointerLeave={()=>{if(!pinned.current)pick(null)}}
    onClick={e=>{const i=position(e);pinned.current=!(pinned.current&&index===i);pick(pinned.current?i:null)}}>
    <svg width="100%" height={height} viewBox={'0 0 '+w+' '+height} aria-hidden>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop stopColor="var(--tint)" stopOpacity=".22"/><stop offset="1" stopColor="var(--tint)" stopOpacity=".008"/></linearGradient></defs>
      {ticks.map(t=><g key={t}><path d={'M'+left+' '+y(t)+'h'+inner} stroke={bars&&t===0?'var(--sub)':'var(--line)'} strokeDasharray={bars&&t===0?'':'3 4'}/>{!compact&&<text x={left-9} y={y(t)+4} textAnchor="end">{unit==='kg'?t.toFixed(1):num(t)}</text>}</g>)}
      {labels.map((i,j)=><text key={i} x={x(i)} y={height-3} textAnchor={deficitBand?'middle':!j?'start':j===labels.length-1?'end':'middle'}>{deficitBand?dayLabel(data[i].day,en):md(data[i].day)}</text>)}
      {deficitBand&&<rect className="goalBand" x={left} y={y(-deficitBand.min)} width={inner} height={y(-deficitBand.max)-y(-deficitBand.min)} fill="var(--teal)" opacity=".12"/>}
      {bars?data.map((p,i)=>{
        if(p.value==null)return null
        const width=deficitBand?Math.min(32,dx*.56):dx*.64
        const zero=y(0)
        if(p.value===0)return <path key={i} d={'M'+(x(i)-width/2)+' '+zero+'h'+width} stroke="var(--sub)" strokeWidth="2"/>
        const barHeight=Math.max(4,Math.abs(zero-y(p.value)))
        return <rect key={i} rx={Math.min(4,dx*.18,barHeight/2)} x={x(i)-width/2} y={p.value>0?zero-barHeight:zero} width={width} height={barHeight} fill={p.value>0?'var(--orange)':deficitBand?'var(--blue)':'var(--teal)'} opacity={p.partial ? .34 : p.day===today ? .55 : .85}/>
      }):<>
      {weight&&<path className="weightArea" d={weightFill} fill={'url(#'+id+')'}/>}
      {lines.map((ps,i)=><g key={i}>
        {!weight&&<path d={curve(ps)+' L'+ps.at(-1)![0]+' '+base+'L'+ps[0][0]+' '+base+'Z'} fill={'url(#'+id+')'}/>}
        {weight&&i>0&&<path className="weightGap" d={'M'+lines[i-1].at(-1)!.join(' ')+' L'+ps[0].join(' ')} fill="none" stroke="var(--tint)" strokeOpacity=".65" strokeWidth="2" strokeDasharray="4 4"/>}
        <path d={curve(ps)} strokeWidth="2.6" stroke="var(--tint)" fill="none" strokeLinejoin="round" strokeLinecap="round"/>
      </g>)}
      {runs('goal').map((ps,i)=><path key={i} d={curve(ps)} strokeWidth="1.6" stroke="var(--sub)" strokeDasharray="5 4" fill="none"/>)}</>}
      {data.map((p,i)=>p.value==null?null:p.marker?<circle key={i} cx={x(i)} cy={y(p.value)} r="5.5" stroke="var(--card)" strokeWidth="1.5" fill="var(--coral)"/>:
       !bars&&(data.length<=8||i===data.length-1||data[i-1]?.value==null||!data[i+1]?.value)?<circle key={i} cx={x(i)} cy={y(p.value)} r={i===data.length-1?5:3.5} stroke={p.day===today?'var(--tint)':'var(--card)'} strokeWidth={p.day===today?2.4:1.6} fill={p.day===today?'var(--card)':'var(--tint)'}/>:null)}
      {deficitBand&&[deficitBand.min,deficitBand.max].map((v,i)=><path key={'target'+i} d={'M'+left+' '+y(-v)+'h'+inner} stroke="var(--teal)" strokeDasharray="4 4"/>)}
      {selected&&index!==null&&<g><path d={'M'+x(index)+' '+top+'V'+base} stroke="var(--sub)" strokeDasharray="3 3"/>{selected.value!==null&&<circle cx={x(index)} cy={y(selected.value)} r={5.5} stroke="var(--card)" strokeWidth="2" fill="var(--tint)"/>}</g>}
    </svg>
    {selected&&index!==null&&<div className="tooltip" style={{left:Math.min(w-91,Math.max(91,x(index)))}}><b>{md(selected.day)} {dayLabel(selected.day,en)} {selected.day===today?(en?'· In progress':'· 进行中'):''}</b><br/>{descr(selected)}{selected.goal!=null&&selected.value!=null?<><br/>{en?'Target':'目标'} {num(selected.goal)} · {en?'Diff.':'差值'} {num(selected.value-selected.goal,1)}</>:null}</div>}
  </div>
}
type Stack={day:string;parts:{color:string;v:number;label:string}[];info:string;duration?:string}
export function Stacks({items,height=96,label,goal}:{items:Stack[];height?:number;label:string;goal?:number}){
  const {language}=useLanguage()
  const en=language==='en'
  const [index,pick]=useState<number|null>(null)
  useLayoutEffect(()=>pick(null),[items.length,items.at(-1)?.day])
  const max=Math.max(...items.map(d=>d.parts.reduce((s,p)=>s+p.v,0)),goal??0,1)*1.045
  const extra=items.some(d=>d.duration)?18:0
  return <div className="stacks" aria-label={label} style={{height:height+24+extra,paddingTop:extra}} onMouseLeave={()=>pick(null)}>
    {goal!=null&&<i className="goal" style={{bottom:24+height*goal/max}}/>}
    {items.map((d,i)=><button type="button" key={d.day} onPointerEnter={()=>pick(i)} onFocus={()=>pick(i)} onBlur={()=>pick(null)} onClick={()=>pick(i)}
       aria-label={md(d.day)+' '+d.info} className={index===i?'lit':''}>
      {d.duration&&<span aria-hidden className="stackTime" style={{bottom:26+height*d.parts.reduce((s,p)=>s+p.v,0)/max}}>{d.duration}</span>}
      <span className="column" style={{height,width:items.length>7?'73%':'46%'}}>
        {d.parts.map((p,k)=><i key={k} style={{height:p.v/max*100+'%',background:'var(--'+p.color+')'}}/>)}
      </span><small>{items.length===7?dayLabel(d.day,en,true):i%Math.ceil(items.length/5)===0?md(d.day):''}</small>
    </button>)}
    {index!=null&&items[index]&&<div className="tooltip" style={{left:'clamp(90px,'+((index+.5)/items.length*100)+'%,100% - 90px)'}}><b>{md(items[index].day)} · {items[index].info}</b>{items[index].parts.length>1&&items[index].parts.map(p=><div key={p.label}>{p.label} {num(p.v)} {en?'min':'分'}</div>)}</div>}
  </div>
}
