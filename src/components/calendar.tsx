"use client";

import { useLanguage } from "./language";
import { useMemo, useState } from "react";
import { calorieBalance, calendarDays, calendarPeriod, calendarStats, CALENDAR_VIEWS, shiftMonth, type CalendarDayStats, type CalendarView } from "../lib/calendar";
import { eventLabels, eventsInRange } from "../lib/health-events";
import { DayEvents, type SaveHealthEvent } from "./health-events";
import { flexibleMarker, flexibleMarkerReason, flexibleMeals } from "../lib/flexible-meals";
import { calendarWorkoutSummary, type TrainingTag } from "../lib/calendar-training";
import { classifiedWorkouts, type ClassifiedWorkout } from "../lib/training-cycle";
import { dayIndex, dateTitle, monthTitle, shiftDay, weekStart } from "../lib/dates";
import type { Language, Translate } from "../lib/locale";
import { MEAL_LABELS, recordsOf, type FlexibleMealSource, type HealthEvent, type LogRow, type Profile, type Row } from "../lib/model";
import { number, whole } from "../lib/nutrition";
import { sleepDuration, type Night } from "../lib/sleep";
import { datedWeighIns } from "../lib/trends";
import { effectiveSteps, type StepDay, type StepIndex } from "../lib/steps";
import { dailyDeficitStatus } from "../lib/energy";
import { stepOrigin } from "./steps";
import { useHealthNights, type StepHistoryView } from "../lib/use-sleep";
import { formatWorkoutDuration } from "../lib/workout-analytics";
import { DailyBalanceStatus, FoodList, nutritionCopy, TrainingEstimateNotes, WorkoutList } from "./dashboard";
import { BalanceAverages, balanceAmount, balanceKind, energyCopy, EnergyMeasures, historyBalance, IntakeSuggestion, intakeStatus } from "./energy-balance";
import { AnalyticsPlot, type PlotPoint } from "./analytics-plot";
import { Button, CardHead, Modal } from "./ui";

const viewLabels: Record<CalendarView, string> = { week: "周", month: "月", quarter: "季度" };
const weekdays = { zh: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] };
const calendarCopy = {
  zh: {
    partial: "未确认", complete: "记全", review: "待核对", ongoing: "进行中",
    legend: "历史日期显示估算差值（kcal）。* 表示饮食或训练资料可能未齐。今天显示已记摄入，记录中显示“进行中”。",
    colors: ["缺口在目标区间内", "缺口偏小", "缺口偏大", "盈余"],
    estimatedIntake: "估算日摄入合计", loggedGoals: "估算日预算合计", estimatedBurn: "估算日消耗合计", totalBalance: "累计估算热量差",
    totalsNote: "四项合计都只算已有估算的历史日期，不含今天，所以摄入减消耗等于热量差。",
    currentGoals: "未保存的历史目标按当前设置计算。",
  },
  en: {
    partial: "Unconfirmed", complete: "Complete", review: "Review", ongoing: "In progress",
    legend: "Past days show estimated balances (kcal). * indicates possible gaps in food or workout logs. Today shows logged intake.",
    colors: ["Deficit in goal range", "Small deficit", "Large deficit", "Surplus"],
    estimatedIntake: "Intake on estimated days", loggedGoals: "Goals on estimated days", estimatedBurn: "Burn on estimated days", totalBalance: "Total est. calorie balance",
    totalsNote: "All four totals cover past days with an estimate, not today, so intake minus burn equals the balance.",
    currentGoals: "Historical goals without a saved value use current settings.",
  },
};
// Color key for the calorie calendar, so each cell tone has a visible meaning.
function BalanceColorKey({ language }: { language: Language }) {
  const tones = ["balance-in-range", "balance-below", "balance-above", "balance-surplus"];
  return <p className="fine calendar-color-key">
    {calendarCopy[language].colors.map((label, index) => <span key={label}><i className="calendar-key" data-tone={tones[index]}/>{label}</span>)}
  </p>;
}

const modes = ["calories", "training", "sleep", "weight", "steps"] as const;
type CalendarMetric = typeof modes[number];
type CalendarDestination = "food" | "training" | "sleep" | "progress";
const metricLabels = { zh: { calories: "热量", training: "训练", sleep: "睡眠", weight: "体重", steps: "步数" },
  en: { calories: "Calories", training: "Training", sleep: "Sleep", weight: "Weight", steps: "Steps" } };
const healthCopy = {
  zh: { title: "健康日历", category: "健康指标", empty: "未记录", future: "未来日期",
    stepLoading: "正在读取步数…", stepError: "暂无法读取步数。", stepSignedOut: "登录后查看同步步数。",
    loading: "正在读取睡眠记录…", error: "暂无法读取睡眠记录。", signedOut: "登录后查看同步的睡眠记录。",
    food: "查看饮食", training: "查看训练", sleep: "查看睡眠", weight: "查看体重" },
  en: { title: "Health calendar", category: "Health metrics", empty: "No record", future: "Future date",
    stepLoading: "Loading steps…", stepError: "Step records are currently unavailable.", stepSignedOut: "Sign in to see synced steps.",
    loading: "Loading sleep records…", error: "Sleep records are currently unavailable.", signedOut: "Sign in to see synced sleep records.",
    food: "View food", training: "View training", sleep: "View sleep", weight: "View weight" },
};

type CalendarProps = { rows: Row[]; profile: Profile; today: string; addFood: (day: string) => void };
export type CalendarCell = { day: string; label: string; value?: string; caption?: string; trainingTags?: TrainingTag[]; foodSummary?: string; partial?: boolean; flexible?: FlexibleMealSource; flexibleTitle?: string; event?: HealthEvent["category"]; tone?: "balance-in-range" | "balance-below" | "balance-above" | "balance-surplus" | "balance-neutral" | "recorded" | "training" | "sleep" | "weight" | "steps" | "missing" };

// Period totals label the dates used for each estimate.
function EnergyFigures({ intake, target, expenditure, shortfall }: {
  intake: number | null; target: number | null; expenditure: number | null; shortfall: number | null;
}) {
  const { language, t } = useLanguage();
  const copy = calendarCopy[language];
  const metrics = [
    { label: copy.estimatedIntake, value: intake },
    { label: copy.loggedGoals, value: target },
    { label: copy.estimatedBurn, value: expenditure },
  ];
  return <dl className="calendar-figures">
    {metrics.map(({ label, value }) => <div key={label}>
      <dt>{label}</dt><dd>{value === null ? "—" : <>{whole.format(value)} <small>kcal</small></>}</dd>
    </div>)}
    <div><dt>{copy.totalBalance}</dt><dd>{balanceAmount(shortfall, t)}</dd></div>
  </dl>;
}

export function PeriodHeading({ label, canAdvance, move, insideDialog = false }: {
  label: string; canAdvance: boolean; move: (amount: number) => void; insideDialog?: boolean;
}) {
  const { t } = useLanguage();
  const Heading = insideDialog ? "h3" : "h2";
  return <div className="calendar-heading">
    <button type="button" className="icon-button calendar-arrow" aria-label={t("上一周期")} onClick={() => move(-1)}>‹</button>
    <Heading>{label}</Heading>
    <button type="button" className="icon-button calendar-arrow" aria-label={t("下一周期")} disabled={!canAdvance} onClick={() => move(1)}>›</button>
  </div>;
}

// Date pickers show the amount logged and its completeness.
function intakeCell(stats: CalendarDayStats, language: Language, t: Translate, today?: string): CalendarCell {
  const { day, kcal, uncomputedFood } = stats;
  const copy = calendarCopy[language];
  if (kcal === null) return uncomputedFood ? { day, label: nutritionCopy[language].foodNeedsReview, caption: copy.review, tone: "recorded" } :
    { day, label: t("未记饮食") };
  const value = whole.format(kcal);
  const open = day === today && !uncomputedFood && stats.foodCompletion !== "manual" && stats.foodCompletion !== "smart";
  const caption = uncomputedFood ? copy.review : open ? copy.ongoing : intakeStatus(stats, language);
  return { day, label: `${t`${t("已记摄入")}，${value} 千卡`} · ${caption}`, value, caption, tone: "recorded" };
}

// A partial history estimate stays visible and is labeled independently from its direction.
function balanceCell(stats: CalendarDayStats, today: string, language: Language, t: Translate): CalendarCell {
  const { day, shortfall, energy } = stats;
  const estimate = historyBalance(stats);
  if (day >= today || estimate === null) return intakeCell(stats, language, t, today);
  const kind = balanceKind(estimate);
  const value = whole.format(Math.abs(estimate));
  const label = [t`${t(`估算${kind}`)}，${value} 千卡`, intakeStatus(stats, language),
    energy?.unestimatedWorkouts ? energyCopy[language].trainingPartial : null].filter(Boolean).join(" · ");
  const status = dailyDeficitStatus(estimate, shortfall !== null, day, today, stats.deficitGoal);
  const rangeLabel = status === "met" ? (language === "en" ? "In goal range" : "目标区间内")
    : status === "below" ? (language === "en" ? "Below goal range" : "低于目标区间")
    : status === "above" ? (language === "en" ? "Above goal range" : "高于目标区间") : "";
  return { day, label: rangeLabel ? `${label} · ${rangeLabel}` : label, value, caption: t(kind) + (shortfall === null ? "*" : ""),
    tone: status === "met" ? "balance-in-range" : status === "above" ? "balance-above"
      : status === "below" ? (estimate < 0 && kind === "盈余" ? "balance-surplus" : "balance-below") : "balance-neutral" };
}

export function CalendarGrid({ days, selected, today, monthLabel, select, food = false }: {
  days: CalendarCell[]; selected: string; today: string; monthLabel?: string; food?: boolean; select: (day: string) => void;
}) {
  const { language, t } = useLanguage();
  const first = days[0].day;
  const offset = dayIndex(first) - dayIndex(weekStart(first));
  return <section className="calendar-month" aria-label={monthLabel ?? t("日期")}>
    {monthLabel && <h3>{monthLabel}</h3>}
    <div className={food ? "calendar-grid food-calendar" : "calendar-grid"}>
      {weekdays[language].map((weekday) => <span className="calendar-weekday" key={weekday}>{weekday}</span>)}
      {Array.from({ length: offset }, (_, index) => <span aria-hidden="true" key={`blank-${index}`}/>)}
      {days.map(({ day, label, value, caption, trainingTags, partial, tone, event, flexible, flexibleTitle, foodSummary }) => {
        const future = day > today;
        return <button type="button" key={day} aria-pressed={day === selected} disabled={future}
          aria-current={day === today ? "date" : undefined}
          aria-label={future ? `${dateTitle(day, language)} · ${healthCopy[language].future}` : `${dateTitle(day, language)}${language === "zh" ? "，" : ", "}${label}`} className={`calendar-day ${tone ?? ""}`} data-partial={partial || undefined} onClick={() => select(day)}>
          <strong>{Number(day.slice(8, 10))}{flexible && <i className="flexible-dot" data-source={flexible} title={flexibleTitle} aria-hidden="true"/>}{event && <i className="calendar-event-dot" data-category={event} aria-hidden="true"/>}</strong>
          {flexible && <span className="calendar-flexible-day" aria-hidden="true">{language === "en" ? "Flexible Day" : "放纵餐"}</span>}
          {value && <small>{value}</small>}
          {foodSummary && <span className="food-calendar-summary">{foodSummary}</span>}
          {caption && <span>{caption}</span>}
          {trainingTags?.map(({ type, label }) => <span key={`${type}:${label}`} className="training-tag" data-training-type={type}>{label}</span>)}
        </button>;
      })}
    </div>
  </section>;
}

// Home and the calendar share the same daily totals and underlying records.
function CalendarDayDetails({ active, rows, today, night, sleepStatus, step, stepStatus, kg, jump, addFood, close, onFoodComplete, saveEvent, removeEvent }: {
  saveEvent: SaveHealthEvent; removeEvent: (row: LogRow<"health_event">) => void;
  step?: StepDay; stepStatus: StepHistoryView["status"];
  night?: Night; sleepStatus: ReturnType<typeof useHealthNights>["status"]; kg?: number; jump: (page: CalendarDestination) => void;
  active: CalendarDayStats; rows: Row[]; today: string; addFood: (day: string) => void; close: () => void;
  onFoodComplete: (complete: boolean) => void;
}) {
  const { language, t } = useLanguage();
  const tags = flexibleMeals(rows, today).filter(({ day }) => day === active.day);
  const foods = recordsOf(rows, "food").filter(({ payload }) => payload.day === active.day);
  const workouts = recordsOf(rows, "workout").filter(({ payload }) => payload.day === active.day)
    .sort((a, b) => b.payload.time - a.payload.time);
  const isToday = active.day === today;
  const copy = energyCopy[language];
  return <Modal title={dateTitle(active.day, language)} wide close={close} footer={
    <Button icon="plus" variant="primary" onClick={() => addFood(active.day)}>{t("记当天饮食")}</Button>
  }>
    <DayEvents key={active.day} rows={rows} day={active.day} today={today} save={saveEvent} remove={removeEvent}/>
    <EnergyMeasures day={active} isToday={isToday}/>
    <dl className="energy-reference">
      <div><dt>{isToday ? copy.liveBalance : active.shortfall === null ? copy.estimate : copy.completeEstimate}</dt>
        <dd>{balanceAmount(isToday ? active.accumulatedBalance : historyBalance(active), t)}</dd></div>
    </dl>
    {!isToday && active.target !== null && <p className="fine calendar-goal">
      {active.targetSaved ? nutritionCopy[language].savedTarget : nutritionCopy[language].currentTarget}
    </p>}
    <DailyBalanceStatus day={active} onFoodComplete={onFoodComplete}/>
    {isToday && <IntakeSuggestion day={active}/>}
    <TrainingEstimateNotes day={active} isToday={isToday}/>
    <dl className="calendar-figures calendar-health-figures">
      <div><dt>{metricLabels[language].sleep}</dt><dd>{night ? sleepDuration(night.asleep_minutes, language === "en") :
        sleepStatus === "ready" ? healthCopy[language].empty : healthCopy[language][sleepStatus]}</dd>
        <button className="text-link" type="button" onClick={() => jump("sleep")}>{healthCopy[language].sleep}</button></div>
      <div><dt>{metricLabels[language].weight}</dt><dd>{kg === undefined ? healthCopy[language].empty : `${number.format(kg)} kg`}</dd>
        <button className="text-link" type="button" onClick={() => jump("progress")}>{healthCopy[language].weight}</button></div>
      <div><dt>{language === "en" ? "Steps" : "步数"}</dt>
        <dd>{step ? whole.format(effectiveSteps(step)) : stepStatus === "loading" ? "…" : stepStatus === "ready" ? healthCopy[language].empty :
          language === "en" ? "Unavailable" : "暂不可用"}</dd>
        {step && <small className="fine">{stepOrigin(step, language, today)}</small>}</div>
    </dl>
    <div className="calendar-logs">
      <section aria-labelledby="calendar-day-workouts">
        <h3 id="calendar-day-workouts">{t("训练记录")}</h3>
        <button className="text-link" type="button" onClick={() => jump("training")}>{healthCopy[language].training}</button>
        {workouts.length ? <WorkoutList rows={workouts}/> : <p className="fine">{t("当天没有训练记录。")}</p>}
      </section>
      <section aria-labelledby="calendar-day-foods">
        <h3 id="calendar-day-foods">{t("饮食记录")}</h3>
        <button className="text-link" type="button" onClick={() => jump("food")}>{healthCopy[language].food}</button>
        {foods.length ? <FoodList rows={foods} mealHeading="h4" mealAccessory={(meal) => {
          const tag = tags.find((entry) => entry.meal === meal);
          return tag && <p className="fine flexible-tag"><i className="flexible-dot" data-source={tag.source}/>{flexibleMarkerReason(tag, language === "en")}{tag.note && ` · ${tag.note}`}</p>;
        }}/> : <p className="fine">{t("当天没有饮食记录。")}</p>}
      </section>
    </div>
  </Modal>;
}

export function MonthDatePicker({ rows, profile, today, selected, mode, select, close, steps }: Omit<CalendarProps, "addFood"> & {
  steps: StepIndex; selected: string; mode: "food" | "training" | "balance"; select: (day: string) => void; close: () => void;
}) {
  const { language, t } = useLanguage();
  const [month, setMonth] = useState(selected);
  const { start, end, label } = calendarPeriod(month, "month", language);
  const days = useMemo(() => {
    if (mode !== "training") {
      return calendarStats(rows, profile, start, end, today, undefined, steps).days.map((day) => mode === "balance"
        ? balanceCell(day, today, language, t) : intakeCell(day, language, t, today));
    }
    const counts = new Map<string, number>();
    for (const { payload: { day } } of recordsOf(rows, "workout")) {
      if (day >= start && day <= end && day <= today) counts.set(day, (counts.get(day) ?? 0) + 1);
    }
    return calendarDays(start, end).map((day): CalendarCell => {
      const count = counts.get(day);
      return count ? { day, label: t`${count} 项训练`, caption: t`${count} 项`, tone: "recorded" } : { day, label: t("未记训练") };
    });
  }, [mode, rows, profile, start, end, today, language, t, steps]);
  return <Modal title={t("选择日期")} close={close}>
    <PeriodHeading label={label} canAdvance={end < today} insideDialog move={(amount) => setMonth(shiftMonth(start, amount))}/>
    {mode === "balance" && <><p className="fine">{calendarCopy[language].legend}</p><BalanceColorKey language={language}/></>}
    <CalendarGrid days={days} selected={selected} today={today} select={select}/>
  </Modal>;
}

export function CalendarPage({ rows, profile, today, now, auth, examples, stepHistory: steps, addFood, onFoodComplete, jump, saveEvent, removeEvent }: CalendarProps & {
  saveEvent: SaveHealthEvent; removeEvent: (row: LogRow<"health_event">) => void;
  examples: boolean; stepHistory: StepHistoryView; auth: Parameters<typeof useHealthNights>[0]; jump: (page: CalendarDestination, day: string) => void;
  now: Date; onFoodComplete: (day: string, complete: boolean) => void;
}) {
  const { language, t } = useLanguage();
  const [metric, setMetric] = useState<CalendarMetric>("calories");
  const [view, setView] = useState<CalendarView>("month");
  const [selected, setSelected] = useState(today);
  const [detailOpen, setDetailOpen] = useState(false);
  const { start, end, label } = calendarPeriod(selected, view, language);
  const copy = healthCopy[language];
  const sleep = useHealthNights(auth, today, start, end > today ? today : end, metric === "sleep" || detailOpen, examples);
  const stepsByDay = steps.byDay;
  const stepStatus = { ready: "", loading: copy.stepLoading, error: copy.stepError, signedOut: copy.stepSignedOut }[steps.status];
  const tags = useMemo(() => flexibleMeals(rows, today), [rows, today]);
  const visibleEvents = useMemo(() => eventsInRange(rows, start, end), [rows, start, end]);
  const nights = new Map(sleep.nights.map((night) => [night.day, night]));
  const weights = useMemo(() => new Map(datedWeighIns(rows).map(({ day, kg }) => [day, kg])), [rows]);
  const workouts = useMemo(() => {
    const grouped = new Map<string, ClassifiedWorkout[]>();
    if (metric !== "training") return grouped;
    for (const entry of classifiedWorkouts(rows, today, profile.trainingCycle)) {
      const { day } = entry.row.payload;
      const group = grouped.get(day) ?? [];
      group.push(entry);
      grouped.set(day, group);
    }
    return grouped;
  }, [metric, rows, today, profile.trainingCycle]);

  function healthCell(stats: CalendarDayStats): CalendarCell {
    if (metric === "calories") return balanceCell(stats, today, language, t);
    const { day } = stats;
    const missing: CalendarCell = { day, label: copy.empty, value: day > today ? undefined : "—", tone: "missing" };
    if (metric === "sleep") {
      const night = nights.get(day);
      if (!night) return sleep.status === "ready" ? missing : { day, label: copy[sleep.status] };
      const value = sleepDuration(night.asleep_minutes, language === "en");
      return { day, label: value, value, tone: metric };
    }
    if (metric === "weight") {
      const kg = weights.get(day);
      return kg === undefined ? missing : { day, label: `${number.format(kg)} kg`, value: number.format(kg), tone: metric };
    }
    if (metric === "steps") {
      if (day > today) return { day, label: copy.future };
      const record = stepsByDay.get(day);
      if (!record) return steps.status === "ready" ? missing : { day, label: stepStatus };
      const value = whole.format(effectiveSteps(record));
      const partial = !record.is_final;
      const caption = record.override_steps !== null ? (language === "en" ? "Edited" : "已修正") : partial
        ? day === today ? (language === "en" ? "So far" : "累计") : (language === "en" ? "Partial" : "部分")
        : undefined;
      return { day, label: `${value} ${language === "en" ? "steps" : "步"} · ${stepOrigin(record, language, today)}`,
        value, caption, partial, tone: metric };
    }
    const sessions = workouts.get(day);
    if (!sessions?.length) return missing;
    const workout = calendarWorkoutSummary(sessions, language);
    const value = workout.minutes === null ? undefined : formatWorkoutDuration(workout.minutes, language, true);
    return { day, label: [value, workout.full, workout.incomplete ? (language === "en" ? "Some durations missing" : "部分时长未记") : null].filter(Boolean).join(" · "),
      value: value && workout.incomplete ? value + "*" : value, trainingTags: workout.tags, tone: metric };
  }

  const showLive = (metric === "calories" && start <= today && today <= end) || (selected === today && detailOpen);
  const liveNow = showLive ? now : undefined;
  const stats = useMemo(() => calendarStats(rows, profile, start, end, today, liveNow, stepsByDay), [rows, profile, start, end, today, liveNow, stepsByDay]);
  const active = stats.days.find(({ day }) => day === selected) ?? stats.days[0];
  const coverage = language === "zh" ? `有摄入记录 ${stats.recorded}/${stats.elapsed} 天 · 历史估算 ${stats.estimated}/${stats.historicalElapsed} 天 · 可比较 ${stats.comparable} 天` :
    `Intake logged ${stats.recorded}/${stats.elapsed} days · Historical estimates ${stats.estimated}/${stats.historicalElapsed} days · Comparable ${stats.comparable} days`;
  const months = view === "quarter"
    ? [0, 1, 2].map((offset) => stats.days.filter(({ day }) => day.startsWith(shiftMonth(start, offset).slice(0, 7))))
    : [stats.days];

  function withEvent(stats: CalendarDayStats): CalendarCell {
    const cell = healthCell(stats);
    const meals = tags.filter(({ day }) => day === stats.day);
    cell.flexible = flexibleMarker(meals);
    if (cell.flexible) {
      cell.flexibleTitle = meals.map((meal) => flexibleMarkerReason(meal, language === "en")).join(" · ");
      cell.label += (language === "en" ? " · Flexible Day · " : " · 放纵餐 · ") + cell.flexibleTitle;
    }
    const entries = visibleEvents.filter(({ payload }) => payload.start <= stats.day && payload.end >= stats.day);
    if (!entries.length) return cell;
    const categories = [...new Set(entries.map(({ payload }) => eventLabels[payload.category][language === "en" ? 1 : 0]))];
    return { ...cell, event: entries[0].payload.category, label: `${cell.label} · ${categories.join(" · ")}` };
  }

  function move(amount: number) {
    const next = view === "week" ? shiftDay(start, amount * 7) : shiftMonth(start, amount * (view === "quarter" ? 3 : 1));
    setSelected(next > today ? today : next);
  }

  return <div className="calendar-page">
    <section className="card padded calendar-period">
      <div className="calendar-toolbar">
        <div className="segments compact" role="group" aria-label={t("日历周期")}>
          {CALENDAR_VIEWS.map((value) => <button type="button" key={value} aria-pressed={view === value}
            onClick={() => setView(value)}>{t(viewLabels[value])}</button>)}
        </div>
        <Button variant="quiet" onClick={() => setSelected(today)}>{t("今天")}</Button>
      </div>
      <PeriodHeading label={label} canAdvance={end < today} move={move}/>
      <div className="segments compact calendar-metrics" role="group" aria-label={copy.category}>
        {modes.map((mode) => <button type="button" key={mode} aria-pressed={metric === mode} onClick={() => setMetric(mode)}>
          {metricLabels[language][mode]}</button>)}
      </div>
      {metric === "calories" && <><EnergyFigures intake={stats.estimatedConsumed} target={stats.estimatedTarget}
        expenditure={stats.estimatedExpenditure} shortfall={stats.estimatedShortfall}/>
      <p className="fine">{coverage}</p>
      {stats.estimated > 0 && <p className="fine">{calendarCopy[language].totalsNote}</p>}
      {stats.days.some(({ day, kcal, targetSaved }) => day < today && kcal !== null && !targetSaved) &&
        <p className="fine">{calendarCopy[language].currentGoals}</p>}
      {stats.unestimatedWorkouts > 0 && <p className="fine">{language === "en" ?
        `${stats.unestimatedWorkouts} workouts could not be estimated.` : `有 ${stats.unestimatedWorkouts} 项训练暂无法估算消耗。`}</p>}
      {active.expenditure === null && <a href="#settings" className="text-link">{nutritionCopy[language].profile}</a>}
      <BalanceAverages rows={rows} profile={profile} day={selected} today={today} steps={stepsByDay}/></>}
    </section>
    <section className="card padded" aria-label={copy.title}>
      {metric === "calories" ? <><p className="fine">{calendarCopy[language].legend}</p><BalanceColorKey language={language}/></> :
        metric === "steps" && steps.status !== "ready" ? <p className="fine" role="status">{stepStatus}</p> :
        metric === "sleep" && sleep.status !== "ready" ? <p className="fine" role="status">{copy[sleep.status]}</p> :
          <p className="fine">{metric === "weight" ? "kg · " : ""}— {copy.empty}
            {metric === "steps" && (language === "en" ? " · 0 Explicit zero · Dashed border Partial day" : " · 0 明确零步 · 虚线框表示部分日")}
            {metric === "training" && (language === "en" ? " · * Some workout durations are missing" : " · * 部分训练未记录时长")}</p>}
      <div className={view === "quarter" ? "calendar-quarter" : ""}>
        {months.map((days) => <CalendarGrid key={days[0].day} days={days.map(withEvent)} selected={selected} today={today}
          monthLabel={view === "quarter" ? monthTitle(days[0].day, language) : undefined}
          select={(day) => { setSelected(day); setDetailOpen(true); }}/>)}
      </div>
    </section>
    {metric === "calories" && <CalendarBalanceTrend days={stats.days} today={today} tags={tags} selected={selected}
      open={(day) => { if (day <= today) { setSelected(day); setDetailOpen(true); } }}/>}
    {detailOpen && <CalendarDayDetails saveEvent={saveEvent} removeEvent={removeEvent} active={active} rows={rows} today={today} close={() => setDetailOpen(false)}
      night={nights.get(active.day)} step={stepsByDay.get(active.day)} stepStatus={steps.status} kg={weights.get(active.day)} sleepStatus={sleep.status}
      jump={(page) => { setDetailOpen(false); jump(page, active.day); }}
      addFood={(day) => { setDetailOpen(false); addFood(day); }} onFoodComplete={(complete) => onFoodComplete(active.day, complete)}/>}
  </div>;
}


// Use the calendar's existing day totals and day-detail modal.
function CalendarBalanceTrend({ days, today, selected, tags, open }: {
  days: CalendarDayStats[]; today: string; selected: string; tags: ReturnType<typeof flexibleMeals>; open: (day: string) => void;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const title = en ? "Daily calorie balance" : "每日热量平衡";
  const points = days.map((entry): PlotPoint => {
    const { day, foodCompletion, kcal } = entry;
    const live = day === today;
    const energy = calorieBalance(entry);
    const balance = energy.plotted;
    const meals = tags.filter((tag) => tag.day === day);
    const state = day > today ? "future" : balance === null ? "missing" : undefined;
    const goalStatus = dailyDeficitStatus(balance === null ? null : -balance, entry.shortfall !== null, day, today, entry.deficitGoal);
    const pointStatus = live ? "live" : foodCompletion === "manual" || foodCompletion === "smart" ? foodCompletion : "review";
    const valueLabel = (value: number | null) => value === null ? "—" : `${whole.format(value)} kcal`;
    return { day, values: [balance], valueLabel: balanceAmount(balance === null ? null : -balance, t), state, pointStatus,
      marker: flexibleMarker(meals),
      pointColor: goalStatus === "met" ? "var(--accent)" : "var(--muted)",
      details: state === "future" ? healthCopy[language].future : [
        live ? (en ? "In progress · estimated full-day burn" : "进行中 · 按全天预计消耗") : intakeStatus(entry, language),
        `${t("已记摄入")} ${valueLabel(kcal)}`,
        `${en ? "Estimated burn" : "估算消耗"} ${valueLabel(energy.fullDayBurn)}`,
        ...meals.map((meal) => `${t(MEAL_LABELS[meal.meal])} · ${valueLabel(meal.kcal)} · ${flexibleMarkerReason(meal, en)}`),
      ].join(" · "),
    };
  });
  return <section className="card padded analytics-card calendar-balance-trend">
    <CardHead title={title} icon="chart"/>
    {points.some((point) => point.values[0] !== null) ? <>
    <AnalyticsPlot points={points} series={[{ label: title, color: "var(--muted)" }]} label={title} unit="kcal" zero showEmptyAxis
      calendar selectedDay={selected} onOpenDay={open} showLegend={false} magnitude
      signWords={en ? { negative: "Deficit", positive: "Surplus" } : { negative: "缺口", positive: "盈余" }}/>
    <p className="fine flexible-legend">
      <i className="balance-key" data-goal="met"/>{en ? "In goal range" : "目标区间内"}
      <i className="balance-key" data-goal="neutral"/>{en ? "Outside goal range or provisional" : "区间外或暂估"}
      <i className="flexible-dot"/>{en ? "Flexible Meal" : "放纵餐"}
    </p>
    <p className="fine">{en ? "Solid points are manually complete; outlined points are smart-confirmed; faded points are incomplete. Dotted outlines mark live values." :
      "实心热量点为手动记全，空心为智能记全，浅色为未记全，虚线圈为实时估算。"}</p>
    </> : <p className="analytics-empty">{en ? "No calorie balance can be estimated for these dates yet." : "所选日期暂无可估算的热量平衡。"}</p>}
  </section>;
}
