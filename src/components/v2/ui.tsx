import {createContext,useContext,type ReactNode,type CSSProperties} from 'react'
import {type Result} from './analysis'
import {useLanguage} from '../language'
import type {Meal,FoodDraft} from '../../lib/model'
import type {Macro} from '../../lib/nutrition'
import type {Hunger} from '../../lib/daily-advice'

// Lightweight local stroke icons. All controls have text equivalents.
const paths={
 home:'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
 food:'M3 3v6a4 4 0 0 0 8 0V3 M7 3v18 M20 21V3q-5 3-5 11h5',
 sleep:'M20.9 14.5A9.5 9.5 0 0 1 9.5 3.1 9.35 9.35 0 1 0 20.9 14.5Z',
 training:'M3 10v4M21 10v4M5 7q0-1 1-1h1q1 0 1 1v10q0 1-1 1H6q-1 0-1-1zM16 7q0-1 1-1h1q1 0 1 1v10q0 1-1 1h-1q-1 0-1-1zM8 12h8',
 progress:'M3 4v16h18M6 14l4-5 4 3 6-7M16 5h4v4',
 calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4M17 3v4M3 10h18M7 14h.1M12 14h.1M17 14h.1M7 17.5h.1M12 17.5h.1',
 settings:'M9.7 2h4.6l.6 2.7 2 .95 2.6-.92 2.1 3.7-2 1.92.06 2.6 2.02 1.85-2.2 3.9-2.6-.75-2.06 1.18-.59 2.45H9.77l-.65-2.5-2.1-1.18-2.62.78-2.18-3.8 2.12-1.9v-2.52L2.2 8.55 4.4 4.7l2.65.96 2.04-1.02zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
 back:'M14.5 5.5 8 12l6.5 6.5',next:'m9.5 5.5 6.5 6.5-6.5 6.5',down:'m6 9 6 6 6-6',add:'M5 12h14M12 5v14',close:'m6 6 12 12M6 18 18 6',check:'M4 12l5 5L20 6',
 flame:'M11.2 1.6c1 5-4.5 6.4-3.3 11.1-1.4-.4-2.2-2.1-2.4-3.8C-1 17 5.9 22.6 11.7 22c-3-1.6-3-5.3.8-8.6-.3 2.7 5.4 4.3 1.3 8.6C26.1 18.4 19.8 6.3 11.2 1.6Z',
 weight:'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM7.5 8a7.2 7.2 0 0 1 9 0M12 11l2-3',
 steps:'M5 13C1 5 5 1 8 3c2.1 1.4 1.8 5.3 1.2 9.2ZM5.3 15l4.5-.7.5 2.1c.4 3.3-4.4 4.4-4.9.9ZM14.6 15.2C12.9 8.6 14.8 4 18.1 5c3.6 1 3.1 7 1 11.1ZM14 17.1l4.7.9-.6 2c-.8 3.3-5.3 2.2-4.6-1.2Z',
 idea:'M10.5 4.4q.9 8.1 8.6 8.9-7.7.8-8.6 8.6Q9.6 14 2 13.3q7.6-.8 8.5-8.9ZM19 2v6m-3-3h6',
 sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1.5V4m0 16v2.5M1.5 12H4m16 0h2.5M4.5 4.5 6.3 6.3M18 18l1.5 1.5M4.5 19.5 6.3 17.7M18 6l1.5-1.5',
 edit:'m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1ZM14 6l4 4',
 ball:'M21.7 12A9.7 9.7 0 1 1 2.3 12a9.7 9.7 0 1 1 19.4 0ZM5.2 5.2l13.6 13.6M18.8 5.2 5.2 18.8M12 2.4a9.4 9.4 0 0 1-9.6 9.7M12 21.6a9.4 9.4 0 0 1 9.6-9.7',
 heart:'M12 21 4 13C-3 5 7 0 12 6c5-6 15-1 8 7z',
 clock:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0M12 6v6l4 2',
 info:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0M12 11v5m0-9v.2',
 pulse:'M1.5 12h5l3-8 5 16 3-8h5',
 minus:'M5 12h14',trash:'M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7',
 target:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0M13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
 water:'M12 2q-7.2 9-7.2 12.2a7.2 7.2 0 0 0 14.4 0Q19.2 11 12 2Z',
 lock:'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5ZM12 14v3',
 user:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 8 0 0 1 16 0Z',
 refresh:'M20 10a8 8 0 1 0 0 5M20 4v6h-6',search:'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0M16 16l5 5',
 balance:'M3 12h18M5 8V4m5 4V2m5 14v6m5-6v3',
 list:'M9 6h12M9 12h12M9 18h12M3 6h.4M3 12h.4M3 18h.4'
}
export type Icon=keyof typeof paths
export function I({name,size=20,fill=false}:{name:Icon,size?:number,fill?:boolean}){
  const solid=name==='flame'||name==='steps'||fill
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={solid?'currentColor':'none'} stroke="currentColor" strokeWidth={solid?.4:1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={paths[name]}/></svg>
}
export const pages={home:'总览',food:'饮食',sleep:'睡眠',training:'训练',progress:'进度',calendar:'日历',settings:'设置'}
export type Page=keyof typeof pages
export const names:Record<Macro,string>={protein:'蛋白质',carbs:'碳水',fat:'脂肪'}
export type Popup={type:'weight'|'steps'|'energy'|'why'|'score'|'plan'|'food'}|{type:'macro';key:Macro}
type Controller=Result&{go:(p:Page,d?:string)=>void;open:(p:Popup|null)=>void;hunger?:Hunger;setHunger:(v?:Hunger)=>void}
export const Context=createContext<Controller>(null!)
export const useApp=()=>useContext(Context)
export const tint=(color:string)=>({'--tint':'var(--'+color+')'} as CSSProperties)
export function Head({icon,title,color='blue',more,children}:{icon:Icon;title:string;color?:string;more?:()=>void;children?:ReactNode}){
  const content=<><span style={{color:'var(--'+color+')'}}><I name={icon} fill={icon==='sleep'||icon==='heart'} size={21}/></span>{title}</>
  return <header className="cardHead">{more?<button onClick={more} className="headTitle">{content}<I name="next" size={16}/></button>:<h2>{content}</h2>}{children}</header>
}
export function Tag({children,color='blue'}:{children:ReactNode;color?:string}){return <span className="tag" style={tint(color)}>{children}</span>}
export function ButtonI({icon,label,click,disabled=false}:{icon:Icon;label:string;click:()=>void;disabled?:boolean}){
  return <button aria-label={label} title={label} className="iconbtn" onClick={click} disabled={disabled}><I name={icon}/></button>
}
export function Tabs<T extends string|number>({items,value,set,label='切换视图'}:{items:readonly T[];value:T;set:(v:T)=>void;label?:string}){
  const en=useLanguage().language==="en"
  return <div className="tabs" role="group" aria-label={label}>{items.map(i=><button type="button" key={i} aria-pressed={value===i} onClick={()=>set(i)}>{i}{typeof i==='number'?en?'d':' 天':''}</button>)}</div>
}
export function Rail({value,max,color}:{value:number;max:number;color:string}){
  return <span className="rail" style={tint(color)}><i style={{width:Math.max(0,Math.min(100,value/Math.max(max,.01)*100))+'%'}}/></span>
}
export function Row({label,children}:{label:ReactNode;children:ReactNode}){
  return <div className="line"><span>{label}</span><b>{children}</b></div>
}
export function Stat({title,value,unit,detail}:{title:string;value:ReactNode;unit?:string;detail?:ReactNode}){
  return <div className="stat"><span>{title}</span><strong>{value} {unit&&<small>{unit}</small>}</strong>{detail&&<small>{detail}</small>}</div>
}
export function Legend({items}:{items:[string,string][]}){
  return <div className="legend">{items.map(([color,label])=><span key={label}><i className="dot" style={tint(color)}/>{label}</span>)}</div>
}
export function Empty({children}:{children:ReactNode}){return <div className="empty">{children}</div>}
