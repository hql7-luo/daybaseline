"use client";

import type { StepIndex } from "../lib/steps";
import { useLanguage } from "./language";
import { analyticsRows } from "../lib/analytics";
import { useState } from "react";
import type { CalibrationResult } from "../lib/calibration";
import { compactDay } from "../lib/dates";
import type { LogRow, Profile, Row } from "../lib/model";
import { number } from "../lib/nutrition";
import { DEMO_EDITION } from "../lib/public-config";
import { datedWeighIns, trend, trendReview } from "../lib/trends";
import { currentWeightTrend, weightTrendCoverage, weightTrendLabel } from "../lib/weight-trend";
import { Button, CardHead, Empty, ErrorText, Field, IconButton, Modal } from "./ui";
import { WeightPlot } from "./weight-plot";
import { weightJumps } from "../lib/weight-jumps";
import type { SleepView } from "../lib/use-sleep";
import { WeightAnalysis } from "./weight-analysis";
import { TdeeCalibration } from "./tdee-calibration";

export function WeightModal({ today, date, initial, save, close }: {
  today: string; date?: string; initial?: LogRow<"weight">; save: (day: string, kg: number) => Promise<void>; close: () => void;
}) {
  const { t } = useLanguage();
  const [day, setDay] = useState(initial?.payload.day ?? date ?? today);
  const [value, setValue] = useState(initial ? String(initial.payload.kg) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try { await save(day, Number(value)); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal title={initial ? t("编辑体重") : t("记录体重")} close={close} footer={
    <Button variant="primary" icon="check" type="submit" form="weight-form" disabled={busy}>{busy ? t("正在保存…") : t("保存体重")}</Button>
  }>
    <form id="weight-form" className="form-stack" onSubmit={submit}>
      <Field label={t("日期")}><input required type="date" max={today} disabled={Boolean(initial)} value={day} onChange={(e) => setDay(e.target.value)}/></Field>
      <Field label={t("体重（kg）")}><input autoFocus type="number" inputMode="decimal" required min="25" max="500" step=".01"
        value={value} placeholder="78.0" onChange={(e) => setValue(e.target.value)}/></Field>
      <ErrorText>{error}</ErrorText>
    </form>
  </Modal>;
}

export function ProgressPage({ today, rows, records, profile, sleep, add, edit, remove, confirm, confirmCalibration, restoreCalibration, confirmSmartDays, steps }: {
  today: string; rows: LogRow<"weight">[]; records: Row[]; profile: Profile; sleep: SleepView; add: () => void; edit: (row: LogRow<"weight">) => void;
  remove: (row: LogRow<"weight">) => void; confirm: (day: string) => Promise<void>;
  steps: StepIndex; confirmCalibration: (proposal: CalibrationResult) => Promise<void>;
  confirmSmartDays?: (days: string[]) => Promise<void>;
  restoreCalibration: (index: number, entry?: NonNullable<Profile["energyCalibrations"]>[number]) => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const [days, setDays] = useState(30);
  const [visible, setVisible] = useState(12);
  const jumps = weightJumps(rows.map(({ payload }) => ({ day: payload.day, kg: payload.kg })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const actual = datedWeighIns(analyticsRows(records));
  const stats = trend(actual, today, profile);
  const currentTrend = currentWeightTrend(actual, today);
  const realWeights = rows.filter((row) => !row.sample);
  const exampleReview = DEMO_EDITION && !realWeights.length && rows.some((row) => row.sample);
  const review = trendReview(exampleReview ? actual : realWeights.map(({ payload }) => payload), today, profile);
  const reviewDirection = review?.adjustment ?? 0;
  async function handleReview() {
    if (!review?.day || busy) return;
    setBusy(true);
    setError("");
    try {
      await confirm(review.day);
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <div className="progress-layout">
    <section className="card padded card-priority">
      <CardHead title={t("体重变化")} icon="chart"><div className="segments compact" role="group" aria-label={t("体重图时间范围")}>
        {[14, 30, 90].map((value) => <button key={value} type="button" aria-pressed={value === days} onClick={() => setDays(value)}>{value} {t("天")}</button>)}
      </div></CardHead>
      <div className="progress-stats">
        <div><span>{t("最新体重")}</span><strong>{number.format(stats.current)} <small>kg</small></strong>
          <small>{stats.latest ? t`${compactDay(stats.latest.day, language)} 实测` : t("设置体重")}</small></div>
        <div><span>{t("7 日平均")}</span><strong>{stats.recent ? number.format(stats.recent.kg) : "—"} <small>kg</small></strong>
          <small>{stats.recent ? t`近 7 天记录 ${stats.recent.coverage} 次` : t("等待记录")}</small></div>
        <div><span>{language === "en" ? "Current weight trend" : "近期体重趋势"}</span><strong className="rate-value">{weightTrendLabel(currentTrend.kgPerWeek, language)}</strong>
          <small>{weightTrendCoverage(currentTrend, language)}</small></div>
        <div><span>{t("距离")} {number.format(profile.goalWeight)} kg</span><strong>{number.format(stats.remaining)} <small>kg</small></strong>
          <small>{stats.latest && stats.remaining === 0 ? t("已达到目标体重") : t`目标日期 ${compactDay(profile.goalDay, language, true)}`}</small></div>
      </div>
      <WeightPlot rows={stats.sorted} today={today} days={days} large/>
    </section>
    <div className="subpage-grid">
      <div className="dashboard-column">
        <TdeeCalibration records={records} profile={profile} today={today} steps={steps} confirm={confirmCalibration} restore={restoreCalibration} confirmSmart={confirmSmartDays}/>
        <section className="card padded">
          <CardHead title={language === "en" ? "Weight loss analysis" : "智能减脂分析"} icon="pulse">
            {exampleReview && <span className="fine">{language === "en" ? "Fictional example" : "模拟示例"}</span>}
          </CardHead>
          <WeightAnalysis rows={records} profile={profile} today={today} sleep={sleep} steps={steps}/>
          <details className="analytics-food-sources">
            <summary>{t("14 天趋势复盘")}</summary>
            {!review ? <p className="muted">{t("首次录入实际体重后，开始计算第一个 14 天周期。")}</p> :
              <>
                {review.day ? <p>{t("上次评估")} {compactDay(review.day, language)} · {weightTrendLabel(review.rate === null ? null : -review.rate, language)}</p> :
                  <p className="muted">{t("正在积累第一个周期的体重记录。")}</p>}
                {!exampleReview && reviewDirection !== 0 && <div className="review-suggestion">
                  <p>{language === "en"
                    ? `Weight loss was ${reviewDirection < 0 ? "slower" : "faster"} than your goal across two weeks. Compare the burn calibration and recovery before changing your goal.`
                    : `连续两周体重降幅${reviewDirection < 0 ? "低于" : "高于"}目标。调整缺口前，可先比较消耗校准与恢复情况。`}</p>
                  <a className="text-link" href="#settings">{language === "en" ? "Review deficit goal" : "查看缺口目标"}</a>
                  <Button variant="quiet" onClick={handleReview} disabled={busy}>{t("保留当前目标")}</Button>
                </div>}
                {review.day && (exampleReview || !reviewDirection) && <p className="fine">{exampleReview && review.rate !== null
                  ? (language === "en" ? "Compares the two weekly averages in this review period." : "比较这次复盘内相邻的两个 7 天均值。")
                  : t("需要连续两周都有可比趋势，每 7 天至少 3 次，覆盖至少 4 个日历日。")}</p>}
                <p className="fine">{t("下次评估")} {review.next}</p>
              </>}
            <ErrorText>{error}</ErrorText>
          </details>
        </section>
      </div>
      <section className="card padded">
        <CardHead title={t("称重记录")} icon="scale"/>
        {rows.length ? [...rows].sort((a, b) => b.payload.day.localeCompare(a.payload.day)).slice(0, visible).map((row) =>
          <div className="history-row" key={row.id}>
            <time dateTime={row.payload.day}>{compactDay(row.payload.day, language, true)}{jumps.has(row.payload.day) &&
              <span className="weight-jump-tag">{t("请核对")}</span>}</time><strong>{number.format(row.payload.kg)} kg</strong>
            <IconButton icon="edit" label={t`编辑 ${compactDay(row.payload.day, language, true)} 体重`} onClick={() => edit(row)}/>
            <IconButton icon="trash" label={t`删除 ${compactDay(row.payload.day, language, true)} 体重`} onClick={() => remove(row)}/>
          </div>) : <Empty icon="scale" title={t("还没有称重记录。")} action={<Button icon="plus" onClick={add}>{t("录入体重")}</Button>}/>}
        {rows.length > visible && <Button variant="quiet" onClick={() => setVisible(visible + 20)}>{t("显示更多")}</Button>}
      </section>
    </div>
  </div>;
}
