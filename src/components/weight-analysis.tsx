"use client";

import { compactDay, dateRangeLabel, shiftDay } from "../lib/dates";
import { EventContext } from "./health-events";

import type { StepIndex } from "../lib/steps";
import { useMemo } from "react";
import { number } from "../lib/nutrition";
import { balanceAmount } from "./energy-balance";
import { analyzeWeight } from "../lib/weight-analysis";
import { weightTrendCoverage, weightTrendLabel } from "../lib/weight-trend";
import type { Profile, Row } from "../lib/model";
import type { SleepView } from "../lib/use-sleep";
import { useLanguage } from "./language";

const states = {
  goal: ["达到目标", "Goal reached"], "on-track": ["进度符合预期", "On track"],
  slow: ["减重速度偏慢", "Slower than planned"], plateau: ["可能进入平台期", "Possible plateau"],
  fast: ["减重速度偏快", "Faster than planned"], insufficient: ["进度判断数据不足", "Not enough data to assess progress"],
  mixed: ["长短期趋势不一致", "Mixed trend"],
};
const suggestions: Record<string, [string, string]> = {
  maintain: ["维持当前计划，下周用相同条件的称重和饮食记录再对照。", "Keep the current plan and compare weight and food logs under similar conditions next week."],
  weigh: ["起床后在相近条件下每周称重至少 3 次，分散在不同天。", "Weigh at least three times a week on separate days under similar morning conditions."],
  "record-intake": ["先补记饮料、调料和零食，并确认完整饮食日，再用下一周均重判断。", "Log drinks, sauces and snacks, mark complete days, then check the next weekly average."],
  "check-plateau": ["再观察一周。先核对完整饮食与 TDEE 校准，再考虑是否调整目标。", "Check another week. Review complete food logs and your TDEE calibration before considering a target change."],
  observe: ["继续按相近条件记录，等均重趋势更一致后再复盘。", "Keep logging under similar conditions and reassess once the rolling averages agree."],
  protein: ["近期蛋白质低于目标，先在下一餐安排一份常吃的蛋白质食物。", "Protein has fallen below target recently. Include a familiar protein food in your next meal."],
  sleep: ["为接下来几晚留足睡眠时间，再对照恢复和训练表现。", "Leave time for sleep over the next few nights, then compare recovery and training performance."],
  "review-pace": ["先检查完整饮食日、估算缺口和近期恢复，再决定是否调整目标。", "Review complete food days, estimated deficits and recent recovery before deciding on a target change."],
  "review-recovery": ["近期可比力量表现持续回落或恢复压力较高，先复核实际摄入、缺口和恢复。", "Comparable lifts declined repeatedly or recovery is under strain. Review intake, the current deficit and recovery."],
};

export function WeightAnalysis({ rows, profile, today, sleep, steps }: { rows: Row[]; profile: Profile; today: string; sleep: SleepView; steps: StepIndex }) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const result = useMemo(() => analyzeWeight(rows, profile, today, sleep.nights, sleep.status === "demo",
    sleep.status === "ready" || sleep.status === "demo", steps), [rows, profile, today, sleep.nights, sleep.status, steps]);
  const delta = result.deadline;
  const goalTiming = delta && (delta.minDays > 0 ? (en ? `${delta.minDays}–${delta.maxDays} days late` : `比目标晚 ${delta.minDays}–${delta.maxDays} 天`)
    : delta.maxDays < 0 ? (en ? `${-delta.maxDays}–${-delta.minDays} days early` : `比目标早 ${-delta.maxDays}–${-delta.minDays} 天`)
      : en ? "Target date falls within the range" : "原定目标日期在预测范围内");
  return <div className="analytics-group">
    <strong>{states[result.status][en ? 1 : 0]}</strong>
    <div className="analytics-stats">
      <div><span>{en ? "Progress toward goal" : "距目标的进度"}</span><strong>{result.progress !== null
        ? `${number.format(result.progress)}%` : result.remaining !== null ? `${number.format(result.remaining)} kg ${en ? "remaining" : "待减"}` : "—"}</strong></div>
      <div><span>{en ? "Estimated weekly change" : "实际每周趋势"}</span><strong>{weightTrendLabel(result.currentTrend.kgPerWeek, language)}</strong>
        <span>{weightTrendCoverage(result.currentTrend, language)}</span>
        <span>{en ? "Planned loss" : "计划减重"} {number.format(result.goal.min)}–{number.format(result.goal.max)} kg/{en ? "wk" : "周"}</span></div>
    </div>
    <p className="fine">{en ? "Goal date" : "目标日期"} {compactDay(profile.goalDay, language, true)} · {result.forecast
      ? `${en ? "Estimated" : "预计"} ${dateRangeLabel(result.forecast.from, result.forecast.to, language)} · ${goalTiming}`
      : en ? "No reliable arrival range yet" : "暂无法给出可信的达标区间"}</p>
    <ul className="fine list-disc pl-4">{result.advice.map((id) => <li key={id}>{suggestions[id][en ? 1 : 0]}</li>)}</ul>
    <EventContext rows={rows} from={shiftDay(today, -29)} through={today}/>
    <details className="analytics-food-sources">
      <summary>{en ? "Trend and log coverage" : "趋势与覆盖依据"}</summary>
      <p className="fine">{en ? "Uses weighed dates across each window and a supported 7-day average, with weekly bounds widened to reflect uncertainty." :
        "根据各窗口内分散的称重和有足够记录的 7 天均重估算，预测以周为单位并保留波动余量。"}</p>
      <p className="fine">{result.windows.map(({ days, count, loss }) => `${days} ${en ? "days" : "天"}: ${weightTrendLabel(loss === null ? null : -loss, language)} (${count} ${en ? "readings" : "次"})`).join(" · ")}</p>
      <p className="fine">{en ? "30-day estimated balance" : "近 30 天估算热量差"} {balanceAmount(result.energy.estimatedAverage, t)}
        {" · "}{result.energy.estimatedDays}/30 {en ? "estimated days" : "可估算日"} · {result.energy.confirmedDays}/30 {en ? "comparable days" : "完整可比较日"}</p>
    </details>
  </div>;
}
