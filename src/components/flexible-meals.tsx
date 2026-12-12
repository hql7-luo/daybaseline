"use client";

import { useMemo, useState } from "react";
import { analyticsRows } from "../lib/analytics";
import { dateRangeLabel, dateTitle, shiftDay, weekStart } from "../lib/dates";
import { balanceDates, flexibleMeals, flexibleAdvice, flexibleAdviceCopy, flexibleBalance, flexibleMealOverview, flexibleMarkerReason, mealSceneCopy, type BalanceRange } from "../lib/flexible-meals";
import { mealReviewCandidates } from "../lib/meal-intent";
import { MEAL_LABELS, recordsOf, type Meal, type Profile, type Row } from "../lib/model";
import type { Night } from "../lib/sleep";
import type { StepIndex } from "../lib/steps";
import { AnalyticsPlot, AnalyticsSelect } from "./analytics-plot";
import { FoodList, WorkoutList } from "./dashboard";
import { balanceAmount } from "./energy-balance";
import { useLanguage } from "./language";
import { Button, Modal } from "./ui";

export function FlexibleMealEditor({ day, meal, marked, note, source, close, save }: {
  day: string; meal: Meal; marked: boolean; note?: string; source?: "manual" | "automatic"; close: () => void;
  save: (marked: boolean, note?: string, source?: "manual" | "automatic") => Promise<void>;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [value, setValue] = useState(note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function apply(next: boolean, nextSource = source ?? "manual") {
    setSaving(true);
    setError("");
    try { await save(next, next ? value : undefined, nextSource); close(); }
    catch (failure) { setError((failure as Error).message); setSaving(false); }
  }
  return <Modal close={close} title={en ? "Flexible Meal" : "放纵餐"} footer={<>
    {marked && <Button disabled={saving} onClick={() => apply(false)}>{en ? "Remove tag" : "取消标记"}</Button>}
    {marked && source === "automatic" && <Button disabled={saving} onClick={() => apply(true, "manual")}>
      {en ? "Confirm manually" : "人工确认"}
    </Button>}
    <Button variant="primary" disabled={saving} onClick={() => apply(true)}>{en ? "Save tag" : "保存标记"}</Button>
  </>}>
    <p>{dateTitle(day, language)} · {t(MEAL_LABELS[meal])}{marked && (source === "automatic" ?
      (en ? " · Automatically suggested" : " · 自动识别") : (en ? " · Manually confirmed" : " · 人工确认"))}</p>
    <label className="flexible-note">{en ? "Optional note" : "备注（选填）"}
      <textarea maxLength={500} value={value} onChange={(event) => setValue(event.target.value)} rows={3}/>
    </label>
    {error && <p role="alert">{error}</p>}
  </Modal>;
}

export function FlexibleMeals({ rows, profile, today, steps, nights, sleepCurrent, saveFrequency, selectFood }: {
  rows: Row[]; profile: Profile; today: string; steps: StepIndex; nights: Night[]; sleepCurrent: boolean;
  saveFrequency: (value: number | null) => Promise<void>; selectFood: (day: string) => void;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [range, setRange] = useState<BalanceRange>("week");
  const [focus, setFocus] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const { start, end } = balanceDates(range, today, focus ?? today);
  const source = useMemo(() => analyticsRows(rows), [rows]);
  const overview = useMemo(() => flexibleMealOverview(source, today), [source, today]);
  const balance = useMemo(() => flexibleBalance(source, profile, start, end, today, steps), [source, profile, start, end, today, steps]);
  const recent = useMemo(() => {
    const { start, end } = balanceDates("7", today);
    return flexibleBalance(source, profile, start, end, today, steps);
  }, [source, profile, today, steps]);
  const advice = useMemo(() => flexibleAdvice(source, profile, today, nights, sleepCurrent, steps),
    [source, profile, today, nights, sleepCurrent, steps]);
  const whole = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  // The plotted balance is intake minus burn. The shared label takes a positive deficit.
  const kcal = (value: number | null) => balanceAmount(value === null ? null : -value, t);
  const goalLow = whole.format(-balance.target.max), goalHigh = whole.format(-balance.target.min);
  const goal = goalLow === goalHigh ? goalLow : `${goalLow}–${goalHigh}`;
  const difference = balance.targetDifference;
  const differenceAmount = difference === null ? "" : whole.format(Math.abs(difference));
  const goalDifference = difference === null ? "—" : difference === 0 ? (en ? "Within range" : "在目标范围内")
    : difference > 0 ? (en ? `Deficit ${differenceAmount} kcal below goal` : `缺口比目标少 ${differenceAmount} kcal`)
      : (en ? `Deficit ${differenceAmount} kcal above goal` : `缺口比目标多 ${differenceAmount} kcal`);
  const status = {
    live: en ? "Live estimate · day in progress" : "实时估算 · 当天未结束",
    confirmed_log: en ? "Complete log · estimated burn" : "已记全 · 消耗为估算",
    estimate: en ? "Estimate · incomplete logs" : "估算 · 记录未齐",
    missing: en ? "No usable balance" : "暂无可算热量平衡",
    future: en ? "Future date" : "未来日期",
  };
  const label = en ? "Calorie balance" : "热量平衡";
  const tag = en ? "Flexible Meal" : "放纵餐";
  const entry = balance.days.find(({ day }) => day === detail);
  const allTags = useMemo(() => flexibleMeals(source, today), [source, today]);
  const candidates = useMemo(() => mealReviewCandidates(source, today, profile.smartFlexibleMeals !== false,
    { threshold: profile.flexibleThresholdKcal, profile, steps }), [source, today, profile, steps]);
  const detailMeals = entry ? allTags.filter(({ day }) => day === entry.day) : [];
  const food = entry ? recordsOf(source, "food").filter(({ payload }) => payload.day === entry.day) : [];
  const workouts = entry ? recordsOf(source, "workout").filter(({ payload }) => payload.day === entry.day) : [];
  const latest = overview.latest ? `${dateTitle(overview.latest.day, language)} · ${en ?
    overview.daysSince === 0 ? "today" : `${overview.daysSince} ${overview.daysSince === 1 ? "day" : "days"} ago` : overview.daysSince === 0 ? "今天" : `${overview.daysSince} 天前`}` : "—";

  return <details className="flexible-section">
    <summary><strong>{en ? "Flexible eating" : "灵活饮食"}</strong>
      <span>{en ? `Last meal ${latest} · This week ${overview.thisWeek}` : `上次 ${latest} · 本周 ${overview.thisWeek} 次`}</span></summary>
    <dl className="flexible-stats">
      <div><dt>{en ? "Last flexible meal" : "上次放纵餐"}</dt><dd>{latest}</dd></div>
      <div><dt>{en ? "Last 30 days" : "近 30 天放纵餐"}</dt><dd>{overview.last30}</dd></div>
      <div><dt>{en ? "Last 7 days · logged balance" : "近 7 天 · 已记录热量平衡"}</dt>
        <dd>{kcal(recent.total)} <small>{recent.estimated}/{recent.past}</small></dd></div>
    </dl>
    <p className="fine">{profile.smartFlexibleMeals === false ? (en ? "Meal recognition is off." : "餐食智能识别已关闭。") :
      profile.flexibleAuto !== false ? (en ? "Automatic possible labels are on." : "已开启自动标记可能的放纵餐。") :
      (en ? "Automatic labels are off. Meal logging can still offer a choice." : "自动标记未开启，记餐时仍可提示核对。")}
      {" "}<a className="text-link" href="#settings">{en ? "Meal settings" : "饮食设置"}</a></p>
    {candidates.length > 0 && <div className="flexible-review">
      <h3>{en ? "Meals to review" : "可核对的餐次"}</h3>
      <ul className="flexible-recent">{candidates.map((meal) => <li key={meal.day + meal.meal}>
        <button type="button" className="text-link" onClick={() => selectFood(meal.day)}>{dateTitle(meal.day, language)} · {t(MEAL_LABELS[meal.meal])}</button>
        <span>{meal.scene ? mealSceneCopy[meal.scene][en ? 1 : 0] : en ? "Unusual meal pattern" : "与平时餐食差异较大"}</span><strong>{whole.format(meal.kcal)} kcal</strong>
      </li>)}</ul>
    </div>}
    <p className="fine">{flexibleAdviceCopy[advice.code][en ? 1 : 0]}</p>
    {advice.fluctuation && <p className="fine">{flexibleAdviceCopy.fluctuation[en ? 1 : 0]}</p>}
    <div className="flexible-reference">
      <AnalyticsSelect value={profile.flexibleMealsPerWeek ?? 0} label={en ? "Weekly reference · optional" : "每周参考次数 · 选填"}
        options={[[0, en ? "Off" : "未设置"], ...Array.from({ length: 7 }, (_, index) => [index + 1, String(index + 1)] as const)]}
        onChange={async (value) => {
          if (saving) return;
          setSaving(true);
          setError("");
          try { await saveFrequency(value || null); }
          catch (failure) { setError((failure as Error).message); }
          finally { setSaving(false); }
        }}/>
      {error && <span role="alert">{error}</span>}
    </div>
    {overview.recent.length > 0 && <ul className="flexible-recent">
      {overview.recent.map((meal) => <li key={meal.id}>
        <button type="button" className="text-link" onClick={() => selectFood(meal.day)}>{dateTitle(meal.day, language)} · {t(MEAL_LABELS[meal.meal])}</button>
        <span><i className="flexible-dot" data-source={meal.source}/>
          {meal.source === "automatic" ? (en ? "Possible" : "可能") + " · " : ""}{meal.foods.map((name) => t(name)).join(" · ")}{meal.note && ` · ${meal.note}`}</span>
        <strong>{meal.kcal === null ? "—" : `${meal.estimated ? "≈ " : ""}${whole.format(meal.kcal)} kcal${meal.incomplete ? " *" : ""}`}</strong>
      </li>)}
    </ul>}
    <div className="flexible-balance">
      <h3>{label}</h3>
      <div className="analytics-controls">
        <AnalyticsSelect value={range} onChange={setRange} label={en ? "Period" : "范围"}
          options={[["week", en ? "Calendar week" : "自然周"], ["7", en ? "Last 7 days" : "最近 7 天"], ["30", en ? "Last 30 days" : "最近 30 天"]]}/>
        {range === "week" && <div className="inline-actions wrap">
          <Button variant="quiet" aria-label={en ? "Previous week" : "上一周"} onClick={() => setFocus(shiftDay(start, -7))}>‹</Button>
          <span>{dateRangeLabel(start, end, language)}</span>
          <Button variant="quiet" aria-label={en ? "Next week" : "下一周"} disabled={start >= weekStart(today)}
            onClick={() => setFocus(shiftDay(start, 7))}>›</Button>
          {start !== weekStart(today) && <Button variant="quiet" onClick={() => setFocus(null)}>{en ? "This week" : "返回本周"}</Button>}
        </div>}
      </div>
      {balance.days.some(({ kcal }) => kcal !== null) ? <div className="flexible-chart-scroll" data-long={range === "30"}>
        <AnalyticsPlot label={label} unit="kcal" kind="bars" barLabels zero showEmptyAxis onOpenDay={(day) => { if (day <= today) setDetail(day); }}
          points={balance.days.map((day) => ({
            day: day.day, values: [day.kcal !== null && day.kcal <= 0 ? day.kcal : null, day.kcal !== null && day.kcal > 0 ? day.kcal : null],
            state: day.status === "future" || day.status === "missing" ? day.status : undefined,
            details: (day.foodCompletion === "smart" ? (en ? "Smart confirmation · estimated burn" : "智能确认记全 · 消耗为估算") : status[day.status]) + allTags.filter(({ day: date }) => date === day.day).map((entry) =>
                ` · ${t(MEAL_LABELS[entry.meal])} ${entry.kcal === null ? "—" : whole.format(entry.kcal) + " kcal"} · ${flexibleMarkerReason(entry, en)}`).join(""),
            marker: allTags.some((entry) => entry.day === day.day && entry.source === "manual") ? "manual" : day.flexible ? "automatic" : undefined,
            partial: day.status === "estimate" || day.status === "live",
            axisCaption: day.status === "live" ? (en ? "Live" : "实时") : undefined,
            valueLabel: kcal(day.kcal),
            barLabel: day.kcal === null ? undefined : whole.format(Math.abs(day.kcal)),
          }))}
          series={[{ label: en ? "Deficit" : "缺口", color: "var(--flexible-deficit)" },
            { label: en ? "Surplus" : "盈余", color: "var(--flexible-surplus)" }]}/>
      </div> : <p className="analytics-empty">{en ? "Log food to see the estimated calorie balance for these dates." : "有饮食记录后显示所选日期的估算热量平衡。"}</p>}
      <dl className="flexible-stats">
        <div><dt>{en ? "Past logged total · est." : "历史已记录累计 · 估算"}</dt><dd>{kcal(balance.total)}</dd></div>
        <div><dt>{en ? "Daily average · logged past days" : "日均 · 有记录的历史日期"}</dt><dd>{kcal(balance.average)}</dd></div>
        <div><dt>{en ? "Difference from goal · complete days" : "与计划差值 · 按记全日"}</dt><dd>{goalDifference}</dd></div>
        <div><dt>{en ? "Intake coverage · elapsed days" : "饮食记录覆盖 · 已到日期"}</dt><dd>{balance.recorded}/{balance.elapsed}</dd></div>
      </dl>
      <p className="fine">{en ?
        `Period deficit goal ${goal} kcal · ${balance.manualDays} manual and ${balance.smartDays} smart confirmations, ${balance.partial} partial estimates. Live totals are shown separately.` :
        `该周期目标缺口 ${goal} kcal · 手动确认 ${balance.manualDays} 天，智能确认 ${balance.smartDays} 天，部分估算 ${balance.partial} 天。今日实时估算单独展示。`}</p>
      <p className="fine"><i className="flexible-dot"/> {tag} · {en ? "Faded bars indicate live or incomplete estimates. Burn is estimated throughout." : "浅色柱为实时或部分估算。所有消耗均为估算。"}</p>
    </div>
    {entry && <Modal title={dateTitle(entry.day, language)} close={() => setDetail(null)} wide>
      <dl className="flexible-stats">
        <div><dt>{en ? "Logged intake" : "已记摄入"}</dt><dd>{entry.intake === null ? "—" : `${whole.format(entry.intake)} kcal`}</dd></div>
        <div><dt>{en ? "Estimated full-day burn" : "预计全天消耗"}</dt><dd>{entry.burn === null ? "—" : `${whole.format(entry.burn)} kcal`}</dd></div>
        <div><dt>{label}</dt><dd>{kcal(entry.kcal)}</dd></div>
      </dl>
      <p className="fine">{status[entry.status]}{entry.flexible && ` · ${tag}`}</p>
      {detailMeals.some((meal) => meal.note) && <p className="fine">{detailMeals.map((meal) => meal.note).filter(Boolean).join(" · ")}</p>}
      <h3>{t("饮食记录")}</h3>
      {food.length ? <FoodList rows={food} mealHeading="h4"/> : <p className="fine">{en ? "No food logged" : "暂无饮食记录"}</p>}
      <h3>{t("训练记录")}</h3>
      {workouts.length ? <WorkoutList rows={workouts}/> : <p className="fine">{en ? "No workouts logged" : "暂无训练记录"}</p>}
    </Modal>}
  </details>;
}
