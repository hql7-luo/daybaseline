"use client";

import { EventContext } from "./health-events";

import type { StepIndex } from "../lib/steps";
import { useState } from "react";
import { compactDay, dateTitle, isDay, shiftDay } from "../lib/dates";
import { sleepDay, sleepClock, sleepDuration, sleepStamp, sleepSyncFreshness, sleepTrend, type Night } from "../lib/sleep";
import { recordsOf, type Profile, type Row, type SleepSegments } from "../lib/model";
import type { SleepView } from "../lib/use-sleep";
import { HealthAdvice } from "./health-advice";
import { SleepAnalytics } from "./sleep-analytics";
import { AdditionalSleep, SleepSegmentEditor } from "./sleep-segments";
import { SleepTrendPlot } from "./sleep-trend-plot";
import { SleepScoreBasis, SleepScoreSummary } from "./sleep-score";
import type { SaveTrainingCycle } from "./training-cycle";
import { SLEEP_STAGES, sleepGuidance, sleepQuality, sleepStages } from "../lib/sleep-quality";
import { useLanguage } from "./language";
import { CardHead } from "./ui";

const names = {
  core: { zh: "核心", en: "Core" }, deep: { zh: "深睡", en: "Deep" },
  rem: { zh: "REM", en: "REM" }, awake: { zh: "清醒", en: "Awake" },
};

function SleepDetails({ night, stages }: { night: Night; stages: boolean }) {
  const { language } = useLanguage();
  const en = language === "en";
  const combined = sleepStages(night).includesAdditionalSleep;
  const values = { core: night.core_minutes, deep: night.deep_minutes, rem: night.rem_minutes, awake: night.awake_minutes };
  return <>
    <div className="sleep-summary">
      <div className="sleep-number">{sleepDuration(night.asleep_minutes, en)}</div>
      <dl className="sleep-details">
        <div><dt>{en ? "Asleep" : "入睡"}</dt><dd>{sleepClock(night.start_at)}</dd></div>
        <div><dt>{en ? "Wake" : "起床"}</dt><dd>{sleepClock(night.end_at)}</dd></div>
      </dl>
    </div>
    {combined && <p className="sleep-caption">{en ? "Total includes sleep outside the recorded overnight interval." : "合计时长包含夜间起止区间以外的睡眠。 "}</p>}
    {stages && <>
      <p className="sleep-caption">{en ? "Apple Watch estimates" : "Apple Watch 阶段估算"}</p>
      <div className="sleep-stages">
        {Object.entries(values).map(([key, minutes]) => <div key={key}>
          <i className={key} aria-hidden="true"/><span>{names[key as keyof typeof names][language]}</span>
          <strong>{minutes === null ? "—" : sleepDuration(minutes, en)}</strong>
        </div>)}
      </div>
      {(night.resting_hr !== null || night.hrv_ms !== null) && <dl className="sleep-details sleep-vitals">
        {night.resting_hr !== null && <div><dt>{en ? "Resting heart rate" : "静息心率"}</dt><dd>{night.resting_hr} bpm</dd></div>}
        {night.hrv_ms !== null && <div><dt>HRV</dt><dd>{night.hrv_ms} ms</dd></div>}
      </dl>}
    </>}
  </>;
}

// Use the recorded asleep stages and leave the remaining time unclassified.
function SleepStageScale({ night }: { night: Night }) {
  const { language } = useLanguage();
  const en = language === "en";
  const entries = [
    { stage: "core", minutes: night.core_minutes, label: names.core[language] },
    { stage: "deep", minutes: night.deep_minutes, label: names.deep[language] },
    { stage: "rem", minutes: night.rem_minutes, label: names.rem[language] },
  ].flatMap(({ stage, minutes, label }) =>
    typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0 ? [{ stage, minutes, label }] : []);
  const classified = entries.reduce((sum, item) => sum + item.minutes, 0);
  if (!classified || classified > night.asleep_minutes + 2) return null;
  const remaining = night.asleep_minutes - classified;
  if (remaining > 0) entries.push({ stage: "unclassified", minutes: remaining, label: en ? "Unclassified" : "未分期" });
  const text = entries.map(({ label, minutes }) => `${label} ${sleepDuration(minutes, en)}`).join(en ? ", " : "、");
  return <div className="sleep-stage-scale">
    <p className="sleep-caption">{en ? "Estimated sleep stages" : "睡眠阶段估算"}</p>
    <div className="sleep-stage-bar" role="img" aria-label={(en ? "Asleep stages. " : "睡眠阶段。") + text}>
      {entries.map(({ stage, minutes }) => <span key={stage} data-stage={stage} style={{ flexGrow: minutes }}/>)}
    </div>
    <ul className="sleep-stage-key">{entries.map(({ stage, label, minutes }) => <li key={stage}>
      <span><i data-stage={stage} aria-hidden="true"/>{label}</span>
      <strong>{sleepDuration(minutes, en)}</strong>
    </li>)}</ul>
  </div>;
}

function SleepEmpty({ status }: Pick<SleepView, "status">) {
  const { language } = useLanguage();
  const en = language === "en";
  if (status === "signed-out") return <a className="text-link" href="#settings">{en ? "Sign in to see your sleep" : "登录后查看睡眠"}</a>;
  return <p className="muted" role="status">{status === "loading" ? (en ? "Reading sleep…" : "正在读取睡眠…") :
    status === "error" ? (en ? "Could not read sleep for this date." : "暂时无法读取这一天的睡眠。") :
      (en ? "No synced sleep for this date yet." : "这一天暂无已同步睡眠。")}</p>;
}

// Use one assessment for the overview, the nightly report, and the Connector.
function SleepFindings({ quality, trainingToday }: { quality: ReturnType<typeof sleepQuality>; trainingToday: boolean }) {
  const { language } = useLanguage();
  const en = language === "en";
  const minutes = (value: number | null) => value === null ? "—" : sleepDuration(Math.round(value), en);
  const comparisons = [
    [en ? "Total sleep" : "睡眠总时长", quality.measures.total, "minutes"],
    [en ? "Awake" : "清醒", quality.measures.awake, "minutes"],
    [en ? "Measured time-in-bed efficiency" : "按实际卧床时间计算的睡眠效率", quality.measures.efficiency, "%"],
    [en ? "Estimated onset-to-wake asleep share" : "入睡至起床区间的估算睡眠占比", quality.measures.asleepShare, "%"],
    [en ? "Resting HR" : "静息心率", quality.measures.heart, "bpm"],
    ["HRV", quality.measures.hrv, "ms"],
  ] as const;
  const display = (value: number | null, unit: string) => unit === "minutes" ? minutes(value) :
    value === null ? "—" : `${Math.round(value * 10) / 10} ${unit}`;
  return <>
    <ul className="sleep-quality-points">{sleepGuidance(quality, trainingToday, new Date()).map((finding) =>
      <li key={finding.code}>{en ? finding.en : finding.zh}</li>)}</ul>
    <details className="energy-breakdown sleep-quality-details">
      <summary>{en ? "Quality analysis & personal baseline" : "睡眠质量与个人基线"}</summary>
      <SleepScoreBasis score={quality.score} en={en}/>
      <dl className="sleep-metrics">{quality.windows.map((period) => <div key={period.days}>
        <dt>{en ? `Last ${period.days} days` : `近 ${period.days} 天`} · {period.nights}/{period.days}</dt>
        <dd>{minutes(period.average_minutes)}</dd>
        {period.bedtime && period.wake && <small>{period.bedtime.typical} → {period.wake.typical}</small>}
      </div>)}</dl>
      <p className="fine">{en ? "Median from the last 7 days compared with the preceding 23 days. Counts show available readings." :
        "比较近 7 天与之前 23 天的个人中位数，括号为可用记录数。"}</p>
      <dl className="sleep-vitals">{SLEEP_STAGES.map((stage) => {
        const metric = quality.measures[stage];
        const share = metric.share;
        const descriptions = {
          composition: en ? "Sustained change in share" : "占比持续变化",
          duration: en ? "Minutes changed with total sleep; no sustained share shift" : "时长随总睡眠变化，占比未持续偏离",
          minutes_only: en ? "Minutes changed; share inconclusive" : "时长有变化，占比证据不足",
        };
        return <div key={stage}><dt>{stage === "core" ? (en ? "Core" : "核心") : stage === "deep" ? (en ? "Deep" : "深睡") : "REM"}</dt>
          <dd>{minutes(metric.recent)} ({metric.recent_nights}) · {minutes(metric.baseline)} ({metric.baseline_nights})</dd>
          <dd>{display(share.recent, "%")} ({share.recent_nights}) · {display(share.baseline, "%")} ({share.baseline_nights})</dd>
          {metric.interpretation && <dd><small>{descriptions[metric.interpretation]}</small></dd>}
        </div>;
      })}</dl>
      <dl className="sleep-vitals">{comparisons.map(([label, metric, unit]) => <div key={label}>
        <dt>{label}</dt><dd>{display(metric.recent, unit)} ({metric.recent_nights}) · {display(metric.baseline, unit)} ({metric.baseline_nights})</dd>
      </div>)}</dl>
      {(quality.context.loaded_sessions_7_days > 0 || quality.context.events.length > 0) && <p className="fine">
        {en ? `Context over 7 days · ${quality.context.loaded_sessions_7_days} longer or vigorous workouts · ${quality.context.events.length} event types` :
          `近 7 天背景 · 较长或高强度训练 ${quality.context.loaded_sessions_7_days} 次 · 健康事件 ${quality.context.events.length} 类`}
      </p>}
      <p className="fine">{en ? "Watch stages are estimates. Efficiency requires measured time in bed. The onset-to-wake share is shown only when the interval can be reconciled; gaps are not counted as awake." :
        "手表睡眠阶段为估算。睡眠效率需要实际卧床时长。起止区间内有较长未解释间隔时，暂停显示区间睡眠占比，也不会把间隔算作清醒。"}</p>
    </details>
  </>;
}

export function SleepOverview({ view, day, today, rows, profile, steps, saveTrainingCycle, now }: {
  view: SleepView; day: string; today: string; rows: Row[]; profile: Profile; steps: StepIndex; saveTrainingCycle?: SaveTrainingCycle; now: Date;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const night = view.nights.find((item) => item.day === day);
  const assessment = view.status === "ready" || view.status === "demo" ? sleepQuality(view.nights, profile, rows, day) : null;
  const recent = sleepTrend(view.nights, shiftDay(day, -1), 7);
  const segments = recordsOf(rows, "sleep_segments").find(({ id }) => id === day)?.payload.segments ?? [];
  return <div className="sleep-grid overview-health">
    <section className="card padded sleep-card">
      <CardHead title={day === today ? (en ? "Last night" : "昨夜睡眠") : (en ? "Sleep on this date" : "这一天的睡眠")} icon="moon">
        <a className="text-link" href="#sleep">{en ? "Sleep details" : "睡眠详情"}</a>
      </CardHead>
      {night ? <><SleepDetails night={night} stages={false}/><SleepStageScale night={night}/></> : <SleepEmpty status={view.status}/>}
      <AdditionalSleep data={sleepDay(night, segments)}/>
      {assessment && (night || segments.length > 0) && <SleepScoreSummary score={assessment.score} en={en}/>}
      {((night && recent.count > 1 && recent.average !== null) || view.status === "demo") && <div className="sleep-overview-foot">
        {night && recent.count > 1 && recent.average !== null && <dl>
          <dt>{en ? "Prior 7-night average" : "前 7 晚平均"} <span>· {recent.count}/7</span></dt>
          <dd>{sleepDuration(recent.average, en)}</dd>
        </dl>}
        {view.status === "demo" && <p className="sleep-caption">{en ? "Sample data" : "模拟数据"}</p>}
      </div>}
    </section>
    <HealthAdvice overview assessment={assessment} steps={steps} view={view} rows={rows} profile={profile} day={day} today={today} now={now} training saveTrainingCycle={saveTrainingCycle}/>
  </div>;
}

function SleepSyncStatus({ sync, today }: { sync: NonNullable<SleepView["sync"]>; today: string }) {
  const { language } = useLanguage();
  const en = language === "en";
  const { summary } = sync;
  const messages = {
    recent: en ? "Recent sleep data received." : "近期有已接收的睡眠记录。",
    stale: en ? "The latest sleep data are out of date." : "最近的睡眠数据较旧。",
    legacy: en ? "Recent sleep source data are available." : "近期有来源睡眠记录。",
    empty: en ? "No sleep has been imported yet." : "尚无已导入的睡眠记录。",
  };
  let message = summary ? messages[sleepSyncFreshness(summary, today)] : "";
  if (sync.status === "loading") message = en ? "Reading sync status…" : "正在读取同步状态…";
  if (sync.status === "error") message = summary
    ? (en ? "Could not refresh sync status. Showing the previous result." : "暂时无法更新同步状态，以下为上次读取结果。")
    : (en ? "Could not read sync status." : "暂时无法读取同步状态。");

  return <section className="card padded sleep-report">
    <CardHead title={en ? "Sleep sync status" : "睡眠同步状态"} icon="cloud"/>
    <p className="sleep-caption" role="status">{message}</p>
    {summary && <dl className="sleep-metrics">
      <div><dt>{en ? "Last site receipt" : "网站接收时间"}</dt><dd>
        {summary.latest_received_at ? <time dateTime={summary.latest_received_at}>{sleepStamp(summary.latest_received_at)} PT</time> :
          summary.latest_observed_at ? (en ? "Unrecorded for older imports" : "历史导入未记录") : "—"}
      </dd></div>
      <div><dt>{en ? "Last source read" : "来源读取时间"}</dt><dd>
        {summary.latest_observed_at ? <time dateTime={summary.latest_observed_at}>{sleepStamp(summary.latest_observed_at)} PT</time> : "—"}
      </dd></div>
      <div><dt>{en ? "Latest wake date" : "最近醒来日期"}</dt><dd>
        {summary.latest_wake_day ? <time dateTime={summary.latest_wake_day}>{compactDay(summary.latest_wake_day, language, true)}</time> : "—"}
      </dd></div>
      <div><dt>{en ? "Last 7 / 30 days" : "近 7 / 30 天记录"}</dt><dd>{summary.coverage_7}/7 · {summary.coverage_30}/30</dd></div>
    </dl>}
  </section>;
}

export function SleepPage({ view, day, today, select, rows, profile, steps, windowDays, setWindowDays, saveSegments }: {
  saveSegments: (data: SleepSegments) => Promise<void>;
  windowDays: 7 | 30 | 90; setWindowDays: (days: 7 | 30 | 90) => void;
  view: SleepView; day: string; today: string; select: (value: string) => void; rows: Row[]; profile: Profile; steps: StepIndex;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const trend = sleepTrend(view.nights, day, windowDays, rows);
  const night = view.nights.find((item) => item.day === day);
  const segments = recordsOf(rows, "sleep_segments").find(({ id }) => id === day)?.payload.segments ?? [];
  const daily = view.reports.find(({ kind, day: reportDay }) => kind === "daily" && reportDay === day);
  const weekly = view.reports.find(({ kind, day: reportDay }) => kind === "weekly" && reportDay <= day);
  const sampleWeek = sleepTrend(view.nights, day, 7);
  const weeklyWeek = sleepTrend(view.nights, weekly?.day ?? day, 7);
  const sampleMonth = sleepTrend(view.nights, day, 30);
  const readFailed = view.status === "error";
  const showMetrics = view.status === "ready" || view.status === "demo" || trend.count > 0;
  let gap = en ? "No record" : "暂无记录";
  let chartNote = en ? "Dashed marks indicate missing nights. Averages use recorded nights." : "底部短虚线表示暂无记录，平均值按已记录晚数计算。";
  if (view.status === "loading") {
    gap = en ? "Reading…" : "正在读取…";
    chartNote = en ? "Reading the selected date range…" : "正在读取这段日期的睡眠…";
  }
  if (view.status === "signed-out") {
    gap = en ? "Sign in to view" : "登录后查看";
    chartNote = en ? "Sign in to see sleep trends." : "登录后查看睡眠趋势。";
  }
  if (readFailed) {
    gap = en ? "Data unavailable" : "暂时无法读取";
    chartNote = showMetrics ? (en ? "Could not refresh this range. Showing the previous result." : "暂时无法更新这段日期，当前显示上次读取结果。") :
      (en ? "Could not read sleep for this range." : "暂时无法读取这段日期的睡眠。");
  }
  return <div className="sleep-page">
    <section className="card padded sleep-card">
      <CardHead title={en ? "Nightly sleep" : "当晚睡眠"} icon="moon">
        <input className="sleep-date" type="date" aria-label={en ? "Sleep wake date" : "睡眠醒来日期"}
          max={today} value={day} onChange={(event) => {
            const value = event.currentTarget.value;
            if (isDay(value) && value <= today) select(value);
          }}/>
      </CardHead>
      {night ? <SleepDetails night={night} stages/> : <SleepEmpty status={view.status}/>}
      <AdditionalSleep data={sleepDay(night, segments)} details/>
      {(view.status === "ready" || view.status === "demo") && <SleepSegmentEditor key={day} day={day} current={segments} save={saveSegments}/>}
      {(night || segments.length > 0 || view.nights.length > 0) && <SleepFindings quality={sleepQuality(view.nights, profile, rows, day)} trainingToday={recordsOf(rows, "workout").some(({ payload }) => payload.day === day)}/>}
      {view.status === "demo" && <p className="sleep-caption">{en ? "Sample data" : "模拟数据"}</p>}
    </section>
    <section className="card padded sleep-trend">
      <CardHead title={en ? "Sleep trends" : "睡眠趋势"} icon="chart">
        <div className="segments compact sleep-period" role="group" aria-label={en ? "Trend range" : "趋势范围"}>
          {([7, 30, 90] as const).map((days) => <button key={days} type="button" aria-pressed={days === windowDays}
            onClick={() => setWindowDays(days)}>{en ? `${days} days` : `${days} 天`}</button>)}
        </div>
      </CardHead>
      <dl className="sleep-metrics">
        <div><dt>{en ? "Average imported night" : "来源夜间记录平均"}</dt><dd>{trend.average !== null ? sleepDuration(trend.average, en) : "—"}</dd></div>
        <div><dt>{en ? "Nights recorded" : "已记录晚数"}</dt><dd>{showMetrics ? `${trend.count}/${windowDays}` : "—"}</dd></div>
        <div><dt>{en ? "Typical sleep / wake" : "常见入睡 / 起床"}</dt><dd>{trend.bedtime && trend.wake ? `${trend.bedtime.median} / ${trend.wake.median}` : "—"}</dd></div>
        <div><dt>{en ? "Wake-time range" : "起床时间波动"}</dt><dd>{trend.wake && trend.count > 1 ? sleepDuration(trend.wake.spread, en) : "—"}</dd></div>
      </dl>
      <SleepTrendPlot slots={trend.slots} day={day} today={today} goal={profile.sleepGoalMinutes} gap={gap} select={select}/>
      <EventContext rows={rows} from={shiftDay(day, 1 - windowDays)} through={day}/>
      <p className="sleep-caption" role={readFailed ? "status" : undefined}>{chartNote}</p>
    </section>
    <SleepAnalytics nights={view.nights} day={day}/>
    {view.sync && <SleepSyncStatus sync={view.sync} today={today}/>}
    {daily && <section className="card padded sleep-report">
      <CardHead title={en ? "Muse nightly analysis" : "Muse 当晚分析"} icon="sparkle"/>
      <p>{museText(daily.summary)}</p>
      <strong>{museText(daily.advice)}</strong>
    </section>}
    {(weekly || view.status === "demo") && <section className="card padded sleep-report">
      <CardHead title={en ? "Muse weekly report" : "Muse 睡眠周报"} icon="sparkle"/>
      {weekly ? <>
        <p className="sleep-caption">{dateTitle(weekly.day, language)}{weekly.coverage_days === null ? "" :
          (en ? ` · Muse counted ${weekly.coverage_days}/7 nights` : ` · Muse 统计 ${weekly.coverage_days}/7 晚`)}
          {en ? ` · Site records ${weeklyWeek.count}/7` : ` · 网站记录 ${weeklyWeek.count}/7 晚`}</p>
        <p>{museText(weekly.summary)}</p>
        {weekly.trend_30 && <p>{museText(weekly.trend_30)}</p>}
        <strong>{museText(weekly.advice)}</strong>
        {weekly.coverage_days !== null && weekly.coverage_days !== weeklyWeek.count && <p className="sleep-caption">
          {en ? "Muse writes this report from the nights it read at the time, so its counts can differ from the site records."
            : "周报文字由 Muse 按当时读到的夜晚生成，晚数可能和网站记录不同。"}</p>}
      </> : <>
        <p>{en ? `Sample report · ${sampleWeek.count}/7 nights recorded` : `示例周报 · 记录 ${sampleWeek.count}/7 晚`}</p>
        {sampleMonth.average !== null && <p>{en ? "30-day average" : "30 天平均睡眠"} · {sleepDuration(sampleMonth.average, en)}</p>}
        <strong>{en ? "Try a consistent wake-up time." : "下一周可以先尝试固定一个起床时间。"}</strong>
      </>}
    </section>}
    {view.status === "ready" && !weekly && <p className="sleep-caption">
      {en ? "Muse weekly reports will appear here after the first upload." : "Muse 周报会在首次上传后显示在这里。"}
    </p>}
    <p className="sleep-caption">{en ? "Wearable estimates and suggestions are for routine tracking." : "穿戴设备的估算和建议仅用于日常作息参考。"}</p>
  </div>;
}

// Muse writes "0 小时 40 分" for short spans; show them the way the rest of the site does.
function museText(text: string) {
  return text.replace(/(^|[^\d])0 ?小时 ?(\d+ ?分)/g, "$1$2").replace(/(^|[^\d])0h ?(\d+ ?m)/g, "$1$2");
}
