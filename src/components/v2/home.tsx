import {useState,useMemo} from 'react'
import { weightJumps } from '../../lib/weight-jumps'
import {I,Head,Stat,Rail,Tag,useApp,Legend,tint,Tabs} from './ui'
import {useLanguage} from '../language'
import type {Result} from './analysis'
import {daysTo,md,num} from './data'
import {MEAL_LABELS,MUSCLE_LABELS,WORKOUT_LABELS,workoutMuscles,type Muscle} from '../../lib/model'
import {workingSets} from '../../lib/strength'
import {MACROS,portionText,NUTRIENT_LABEL} from '../../lib/nutrition'
import {sleepStages} from '../../lib/sleep-quality'
import {weightTrendLabel} from '../../lib/weight-trend'
import {effectiveSteps} from '../../lib/steps'
import {Plot,Stacks} from './charts'
import {plans,forecast} from './plans'
import {advicePortion} from '../../lib/daily-advice'
import {calorieBalance} from '../../lib/calendar'
import {dailyDeficitStatus} from '../../lib/energy'
import {basketballSummary} from '../../lib/basketball-summary'
import {reviewBalance} from '../../lib/balance-review'
import {reviewLabel} from './review-label'
import {Anterior} from './anterior'
import {Posterior} from './posterior'

const goalEnglish:Record<string,string>={met:'On target',above:'Above',below:'Below',provisional:'Estimate',insufficient:'Too little data'}
export const goalText:Record<string,string>={met:'目标内',above:'高于目标',below:'低于目标',provisional:'暂估',insufficient:'数据不足'}

function useLabels(){
  const {language,t}=useLanguage()
  const en=language==='en'
  return {language,en,t,goals:en?goalEnglish:goalText}
}

// Values use intake minus burn. Each label makes the direction explicit.
function energyLabel(signed:number|null,en:boolean){
  if(signed==null)return en?'balance':'热量差'
  if(Math.round(Math.abs(signed))===0)return en?'balance':'热量平衡'
  return signed<0?(en?'deficit':'缺口'):(en?'surplus':'盈余')
}
const capital=(text:string)=>text.charAt(0).toUpperCase()+text.slice(1)
function balanceText(signed:number|null,en:boolean){
  if(signed==null)return en?'Not available':'暂无估算'
  if(Math.round(Math.abs(signed))===0)return en?'Balanced':'平衡'
  const value=num(Math.abs(signed))+' kcal'
  return en?value+' '+energyLabel(signed,en):energyLabel(signed,en)+' '+value
}
function durationLabel(m:number|null|undefined,en:boolean){
  if(m==null)return '—'
  return (m>=60?Math.floor(m/60)+(en?' h ':' 小时 '):'')+Math.round(m%60)+(en?' min':' 分')
}

function EnergySummary(){
  const {en,goals}=useLabels()
  const {balance,stats,week,day,today,isToday,open,dayReview}=useApp()
  const daily=balance.plotted, mean=week.estimatedAverage==null?null:-week.estimatedAverage
  const target=stats.deficitGoal
  const verdict=dailyDeficitStatus(daily==null?null:-daily,dayReview.comparable,day,today,target)
  const dailyNote=isToday
    ? daily==null?(en?'Log food to estimate':'记录后可估算'):(en?'Based on intake so far':'按已记录摄入估算，非最终值')
    : reviewLabel(dayReview,en)+(dayReview.comparable?' · '+goals[verdict]:'')
  // Today's value is intake so far minus the estimated full-day burn, so it is not a projection.
  const heading=en?(isToday?capital(energyLabel(daily,en))+' so far':'Estimated '+energyLabel(daily,en)):(isToday?'目前':'当日估算')+energyLabel(daily,en)
  return <button className="energySummary" onClick={()=>open({type:'energy'})}>
    <span className="energyHeading">{heading}</span>
    <strong className="energyValue">{num(daily==null?null:Math.abs(daily))} <small>kcal</small></strong>
    <small className="estimateNote">{dailyNote}</small>
    <span className="weekHeading">{en?'7-day avg. ':'近 7 日日均'}{energyLabel(mean,en)}<small>{week.estimatedDays}/7{en?'':' 天'}</small></span>
    <span className="weekResult">
      <strong>{num(mean==null?null:Math.abs(mean))} <small>kcal</small></strong>
      <span data-status={week.goalStatus}>{goals[week.goalStatus]}</span>
    </span>
    <small className="deficitTarget">{en?'Target deficit':'缺口目标'} {num(target.min)}–{num(target.max)} kcal</small>
  </button>
}

// The dynamic carb reference reserves protein and fat first. It is not a ceiling.
export function Nutrition({overview=false}:{overview?:boolean}){
  const {en}=useLabels()
  const {day,tags,stats:s,remaining,open,go,isToday}=useApp()
  const ratio=Math.max(0,Math.min(1,(s.kcal??0)/(s.target||1)))
  return <section className={'card nutrition'+(overview?' overviewNutrition':'')}>
    <Head title={en?(isToday?'Today’s nutrition':'Nutrition'):(isToday?'今日营养':'当日营养')} icon="flame" color="coral" more={overview?()=>go('food'):undefined}>
      {tags.some(t=>t.day===day)?<Tag color="orange">{en?'Flexible day':'灵活饮食日'}</Tag>:<button className="iconadd" aria-label={en?'Add food':'添加食物'} onClick={()=>open({type:'food'})}><I name="add" size={17}/></button>}
    </Head>
    <div className="nutritionBody">
      <button className="energy" onClick={()=>open({type:'energy'})} aria-label={en?'Calorie details':'查看热量明细'}>
        <svg viewBox="0 0 180 180" aria-hidden>
          <circle cx="90" cy="90" r="79" stroke="var(--track)" strokeWidth="15" fill="none"/>
          {ratio>0&&<circle className="arc" cx="90" cy="90" r="79" stroke="var(--blue)" strokeWidth="15" strokeDasharray={ratio*496.37+' 500'} strokeLinecap="round" transform="rotate(-90 90 90)" fill="none"/>}
        </svg>
        <span><small>{en?(remaining==null?'Pending':remaining<0?'Over budget':'Remaining'):remaining==null?'预算待估':remaining<0?'超出预算':overview?<>剩余<span className="ringDetail">摄入</span>预算</>:'剩余热量'}</small><strong className={overview&&remaining!=null&&Math.abs(remaining)>=1000?'longAmount':undefined}>{num(remaining==null?null:Math.abs(remaining))}</strong><small>kcal</small></span>
      </button>
      {overview?<EnergySummary/>:<MacroList/>}
    </div>
    <button className="stats budget" onClick={()=>open({type:'energy'})}>
      <Stat title={en?'Intake':'已摄入'} value={num(s.kcal)} unit="kcal"/><Stat title={en?'Budget':'摄入预算'} value={num(s.target)} unit="kcal"/><Stat title={en?'Est. burn':isToday?(overview?'预计总消耗':'预计消耗'):'估算消耗'} value={num(s.expenditure)} unit="kcal"/>
    </button>
    {overview&&<MacroList overview/>}
  </section>
}

function MacroList({overview=false}:{overview?:boolean}){
  const {en,t}=useLabels()
  const {stats:s,open,week:{protein}}=useApp()
  const statusLabels:Record<string,string>=en?{below:'Below range',basic:'Near goal',met:'Goal met'}:{below:'低于参考范围',basic:'基本达标',met:'达标'}
  const status=protein?.status?statusLabels[protein.status]:(en?'Too little data':'数据不足')
  const coverage=(protein?.covered??0)+(en?'/7 days':'/7 天')
  return <div className="macroList">{MACROS.map(m=>{
    const v=s.nutritionIntake?.[m],goal=s.nutritionTarget?.[m]
    const carb=m==='carbs'
    return <button key={m} className="macro" style={tint(m)} onClick={()=>open({type:'macro',key:m})}>
      <div><span><i className="dot"/>{t(NUTRIENT_LABEL[m])}</span>
        <strong>{num(v,1)}<small>{goal==null||carb&&!overview?'':' / '+num(goal,carb?0:1)} g</small></strong></div>
      {carb&&!overview?<small>{goal==null?(en?'Budget pending':'预算待估'):
        (s.targetSaved?(en?'Saved reference ':'当日记录参考约 '):(en?'Activity-based estimate ':'随活动调整 · 参考约 '))+num(goal)+' g'}</small>:
        <Rail color={m} value={v??0} max={goal??v??1}/>}
      {m==='protein'&&<small>{en?'7-day avg.':'近 7 日日均'} {num(protein?.grams,1)} g{overview&&protein?(en?' (avg. target then '+num(protein.target,1)+' g)':'（当时目标均值 '+num(protein.target,1)+' g）'):''} · {protein?.covered===7?status:overview?coverage+' · '+status:coverage}</small>}
    </button>})}</div>
}

export function Weight({large=false}:{large?:boolean}){
  const {en,language}=useLabels()
  const {go,weight,trend,day,values,open,profile}=useApp()
  const current=weight?(weight.day===day?(en?'Weigh-in':'当日称重'):(en?'Last weigh-in ':'最近称重 ')+md(weight.day)):(en?'No weigh-in':'未称重')
  const days=en?' days':' 天'
  const [range,set]=useState(30)
  const jumps=weightJumps(daysTo(day,range).flatMap(d=>{const kg=values.get(d);return kg==null?[]:[{day:d,kg}]}))
  const data=daysTo(day,range).map(d=>({day:d,value:values.get(d)??null,marker:jumps.has(d)}))
  const jump=[...jumps].at(-1)
  const fortnight=daysTo(day,14).map(d=>values.get(d)??null)
  return <section className={'card weight'+(large?'':' overviewWeight')}>
    <Head title={en?'Weight trend':'体重趋势'} color="blue" icon="weight" more={large?undefined:()=>go('progress')}><Tabs items={[7,30,90]} value={range} set={set} label={en?'Weight chart range':'体重图范围'}/></Head>
    <div className="numberRow">
      <button className="bigNumber" onClick={()=>open({type:'weight'})}>{num(weight?.kg,1)} <small>kg</small></button>
      {trend.kgPerWeek!=null&&trend.confidence==='supported'?<span className="trend" title={(en?'Last ':'最近 ')+trend.windowDays+days}>{weightTrendLabel(trend.kgPerWeek,language)}</span>:<small>{trend.confidence==='limited'?(en?'High variation':'波动较大'):(en?'Too few weigh-ins':'数据不足')}</small>}
    </div>
    <small className="caption">{current} · {en?trend.count+(trend.count===1?' weigh-in':' weigh-ins')+' in '+trend.windowDays+' days':'近 '+trend.windowDays+' 天 '+trend.count+' 次记录'}</small>
    {jump&&<small className="caption weightJump">{en
      ?md(jump[0])+' is '+num(Math.abs(jump[1]),1)+' kg '+(jump[1]>0?'above':'below')+' the previous weigh-in. Check that it was entered correctly.'
      :md(jump[0])+' 比前一次称重'+(jump[1]>0?'多':'少')+' '+num(Math.abs(jump[1]),1)+' kg，请核对是否记错。'}</small>}
    <Plot data={data} height={large?252:196} stretch={!large} unit="kg" label={en?'Daily weight':'每日体重'}/>
    {!large&&<div className="stats weightWindows">
      {[fortnight.slice(7),fortnight.slice(0,7)].map((values,i)=>{
        const count=values.filter(v=>v!=null).length
        return <Stat key={i} title={(en?(i?'Prior 7d avg.':'7-day avg.'):(i?'前 7 天均重':'近 7 天均重'))+(count<7?' · '+count+(en?(count===1?' day':' days'):' 天'):'')} value={num(average(values),1)} unit="kg"/>
      })}
      <Stat title={en?'Weigh-ins':'区间称重'} value={data.filter(d=>d.value!=null).length+'/'+range} unit={en?'days':'天'}/>
    </div>}
    {large&&<div className="stats"><Stat title={en?'7-day avg.':'7 天均重'} value={num(average(data.slice(-7).map(d=>d.value)),1)} unit="kg"/><Stat title={en?'Goal weight':'目标体重'} value={profile.goalWeight} unit="kg"/><Stat title={en?'Coverage':'所选区间'} value={data.filter(d=>d.value!=null).length+'/'+range} unit={en?'days':'天'}/></div>}
  </section>
}
export const average=(v:(number|null|undefined)[])=>{const a=v.filter(s=>s!=null);return a.length?a.reduce((s,n)=>s+n,0)/a.length:null}
export function Duration({value}:{value?:number|null}){
  const {en}=useLabels()
  return value==null?<>—</>:<>{value>=60&&<>{Math.floor(value/60)}<small>{en?' h ':' 小时 '}</small></>}{value%60}<small>{en?' min':' 分'}</small></>
}
export function SleepBars({n=7,height=83,goal=false}:{n?:number;height?:number;goal?:boolean}){
  const {en}=useLabels()
  const {sleep,day,quality}=useApp()
  const items=daysTo(day,n).map(d=>{
    const v=sleep.get(d),night=v?.night,parts:{v:number;label:string;color:string}[]=[]
    if(night){
      const s=sleepStages(night)
      for(const [key,label] of [['deep',en?'Deep':'深睡'],['core',en?'Core':'核心'],['rem','REM']] as const)if(s.drawing[key])parts.push({v:s.drawing[key],label,color:key})
      if(s.unclassified)parts.push({v:s.unclassified,label:en?'Unknown':'未知',color:'dim'})
    }
    if(goal&&v?.sleep.extraMinutes)parts.push({v:v.sleep.extraMinutes,color:'fat',label:en?'Extra sleep':'补觉'})
    const minutes=goal?v?.sleep.totalMinutes:night?.asleep_minutes
    const duration=!goal&&n===7?(minutes==null?'—':Math.floor(minutes/60)+':'+String(minutes%60).padStart(2,'0')):undefined
    return {day:d,parts,info:durationLabel(minutes,en),duration}
  })
  return <Stacks items={items} height={height} label={en?'Nightly sleep stages':'每晚睡眠阶段'} goal={goal?quality.goal_minutes:undefined}/>
}
// A visual reference only. It never enters energy or activity calculations.
const stepReference=8000
export function StepBars({height=83,goal}:{height?:number;goal?:number}){
  const {en}=useLabels()
  const {steps,day}=useApp()
  return <Stacks label={en?'Steps over the last seven days':'过去七天步数'} height={height} goal={goal} items={daysTo(day,7).map(d=>{
    const step=steps.get(d),v=step?effectiveSteps(step):null
    return {day:d,info:num(v)+(en?' steps':' 步'),parts:v==null?[]:[{v,label:en?'Steps':'步数',color:d===day?'orange':'softOrange'}]}
  })}/>
}

// Front and back side by side, so back and hamstring days show too. Tones mark main and support roles, never intensity.
export function MuscleMap({groups,primary,en}:{groups:Muscle[];primary:ReadonlySet<Muscle>;en:boolean}){
  // Sessions without a marked main muscle show every logged muscle as main.
  const main=primary.size?primary:new Set(groups)
  return <figure className="trainingFigure">
    <div className="bodyPair">
      <div><Anterior groups={groups} primary={main}/><span>{en?'Front':'正面'}</span></div>
      <div><Posterior groups={groups} primary={main}/><span>{en?'Back':'背面'}</span></div>
    </div>
  </figure>
}
export function SummaryTiles(){
  const r=useApp(),{steps,day,go,quality,training,minutes,sessions,score,open}=r
  const {en,t}=useLabels()
  const step=steps.get(day)
  const groups=[...new Set(sessions.flatMap(c=>workoutMuscles(c.row.payload)))]
  const primary=new Set(sessions.flatMap(s=>s.mainMuscles??[]))
  const ball=basketballSummary(sessions,day)
  const activity=new Set<string>()
  // Main and support labels carry the same swatch as the muscle map, so the map needs no separate legend.
  const tone=new Map<string,'toneMain'|'toneSupport'>()
  const mixed=primary.size>0 && primary.size<groups.length
  for(const {row:{payload:w}} of sessions){
    if(w.kind!=='strength'){
      const duration=w.kind==='basketball' && ball.minutes!==null
        ? ' '+(ball.partial?'≥':'')+num(ball.minutes,1)+' '+(en?'min':'分钟') : ''
      activity.add(t(WORKOUT_LABELS[w.kind])+duration)
      continue
    }
    const muscles=workoutMuscles(w)
    if(!muscles.length)activity.add(en?'Muscles unspecified':'未注明部位')
    for(const main of [true,false]){
      const label=muscles.filter(m=>primary.has(m)===main).map(m=>t(MUSCLE_LABELS[m])).join(en?' + ':'＋')
      if(!label)continue
      const text=!mixed?label:(main?(en?'Main ':'主练'):(en?'Accessory ':'辅助'))+label
      activity.add(text)
      if(mixed)tone.set(text,main?'toneMain':'toneSupport')
    }
  }
  const strength=training.extraCompleted?(en?'Extra':'加练'):training.lightPractice?(en?'Light':'轻练'):(en?'Strength':'力量')
  const summary=groups.length&&!mixed?[strength,...activity]:[...activity]
  const next=r.cycle.next==='extra'?(en?'Extra':'加练'):t(MUSCLE_LABELS[r.cycle.next])
  const dailySteps=daysTo(day,7).map(d=>{const e=steps.get(d);return e?effectiveSteps(e):null})
  // Without a logged duration, show the working sets instead of an empty "— min".
  const setTotal=sessions.reduce((n,{row:{payload:w}})=>n+(w.kind!=='strength'?0:w.strengthDetails?.length
    ?w.strengthDetails.reduce((m,move)=>m+workingSets(move).length,0)
    :(w.exercises??[]).reduce((m,e)=>m+(Number.isInteger(e.sets)?e.sets:0),0)),0)
  const untimed=sessions.length>0&&!minutes
  const trainingEnergy=r.stats.energy?.training
  return <div className="grid three">
    <section className="card tile sleepTile">
      <Head title={r.isToday?(en?'Last night':'昨夜睡眠'):(en?'Sleep':'睡眠')} icon="sleep" color="purple" more={()=>go('sleep')}/>
      <div className="numberRow"><strong className="measure"><Duration value={quality.daily_sleep?.mainMinutes}/></strong>
        <button onClick={()=>open({type:'score'})}><Tag color="purple">{score.value==null?(en?'No score yet':'评分待定'):(en?score.value+' / 100':'评分 '+score.value)}</Tag></button></div>
      <SleepBars/>
      <Legend items={[[ 'core',en?'Core':'核心'],['deep',en?'Deep':'深睡'],['rem','REM']]}/>
    </section>
    <section className="card tile trainingTile">
      <Head title={r.isToday?(en?'Today’s workout':'今日训练'):(en?'Training':'训练')} color="teal" icon="training" more={()=>go('training')}/>
      <div className="trainingSummary">
        <div>{untimed&&setTotal>0?<strong className="measure">{setTotal}<small> {en?'sets':'组'}</small></strong>
          :<strong className="measure">{minutes||'—'}<small> {en?'min':'分钟'}</small></strong>}
        <div className="trainName">{summary.length?summary.map((label,i)=>
          <span className="activityLabel" key={i}>{i>0&&<span className="activityDivider"> · </span>}{tone.has(label)&&<i className={'toneDot '+tone.get(label)} aria-hidden="true"/>}{label}</span>
        ):(en?'No workout logged':'暂无记录')}</div>
        <small>{!sessions.length?(en?'Rest days appear in your week':'休息日也计入周历')
          :untimed&&!trainingEnergy?(en?'No duration logged, so burn is not estimated':'未填时长，暂不估算消耗')
          :num(trainingEnergy)+(en?' kcal · net burn':' kcal · 额外消耗')}</small></div>
        {groups.length?<MuscleMap groups={groups} primary={primary} en={en}/>:<span className="place"><I name={training.completed.basketball?'ball':'training'} size={62}/></span>}
      </div>
      <button className="nextLift" onClick={()=>go('training')}>{en?'Next strength session':'下一次力量训练'}<b>{next}</b><I name="next" size={15}/></button>
    </section>
    <section className="card tile stepsTile">
      <Head title={en?'Steps':'步数'} color="orange" icon="steps" more={()=>open({type:'steps'})}/>
      <div className="numberRow"><strong className="measure">{num(step?effectiveSteps(step):null)}<small> {en?'steps':'步'}</small></strong></div>
      <div className="stepTarget">{en?'Reference line':'参考线'} {num(stepReference)} {en?'steps':'步'}</div>
      <StepBars goal={stepReference}/>
      <small className="caption">{en?'7-day avg.':'近 7 日日均'} {num(average(dailySteps))} {en?'steps':'步'}</small>
    </section>
  </div>
}

type AdviceLine = Result['advice']['priorities'][number]
function Finding({line,sleep=false}:{line:AdviceLine;sleep?:boolean}){
  const {en}=useLabels()
  return <div className={sleep?'insight sleepAdvice':'insight'}>
    <b>{en?line.finding_en:line.finding_zh}</b><p>{en?line.action_en:line.action_zh}</p>
  </div>
}
export function Advice({onlyFood=false}:{onlyFood?:boolean}){
  const r=useApp(),{open,advice,schedule,hunger,setHunger,isToday}=r
  const {language,en,t}=useLabels()
  const ideas=useMemo(()=>plans(r),[r])
  const first=ideas[0]
  const choice=first&&forecast(r,first.items)
  const afterBalance=choice&&r.stats.expenditure!=null?choice.after.kcal-r.stats.expenditure:null
  const planned=first&&first.items.map(f=>t(f.name)+' '+advicePortion(f,language)).join(en?', ':'、')
  const lines=advice.priorities.filter(l=>!onlyFood||l.category==='nutrition')
  const alert=lines.find(l=>l.category==='recovery'&&l.code!=='post-workout')
  const food=lines.find(l=>l.category==='nutrition')
  const rest=lines.find(l=>l.category==='sleep')
  const evidence=advice.nutrition?.evidence
  const prioritizeProtein=evidence&&'protein_near_goal' in evidence&&!evidence.protein_near_goal
  const title=onlyFood?(isToday?(en?'Next meal':'下一餐建议'):(en?'Food review':'饮食回顾')):
    isToday?(en?'Health insights':'健康建议'):(en?'Daily review':'当日回顾')
  const meal=first&&t(MEAL_LABELS[first.meal])
  const suggestion=en?
    (hunger==='hungry'?'Feeling hungry? ':'')+meal+(prioritizeProtein?' · Focus on protein':' · Match carbs to activity'):
    (hunger==='hungry'?'有点饿，':'')+meal+(prioritizeProtein?'优先补充蛋白质':'按训练量搭配主食')
  return <section className={'card advice'+(onlyFood?'':' overviewAdvice')}>
    <Head title={title} icon="idea" color="indigo">
      <button className="link" onClick={()=>open({type:'why'})}>{en?'Why this?':'查看依据'}<I name="next" size={14}/></button>
    </Head>
    {food?.code==='sustained-fuel-review'?<Finding line={food}/>:hunger==='satisfied'&&isToday&&choice?<div className="insight">
      <b>{en?'Feeling full? Plan your next meal later.':'现在吃饱了，可以稍后再安排'}</b>
      <p>{en?'Eat your next meal when you feel hungry. There’s no need to use up your budget.':'有食欲时照常吃下一餐，不用为了凑满预算再加餐。'}</p>
      <button className="link" onClick={()=>open({type:'plan'})}>{en?'Preview next meal':'预览下一餐'}<I name="next" size={15}/></button></div>:choice&&planned?<div className="insight">
      <b>{suggestion}</b>
      <p>{planned}{en?'. About ':'。约 '}{num(choice.combined.kcal)}{en?' kcal and ':' kcal，含 '}{num(choice.combined.protein,1)}{en?' g of protein.':' g 蛋白质。'}</p>
      {!onlyFood&&afterBalance!=null&&choice.remaining!=null&&<div className="stats mealPreview">
        <Stat title={choice.remaining<0?(en?'Over budget':'餐后超出预算'):(en?'Budget left':'餐后剩余预算')} value={num(Math.abs(choice.remaining))} unit="kcal"/>
        <Stat title={(en?'Est. ':'餐后预计')+energyLabel(afterBalance,en)} value={num(Math.abs(afterBalance))} unit="kcal"/>
        <Stat title={en?'Daily protein':'全天蛋白质'} value={num(choice.after.protein,1)} unit="g"/>
      </div>}
      <button className="link" onClick={()=>open({type:'plan'})}>{en?'Preview this meal':'试算这一餐'}<I name="next" size={15}/></button></div>:
    food?<Finding line={food}/>:
    <div className="insight"><b>{r.stats.kcal===null?(en?'No food logged':'还没有饮食记录'):isToday?(en?'Plan around your appetite':'按饥饿感安排下一餐'):(en?'Food log':'饮食记录')}</b>
      <p>{r.stats.kcal===null?(en?'Log food to review your intake.':'有记录后再评估营养摄入。'):isToday?(en?'There’s no need to eat just to use up the budget.':'不必为了用完预算特意加餐。'):(en?'Check portions and meal tags in the food log.':'可在饮食页核对这个日期的份量与标记。')}</p></div>}
    {onlyFood&&isToday&&<div className="choiceLine"><small>{en?'Appetite':'现在感觉'}</small>{(['hungry','satisfied'] as const).map(h=><button key={h} aria-pressed={hunger===h} onClick={()=>setHunger(hunger===h?undefined:h)}>{h==='hungry'?(en?'Hungry':'有点饿'):(en?'Full':'已经吃饱')}</button>)}</div>}
    {!onlyFood&&alert&&<Finding line={alert}/>}
    {!onlyFood&&(rest?<Finding line={rest} sleep/>:isToday&&schedule&&<div className="insight sleepAdvice">
      <b>{en?'Tonight’s sleep plan':'今晚的睡眠安排'}</b>
      <p>{en?'Wind down at '+schedule.prepare+', get in bed at '+schedule.in_bed+' and aim to fall asleep around '+schedule.asleep_from+'–'+schedule.asleep_until+'.':
        schedule.prepare+' 开始放松，'+schedule.in_bed+' 上床，'+schedule.asleep_from+'–'+schedule.asleep_until+' 尝试入睡。'}
        {schedule.expected_sleep_minutes!=null&&(en?' Waking at your usual '+schedule.usual_wake+', that is about '+durationLabel(schedule.expected_sleep_minutes,en)+' of sleep.':
          '按平时 '+schedule.usual_wake+' 起床，约可睡 '+durationLabel(schedule.expected_sleep_minutes,en)+'。')}</p></div>)}
  </section>
}

export function Balances(){
  const r=useApp(),{en,goals}=useLabels()
  return <section className="card balances"><Head title={en?'Calorie balance':'热量平衡'} icon="balance" color="teal" more={()=>r.go('progress')}/>
    <RowBalance title={r.isToday?(en?'So far':'目前'):(en?'Estimated':'当日估算')} value={r.balance.plotted} note={reviewLabel(r.dayReview,en)}/>
    {[r.week,r.month].map(h=><RowBalance key={h.window} title={en?h.window+'-day avg.':'近 '+h.window+' 日日均'} value={h.estimatedAverage==null?null:-h.estimatedAverage} note={goals[h.goalStatus]+' · '+h.estimatedDays+'/'+h.window+(en?' days':' 天')}/>)}
    <button className="link" onClick={()=>r.open({type:'energy'})}>{en?'Burn and coverage':'查看消耗与覆盖率'}<I name="next" size={15}/></button>
  </section>
}
function RowBalance({title,value,note}:{title:string;value:number|null;note:string}){
  const {en}=useLabels()
  return <div className="balance"><span>{title}</span><b>{balanceText(value,en)}</b><small>{note}</small></div>
}
function EnergyTrend(){
  const {stats,week,month,calendar,reviews,go,open,today}=useApp()
  const {en,goals}=useLabels()
  const target=stats.deficitGoal
  const mean=month.estimatedAverage==null?null:-month.estimatedAverage
  const data=daysTo(week.end,7).map(day=>{
    const record=calendar.get(day)
    const value=record?calorieBalance(record).historical:null
    const review=reviews.get(day)??reviewBalance(record,today)
    const partial=!review.comparable
    const verdict=dailyDeficitStatus(value==null?null:-value,review.comparable,day,today,target)
    const info=(value==null?'':balanceText(value,en)+(partial?'\n':' · '))+reviewLabel(review,en)+
      (verdict==='above'?(en?' · Above target':' · 高于目标'):'')
    return {day,value,partial,info}
  })
  return <section className="card energyTrend">
    <Head icon="balance" color="teal" title={en?'Calorie trend':'热量趋势'} more={()=>go('progress')}>
      <button className="link" onClick={()=>open({type:'energy'})}>{en?'Burn and coverage':'消耗与覆盖率'}<I name="next" size={14}/></button>
    </Head>
    <div className="trendSummary">
      <div><small>{en?'30-day avg. ':'近 30 日日均'}{energyLabel(mean,en)}</small>
        <strong>{num(mean==null?null:Math.abs(mean))} <small>kcal</small></strong></div>
      <button onClick={()=>open({type:'energy'})}>
        <b>{en?'Estimated':'估算覆盖'} {month.estimatedDays}/30 {en?'days':'天'}</b><small>{en?month.checkedDays+' comparable days':'可比 '+month.checkedDays+' 天'} · {goals[month.goalStatus]}</small>
      </button>
    </div>
    <div className="trendWindow"><span>{en?'7-day balance':'近 7 天热量差'}</span><small>{md(week.start)} – {md(week.end)} · kcal</small></div>
    <Plot data={data} bars height={149} label={en?'Calorie balance for the last seven completed days':'近 7 个已结束日的热量差'} unit="kcal" deficitBand={target}/>
    <div className="trendKey"><Legend items={[[ 'blue',en?'Deficit (−)':'缺口（−）'],['orange',en?'Surplus (+)':'盈余（+）']]}/>
      <span>{en?'Target deficit':'缺口目标'} {num(target.min)}–{num(target.max)} kcal</span>
    </div>
    {data.some(d=>d.partial)&&<small className="hint">{en?'Pale bars are provisional. Gaps mean insufficient data.':'浅色柱为暂估，空白表示数据不足。'}</small>}
  </section>
}
export function Home(){
  return <><div className="grid intro homeIntro"><Nutrition overview/><Weight/></div><SummaryTiles/><div className="grid intro"><Advice/><EnergyTrend/></div></>
}
