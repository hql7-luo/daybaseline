"use client";

import { useMemo } from "react";
import type { StepIndex } from "../lib/steps";
import { historicalEnergyStats, type CalendarDayStats } from "../lib/calendar";
import type { Language, Translate } from "../lib/locale";
import type { Profile, Row } from "../lib/model";
import { whole } from "../lib/nutrition";
import { useLanguage } from "./language";

export const energyCopy = {
  zh: {
    liveBalance: "截至现在的估算热量差", liveBurn: "截至现在估算消耗",
    projectedBurn: "全天预计消耗", projectedBalance: "全天预计消耗 − 已记摄入",
    knownBurn: "已知消耗估算", dailyBurn: "全天估算消耗",
    estimate: "估算热量差", completeEstimate: "热量差（饮食已记全）", noComparison: "—", intake: "已记摄入", goal: "建议摄入上限",
    complete: "饮食已记全", partial: "饮食可能未记全", empty: "暂无摄入记录",
    uncomputed: "部分食物待补营养", trainingPartial: "部分训练待估算",
    intakeRange: "建议全天摄入", intakeRangePartial: "按已知消耗的建议摄入",
    deficitRange: "目标缺口", averages: "估算日均热量差",
    rangeUnavailable: "目标缺口与当前消耗、最低摄入限制无法同时满足。可在设置中复核缺口目标。",
    averageNote: "截至所选日期的历史日。无可计算摄入的日期不计入平均。",
  },
  en: {
    liveBalance: "Est. balance so far", liveBurn: "Est. burn so far",
    projectedBurn: "Projected full-day burn", projectedBalance: "Projected burn − logged intake",
    knownBurn: "Est. known burn", dailyBurn: "Est. full-day burn",
    estimate: "Est. calorie balance", completeEstimate: "Balance estimate · complete food log", noComparison: "—", intake: "Logged intake", goal: "Suggested intake limit",
    complete: "Food log complete", partial: "Food log may be partial", empty: "No intake logged",
    uncomputed: "Food nutrition needs review", trainingPartial: "Some workouts need a burn estimate",
    intakeRange: "Suggested full-day intake",
    intakeRangePartial: "Suggested intake using known burn",
    deficitRange: "Deficit goal", averages: "Estimated daily balance",
    rangeUnavailable: "The deficit goal falls below the minimum intake for this burn estimate. Review the deficit goal in Settings.",
    averageNote: "Past days through the selected date. Days without calculable intake are excluded.",
  },
};

export function balanceKind(shortfall: number) {
  if (Math.round(Math.abs(shortfall)) === 0) return "持平";
  return shortfall > 0 ? "缺口" : "盈余";
}

export function balanceAmount(value: number | null, t: Translate) {
  return value === null ? "—" : `${t(balanceKind(value))} ${whole.format(Math.abs(value))} kcal`;
}

export function intakeStatus(day: CalendarDayStats, language: Language) {
  const copy = energyCopy[language];
  if (day.uncomputedFood) return copy.uncomputed;
  if (day.kcal === null) return copy.empty;
  if (day.foodCompletion === "manual") return language === "en" ? "Manually confirmed" : "手动确认记全";
  if (day.foodCompletion === "smart") return language === "en" ? "Smart confirmation · inferred" : "智能确认记全 · 推断";
  return language === "en" ? "Review needed" : "待核对";
}

export function historyBalance(day: CalendarDayStats) {
  return day.shortfall ?? day.estimatedBalance;
}

// Today's estimate uses the hours elapsed. Previous days use the full day's known activity.
export function EnergyMeasures({ day, isToday }: { day: CalendarDayStats; isToday: boolean }) {
  const { language, t } = useLanguage();
  const copy = energyCopy[language];
  const burnLabel = day.energy?.unestimatedWorkouts ? copy.knownBurn : copy.dailyBurn;
  const measures = [
    { label: copy.intake, value: day.kcal },
    isToday ? { label: copy.liveBurn, value: day.accumulatedBurn } : { label: day.targetSaved ? t("摄入目标") : copy.goal, value: day.target },
    { label: isToday ? copy.projectedBurn : burnLabel, value: day.expenditure },
  ];
  return <>
    <dl className="energy-measures">{measures.map(({ label, value }) => <div key={label}>
      <dt>{label}</dt><dd>{value === null ? "—" : <>{whole.format(value)} <small>kcal</small></>}</dd>
    </div>)}</dl>
    {isToday && <dl className="energy-reference">
      <div><dt>{copy.projectedBalance}</dt><dd>{balanceAmount(day.projectedBalance, t)}</dd></div>
      <div><dt>{copy.goal}</dt><dd>{day.target === null ? "—" : `${whole.format(day.target)} kcal`}</dd></div>
    </dl>}
  </>;
}

// Derive today's recommendation from the confirmed deficit range and completed workouts.
export function IntakeSuggestion({ day }: { day: CalendarDayStats }) {
  const { language } = useLanguage();
  const copy = energyCopy[language];
  const { energy, intakeRange, deficitGoal } = day;
  if (day.expenditure === null) return null;
  const label = energy?.unestimatedWorkouts ? copy.intakeRangePartial : copy.intakeRange;
  return <div className="intake-suggestion">
    {intakeRange ? <p><span>{label}</span>
      <strong>{whole.format(intakeRange.min)}{intakeRange.min !== intakeRange.max && `–${whole.format(intakeRange.max)}`} kcal</strong></p> :
      <p>{copy.rangeUnavailable}</p>}
    <small>{copy.deficitRange} {whole.format(deficitGoal.min)}–{whole.format(deficitGoal.max)} kcal</small>
  </div>;
}

// Averages share the historical calculation and keep its coverage next to each figure.
export function BalanceAverages({ rows, profile, day, today, steps, recentWeek, recentMonth, embedded = false }: {
  rows: Row[]; profile: Profile; day: string; today: string; steps: StepIndex;
  recentWeek?: ReturnType<typeof historicalEnergyStats>; recentMonth?: ReturnType<typeof historicalEnergyStats>; embedded?: boolean;
}) {
  const { language, t } = useLanguage();
  const copy = energyCopy[language];
  const periods = useMemo(() => [recentWeek ?? historicalEnergyStats(rows, profile, day, today, 7, steps),
    recentMonth ?? historicalEnergyStats(rows, profile, day, today, 30, steps)], [rows, profile, day, today, steps, recentWeek, recentMonth]);
  const content = <>
    <dl>{periods.map(({ window, estimatedDays, estimatedAverage, manualDays, smartDays, goalStatus, checkedDays, autoChecked }:
      ReturnType<typeof historicalEnergyStats> & { checkedDays?: number; autoChecked?: number }) => <div key={window}>
      <dt>{language === "en" ? `${window} days` : `近 ${window} 天`}</dt>
      <dd>{balanceAmount(estimatedAverage, t)}
        <small>{checkedDays !== undefined && autoChecked !== undefined ? (language === "en"
          ? `${estimatedDays}/${window} estimated · ${autoChecked} auto-checked · ${checkedDays-autoChecked} manually confirmed`
          : `估算 ${estimatedDays}/${window} 天 · 智能核对 ${autoChecked} 天 · 人工确认 ${checkedDays-autoChecked} 天`)
          : language === "en" ? `${estimatedDays}/${window} estimated · ${manualDays} manually complete · ${smartDays} smart complete` :
          `估算 ${estimatedDays}/${window} 天 · 人工确认 ${manualDays} 天 · 智能确认 ${smartDays} 天`}</small>
        {goalStatus === "provisional" && <small>{language === "en" ? "Provisional estimate" : "暂估"}</small>}
      </dd>
    </div>)}</dl>
    <p className="fine">{copy.averageNote}</p>
  </>;
  return embedded ? <div className="energy-averages">{content}</div> :
    <details className="energy-breakdown energy-averages" open><summary>{copy.averages}</summary>{content}</details>;
}
