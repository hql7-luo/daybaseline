"use client";

import type { StepIndex } from "../lib/steps";
import { useMemo, useState } from "react";
import { reviewTdeeCalibrations, type CalibrationResult } from "../lib/calibration";
import { calendarStats } from "../lib/calendar";
import { compactDay, dateRangeLabel } from "../lib/dates";
import { activeCalibration, suggestedIntake } from "../lib/energy";
import type { CalibrationWindow, Profile, Row } from "../lib/model";
import { DEMO_EDITION } from "../lib/public-config";
import { sampleCalibrationRows } from "../lib/sample";
import { number, whole } from "../lib/nutrition";
import { weightTrendLabel } from "../lib/weight-trend";
import { useLanguage } from "./language";
import { Button, CardHead, ErrorText, Modal } from "./ui";

const windows = [14, 30] as const;
const signedWeight = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
const copyByLanguage = {
  zh: {
    title: "日消耗校准", window: "校准时间范围", complete: "完整饮食日", weighIns: "称重天数",
    intake: "完整日平均摄入", trend: "校准期体重趋势", training: "日均训练额外消耗",
    tdee: "估算日均总消耗", baseline: "日常消耗基准", todayIntake: "今天的建议摄入",
    food: "饮食记全后，可在饮食页或日历标记。这些日期会用于校准。",
    weight: "称重需分布在前后两半，并覆盖大部分时间范围。",
    workouts: "请补齐已完成训练的时长或确认额外消耗。",
    invalid: "当前记录无法估出有效消耗，请核对摄入和体重。",
    method: "校准以完整日平均摄入和 14 或 30 天的体重趋势估算总消耗，再扣除日均训练额外消耗，得到日常消耗基准。",
    review: "查看校准建议", confirm: "确认应用校准", applied: "已应用此估算",
    effective: "新基准从今天起用于估算消耗和建议摄入。",
  },
  en: {
    title: "Daily burn calibration", window: "Calibration window", complete: "Complete food days", weighIns: "Weigh-in days",
    intake: "Average complete-day intake", trend: "Calibration weight trend", training: "Average extra workout burn",
    tdee: "Estimated average daily burn", baseline: "Daily burn baseline", todayIntake: "Suggested intake today",
    food: "You can mark days complete in Food or Calendar once everything is logged. Calibration uses those days.",
    weight: "Weigh-ins need to span most of the window, with measurements in both halves.",
    workouts: "Add durations or confirm extra burn for completed workouts.",
    invalid: "These logs could not produce a usable burn estimate. Check the intake and weight entries.",
    method: "Calibration uses the weight slope across the selected 14 or 30 days and average complete-day intake. It subtracts average extra workout burn to get the baseline.",
    review: "Review calibration", confirm: "Apply calibration", applied: "Estimate applied",
    effective: "The new baseline is used from today for burn estimates and suggested intake.",
  },
};

function kcal(value: number | null) {
  return value === null ? "—" : `${whole.format(value)} kcal`;
}

function range(value: ReturnType<typeof suggestedIntake>) {
  if (!value) return "—";
  return value.min === value.max ? kcal(value.min) : `${whole.format(value.min)}–${whole.format(value.max)} kcal`;
}

export function TdeeCalibration({ records, profile, today, confirm, restore, confirmSmart, steps }: {
  records: Row[]; profile: Profile; today: string; steps: StepIndex; confirm: (proposal: CalibrationResult) => Promise<void>;
  restore: (index: number, entry?: NonNullable<Profile["energyCalibrations"]>[number]) => Promise<void>;
  confirmSmart?: (days: string[]) => Promise<void>;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const copy = copyByLanguage[language];
  const [days, setDays] = useState<CalibrationWindow>(14);
  const [pending, setPending] = useState<CalibrationResult | null>(null);
  const [restoreIndex, setRestoreIndex] = useState<number | null>(null);
  const [smartReview, setSmartReview] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const example = DEMO_EDITION && records.some(({ sample }) => sample)
    && !records.some(({ sample, kind, payload }) => !sample && payload !== null && ["food", "weight", "workout"].includes(kind));
  const exampleRows = useMemo(() => example ? sampleCalibrationRows(today, records) : null, [example, records, today]);
  const reviewed = useMemo(() => reviewTdeeCalibrations(exampleRows ?? records, profile, today, example, steps),
    [exampleRows, records, profile, today, example, steps]);
  const result = reviewed.find((entry) => entry.days === days)!;
  const review = result.review!;
  const history = profile.energyCalibrations ?? [];
  const restoreEntry = restoreIndex === null ? undefined : history[restoreIndex];
  const historyTitle = en ? "Calibration history" : "消耗校准历史";
  const active = activeCalibration(profile, today);
  const alreadyApplied = active?.fromDay === today && active.days === days &&
    active.tdee === result.suggestion?.tdee && active.baseline === result.suggestion?.baseline &&
    active.walkingAdjustment === result.suggestion?.walkingAdjustment;

  // Show how the proposed baseline changes today's estimate before the user saves it.
  const candidate = pending?.suggestion;
  const current = candidate ? calendarStats(records, profile, today, today, today, undefined, steps).days[0] : null;
  const candidateProfile = pending && candidate ? { ...profile, energyCalibrations: [
    ...(profile.energyCalibrations ?? []), { ...candidate, fromDay: today, days: pending.days },
  ] } : null;
  const newIntake = candidateProfile
    ? calendarStats(records, candidateProfile, today, today, today, undefined, steps).days[0].intakeRange : null;
  const evidence = [
    { label: en ? "Manually confirmed" : "手动确认记全", value: `${result.completeFoodDays}/${days}` },
    ...(result.smartFoodDays ? [{ label: en ? "Smart confirmations excluded" : "智能确认 · 未纳入校准",
      value: String(result.smartFoodDays) }] : []),
    ...(result.uncertainFoodDays ? [{ label: en ? "Days with substantial estimates" : "估算较多的记全日",
      value: String(result.uncertainFoodDays) }] : []),
    { label: copy.weighIns, value: `${result.weightDays}/${days}` },
    { label: copy.intake, value: kcal(result.averageIntake) },
    { label: copy.trend, value: weightTrendLabel(result.weightChangeKgPerWeek, language) },
    { label: copy.training, value: kcal(result.averageTraining) },
    { label: copy.tdee, value: kcal(result.estimatedTdee) },
  ];
  const minimum = en ? `Needs ${result.requiredFoodDays} complete food days and ${result.requiredWeightDays} weigh-in days.` :
    `至少需要 ${result.requiredFoodDays} 天完整饮食记录和 ${result.requiredWeightDays} 天称重记录。`;
  const reasons = {
    "food-coverage": copy.food,
    "weight-coverage": copy.weight,
    "workout-coverage": en ? `${result.missingTrainingDays} days have missing workout data. ${copy.workouts}` :
      `有 ${result.missingTrainingDays} 天训练资料未齐。${copy.workouts}`,
    "invalid-estimate": copy.invalid,
    "cross-check": en ? "The other window needs more comparable data before applying a calibration." : "另一个窗口的可比数据暂时不足，先保留现有基准。",
    "window-disagreement": en ? "The windows disagree after accounting for recorded training. Check intake, weigh-ins and recent routine changes." : "计入已记录训练后，两窗口仍有明显差异。可核对饮食、称重及近期作息变化。",
    "food-representativeness": en ? "Complete food days are concentrated in part of the window or underrepresent weekends." : "完整饮食日集中在部分时段，或周末覆盖不足。",
    "weight-variation": en ? "Several weigh-ins or the latest weigh-in depart from the trend. Wait for more comparable measurements." : "近期或多次称重偏离趋势，待多几次相近条件下的称重再判断。",
    "health-context": en ? "Travel, illness or schedule disruptions cover several days in the comparison." : "对照窗口中有多天旅行、生病或作息异常。",
    "activity-shift": en ? "Recorded training or daily steps changed substantially across the two periods." : "前后两个时段的训练或步数发生较大变化。",
  };

  async function apply() {
    if (!pending || busy) return;
    setBusy(true);
    setError("");
    try { await confirm(pending); setPending(null); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  async function applySmart() {
    if (!smartReview || !confirmSmart || busy) return;
    setBusy(true);
    setError("");
    try { await confirmSmart(smartReview); setSmartReview(null); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  async function applyRestore() {
    if (restoreIndex === null || busy) return;
    setBusy(true);
    setError("");
    try { await restore(restoreIndex, restoreEntry); setRestoreIndex(null); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <section className="card padded form-stack calibration-card">
    <CardHead title={copy.title} icon="pulse">
      <div className="segments compact" role="group" aria-label={copy.window}>
        {windows.map((window) => <button type="button" key={window} aria-pressed={window === days}
          onClick={() => setDays(window)}>{window} {t("天")}</button>)}
      </div>
    </CardHead>
    <p className="fine">{example && (en ? "Fictional calibration example · " : "模拟校准示例 · ")}{dateRangeLabel(result.start, result.end, language)}</p>
    <dl className="calibration-evidence">
      {evidence.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <p className="fine">{en ? "Confidence" : "可信程度"} · {review.confidence === "supported" ? (en ? "Supported" : "依据较充分")
      : review.confidence === "moderate" ? (en ? "Moderate" : "中等") : (en ? "Low" : "较低")}
      {review.gap !== null && ` · 14/30 ${en ? "day difference" : "天估算差"} ${kcal(review.gap)}`}</p>
    <details className="analytics-food-sources">
      <summary>{en ? "How calibration works" : "校准计算口径"}</summary>
      <p className="fine">{copy.method}</p>
      <p className="fine">{en ? "14 days / 30 days" : "14 天 / 30 天"} · {reviewed.map(({ estimatedTdee }) => kcal(estimatedTdee)).join(" / ")}</p>
      <p className="fine">{en ? "Recent vs. prior daily activity" : "近期较前期日均活动变化"} · {signedWeight.format(review.trainingChange)} kcal
        {review.stepChange !== null && ` · ${signedWeight.format(review.stepChange)} ${en ? "steps" : "步"}`}</p>
      {review.events.days > 0 && <p className="fine">{en ? `Travel, illness or schedule disruption on ${review.events.days} days.` : `窗口内有 ${review.events.days} 天记录了旅行、生病或作息异常。`}</p>}
      {review.historyCheck && <p className="fine">{en ? "Prior calibration, modeled / observed weight change" : "上次校准后估算 / 实际体重趋势"} · {review.historyCheck.from} · {[review.historyCheck.predicted, review.historyCheck.observed]
        .map((value) => signedWeight.format(value)).join(" / ")} {en ? "kg/week" : "kg/周"} · {en ? "error" : "误差"} {signedWeight.format(review.historyCheck.error)}</p>}
      {review.limited && <p className="fine">{en ? "The proposed baseline change is capped for this confirmation." : "本次建议的基准调整已限制幅度。"} </p>}
      <p className="fine">{en ? `Full step records: ${result.completeStepDays}/${days} days. ` : `全天步数覆盖 ${result.completeStepDays}/${days} 天。`}
        {result.walkingAdjustment === undefined
          ? (en ? "Walking stays in the measured baseline when either window has a missing or overlapping estimate." : "任一窗口步数覆盖不足或无法排除运动重叠时，步行保留在校准基准中。")
          : (en ? `The baseline excludes ${kcal(result.walkingAdjustment)} per day of separately estimated walking.`
            : `基础消耗扣除可单独估算的日均步行消耗 ${kcal(result.walkingAdjustment)}。`)}</p>
    </details>
    {result.reason && <p className="fine">{reasons[result.reason]}
      {(result.reason === "food-coverage" || result.reason === "weight-coverage") && (en ? ` ${minimum}` : minimum)}</p>}
    {!example && confirmSmart && result.smartFoodDays > 0 && <div><Button onClick={() => { setError(""); setSmartReview(result.smartDays); }}>
      {en ? `Review ${result.smartFoodDays} smart-confirmed days` : `核对 ${result.smartFoodDays} 天智能确认`}</Button></div>}
    {active && <p className="fine">{en ? `Active since ${active.fromDay}` : `${active.fromDay} 起使用`}
      {` · ${copy.baseline} ${kcal(active.baseline)}`}</p>}
    {result.suggestion && <div><Button icon="check" disabled={alreadyApplied}
      onClick={() => { setError(""); setPending(result); }}>{alreadyApplied ? copy.applied : copy.review}</Button></div>}
    {!example && history.length > 0 && <details className="analytics-food-sources">
      <summary>{historyTitle}</summary>
      <ul className="feature-entry-list">{history.map((entry, index) => <li key={index}>
        {entry.fromDay} · {entry.formula ? (en ? "Formula baseline" : "公式基准") : kcal(entry.baseline)}
        <Button onClick={() => { setError(""); setRestoreIndex(index); }}>{en ? "Restore" : "恢复"}</Button>
      </li>).reverse()}</ul>
      {active && <Button onClick={() => { setError(""); setRestoreIndex(-1); }}>{en ? "Restore formula baseline" : "恢复公式基准"}</Button>}
    </details>}
    {restoreIndex !== null && <Modal title={historyTitle} close={() => { if (!busy) setRestoreIndex(null); }} footer={
      <><Button disabled={busy} onClick={() => setRestoreIndex(null)}>{t("取消")}</Button>
        <Button variant="primary" disabled={busy} onClick={applyRestore}>{en ? "Confirm restore" : "确认恢复"}</Button></>
    }>
      <p>{restoreEntry && !restoreEntry.formula ? restoreEntry.fromDay + " · " + kcal(restoreEntry.baseline)
        : (en ? "Formula baseline" : "公式基准")}</p>
      <p className="fine">{copy.effective}</p>
      <ErrorText>{error}</ErrorText>
    </Modal>}
    {smartReview && <Modal title={en ? "Count smart-confirmed days" : "把智能确认日算进校准"} close={() => { if (!busy) setSmartReview(null); }} footer={
      <><Button disabled={busy} onClick={() => setSmartReview(null)}>{t("取消")}</Button>
        <Button variant="primary" disabled={busy} onClick={applySmart}>{busy ? t("正在保存…") : (en ? "Mark as complete" : "全部标为手动记全")}</Button></>
    }>
      <p>{smartReview.map((day) => compactDay(day, language)).join("、")}</p>
      <p className="fine">{en ? "Mark these days complete only if every meal was logged. They will then count toward calibration. You can reopen any day from the calendar."
        : "只有每餐都记了，才把这些天标为手动记全。标记后会计入校准，之后也可以在日历里逐天取消。"}</p>
      <ErrorText>{error}</ErrorText>
    </Modal>}
    {pending && candidate && <Modal title={copy.review} close={() => { if (!busy) setPending(null); }} footer={
      <><Button disabled={busy} onClick={() => setPending(null)}>{t(example ? "关闭" : "取消")}</Button>
        {!example && <Button variant="primary" disabled={busy} onClick={apply}>{busy ? t("正在保存…") : copy.confirm}</Button>}</>
    }>
      <p className="fine">{dateRangeLabel(pending.start, pending.end, language)} · {copy.tdee} {kcal(candidate.tdee)}</p>
      <dl className="calibration-evidence">
        <div><dt>{copy.baseline}</dt><dd>{kcal(current?.energy?.baseline ?? null)} → {kcal(candidate.baseline)}</dd></div>
        <div><dt>{copy.todayIntake}</dt><dd>{range(current?.intakeRange ?? null)} → {range(newIntake)}</dd></div>
      </dl>
      <p className="fine">{t("蛋白质")} {number.format(profile.protein)} g / {t("天")} · {example ? (en ? "Example values" : "以上为示例") : copy.effective}</p>
      <ErrorText>{error}</ErrorText>
    </Modal>}
  </section>;
}
