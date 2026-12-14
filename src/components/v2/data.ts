import {shiftDay} from '../../lib/dates'
export const num=(v:number|null|undefined,d=0)=>v==null||!Number.isFinite(v)?'—':v.toLocaleString('en-US',{maximumFractionDigits:d})
export const md=(s:string)=>Number(s.slice(5,7))+'/'+Number(s.slice(8))
export const weekday=(s:string)=>'周'+'日一二三四五六'[new Date(s+'T12:00Z').getUTCDay()]
export const daysTo=(end:string,n:number)=>Array.from({length:n},(_,i)=>shiftDay(end,1-n+i))
