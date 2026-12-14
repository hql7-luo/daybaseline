import { useMemo, useState, type ReactNode } from "react"
import { useLanguage } from "../language"
import { Modal, Button } from "../ui"
import { Context, useApp, type Page, type Popup } from "./ui"
import { Home } from "./home"
import { analyze, type Snapshot } from "./analysis"
import { plans, forecast } from "./plans"
import { num } from "./data"
import { SleepScoreBasis } from "../sleep-score"
import { TrainingEstimateNotes } from "../dashboard"
import { BalanceAverages, EnergyMeasures, IntakeSuggestion } from "../energy-balance"
import { WalkingEnergy } from "../walking-energy"
import { nutritionSources, NUTRIENT_LABEL, portionText } from "../../lib/nutrition"
import { recordsOf, type FoodDraft, type Meal } from "../../lib/model"
import type { Hunger } from "../../lib/daily-advice"
import type { StepDay } from "../../lib/steps"

type Actions = {
  food: (meal?: Meal, items?: FoodDraft[]) => void
  correct: (row:StepDay, value:number|null) => Promise<void>
  weight: () => void
  go: (p:Page, d?:string) => void
}
export function Overview({ snapshot, actions, reminder, children }: {
  snapshot: Snapshot, actions: Actions, reminder?:ReactNode, children: ReactNode
}) {
  const {language} = useLanguage()
  const en = language === "en"
  const [hunger,setHunger] = useState<Hunger>()
  const [selection,pick] = useState<Popup|null>(null)
  const [expanded,expand] = useState(false)
  const {rows,profile,stats,today,now,view,history} = snapshot
  const model = useMemo(() => analyze({rows,profile,stats,today,now,view,history},hunger),
    [rows,profile,stats,today,now,view,history,hunger])
  function open(p:Popup|null) {
    if (p?.type === "food") actions.food()
    else if (p?.type === "weight") actions.weight()
    else pick(p)
  }
  return <Context.Provider value={{...model,go:actions.go,open,hunger,setHunger}}>
    <div className="db2"><div className="page"><Home/></div></div>
    {reminder}
    <details className="journal-review" open={expanded} onToggle={e=>expand(e.currentTarget.open)}>
      <summary>{en ? "Daily log & detailed analysis" : "当日记录与详细分析"}</summary>
      {expanded && children}
    </details>
    {selection && <OverviewDetail selection={selection} snapshot={snapshot} actions={actions}/>}
  </Context.Provider>
}

function OverviewDetail({selection,snapshot,actions}:{selection:Popup,snapshot:Snapshot,actions:Actions}) {
  const r = useApp()
  const {language,t} = useLanguage()
  const en = language === "en"
  const close = () => r.open(null)
  const {stats,steps,rows,profile,day,today,isToday} = r
  const title = (zh:string,english:string) => en ? english : zh
  function sheet(label:string,content:ReactNode) {
    return <Modal title={label} close={close}><div className="form-stack db2-sheet">{content}</div></Modal>
  }
  if (selection.type === "macro") {
    const macro = selection.key
    const entries = recordsOf(rows,"food").filter(({payload})=>payload.day===day)
    const sources = nutritionSources(entries.map(({payload})=>payload),macro)
    const total = stats.nutritionIntake?.[macro]
    return sheet(t(NUTRIENT_LABEL[macro])+title("来源"," sources"),<>
      <strong>{num(total,1)} g</strong>
      {sources.length === 0 && <p>{title("当天没有饮食记录。","No foods logged on this day.")}</p>}
      {sources.map(({name,grams,missing})=><div key={name} className={"macro "+macro}>
        <div className="macro-source-row"><span>{t(name)}</span><strong>{num(grams,1)} g</strong></div>
        {total != null && total>0 && grams != null && <progress aria-label={t(name)} className="macro-source-share" max={total} value={grams}/>}
        {missing && <small>{title("部分营养数据缺失","Some nutrition values are missing")}</small>}
      </div>)}
      <Button onClick={()=>actions.go("food",day)}>{title("查看当天饮食","View food log")}</Button>
    </>)
  }
  if (selection.type === "steps") return sheet(title("步数与步行消耗","Steps & walking energy"),
    <WalkingEnergy row={steps.get(day)} day={stats} today={today} status={snapshot.history.status} onCorrect={actions.correct}/>)
  if (selection.type === "score") return sheet(title("睡眠评分","Sleep score"),<>
    <SleepScoreBasis en={en} score={r.score}/>
    <Button onClick={()=>actions.go("sleep",day)}>{title("查看睡眠记录","View sleep history")}</Button>
  </>)
  if (selection.type === "why") return sheet(title("健康建议依据","How these suggestions were chosen"),<>
    {r.advice.priorities.map((item,i)=><section key={i}>
      <strong>{en?item.finding_en:item.finding_zh}</strong><p>{en?item.action_en:item.action_zh}</p>
    </section>)}
    <p>{title("近 7 天可比记录","Comparable days in the last week")} · {r.week.confirmedDays}/7</p>
    <SleepScoreBasis en={en} score={r.score}/>
  </>)
  if (selection.type === "plan") return sheet(title("下一餐试算","Preview your next meal"),<>
    {plans(r).map(({items,meal},index)=>{
      const estimate=forecast(r,items)
      return <section key={index} className="form-stack">
        <strong>{items.map(f=>t(f.name)+" "+portionText(f,language)).join(en?", ":"、")}</strong>
        <p>{num(estimate?.combined.kcal)} kcal · {title("蛋白质","Protein")} {num(estimate?.combined.protein,1)} g</p>
        <p>{title("餐后预算余额","Budget after meal")} {num(estimate?.remaining)} kcal</p>
        <Button onClick={()=>{ close();actions.food(meal,items) }}>{title("核对份量再记录","Review portions before logging")}</Button>
      </section>
    })}
    <p className="fine">{title("试算不会更改记录。","Previews do not change your journal.")}</p>
  </>)
  return sheet(title("热量明细与覆盖率","Energy details & coverage"),<>
    <EnergyMeasures day={stats} isToday={isToday}/>
    <IntakeSuggestion day={stats}/>
    <BalanceAverages rows={rows} profile={profile} day={day} today={today} steps={steps} recentWeek={r.week} recentMonth={r.month} embedded/>
    <TrainingEstimateNotes day={stats} isToday={isToday} expanded embedded/>
    <Button onClick={()=>r.open({type:"steps"})}>{title("步数与步行消耗","Steps & walking energy")}</Button>
  </>)
}
