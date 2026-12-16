"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { compactDay, dateTitle } from "../lib/dates";
import { number } from "../lib/nutrition";
import { sleepClock, sleepDuration, sleepTrend, type Night } from "../lib/sleep";
import { recoveryTrend, sleepTiming, type RecoveryMetric } from "../lib/sleep-analytics";
import { AnalyticsPlot, AnalyticsSelect } from "./analytics-plot";
import { useLanguage } from "./language";
import { CardHead } from "./ui";

// Share the stage colors with the summary bar and the nightly detail.
const stageColors: Partial<Record<RecoveryMetric, string>> = {
  core_minutes: "var(--sleep-core)",
  deep_minutes: "var(--sleep-deep)",
  rem_minutes: "var(--sleep-rem)",
  awake_minutes: "var(--sleep-awake)",
};

export function SleepAnalytics({ nights, day }: { nights: Night[]; day: string }) {
  const { language } = useLanguage();
  const en = language === "en";
  const [range, setRange] = useState<7 | 30>(7);
  const [metric, setMetric] = useState<RecoveryMetric>("resting_hr");
  const [picked, setPicked] = useState<string>();
  const [hover, setHover] = useState<string>();
  const timing = useMemo(() => sleepTrend(nights, day, range), [nights, day, range]);
  const timeline = timing.slots.map(({ day, night }) => ({ day, night, interval: night ? sleepTiming(night) : null }));
  const trend = recoveryTrend(nights, day, range, metric);
  const selected = timeline.find((item) => item.day === (hover ?? picked)) ?? timeline.findLast((item) => item.interval);
  // Fit the axis to the recorded nights with an hour of margin, instead of a fixed 18:00–12:00 day.
  const edges = timeline.flatMap(({ interval }) => interval ? [interval.start, interval.end] : []);
  const start = edges.length ? Math.floor((Math.min(...edges) - 60) / 120) * 120 : -120;
  const end = edges.length ? Math.max(start + 480, Math.ceil((Math.max(...edges) + 60) / 120) * 120) : 600;
  const tickStep = end - start > 720 ? 180 : 120;
  const ticks = Array.from({ length: Math.floor((end - start) / tickStep) + 1 }, (_, i) => start + i * tickStep);
  const position = (value: number) => (value - start) / (end - start) * 100;
  const clock = (minute: number) => {
    const hour = ((minute / 60) % 24 + 24) % 24;
    return `${String(hour).padStart(2, "0")}:00`;
  };
  const ranges = [[7, en ? "7 days" : "7 天"], [30, en ? "30 days" : "30 天"]] as const;
  const metrics: [RecoveryMetric, string][] = [
    ["resting_hr", en ? "Resting heart rate" : "静息心率"], ["hrv_ms", "HRV"],
    ["core_minutes", en ? "Core sleep" : "核心睡眠"], ["deep_minutes", en ? "Deep sleep" : "深睡"],
    ["rem_minutes", en ? "REM sleep" : "REM 睡眠"], ["awake_minutes", en ? "Awake time" : "清醒时长"],
  ];
  const metricName = metrics.find(([key]) => key === metric)![1];
  const unit = metric === "resting_hr" ? "bpm" : metric === "hrv_ms" ? "ms" : en ? "min" : "分钟";
  const noRecord = en ? "No record" : "暂无记录";
  const durationLabel = (value: number | null) => value === null ? "—" : `${number.format(value)} ${unit}`;
  return <section className="card padded analytics-card sleep-analytics">
    <CardHead title={en ? "Sleep timing & recovery" : "作息与恢复"} icon="moon"/>
    <div className="analytics-controls"><AnalyticsSelect value={range} onChange={setRange} label={en ? "Period" : "范围"} options={ranges}/></div>
    <div className="analytics-group">
      <h3>{en ? "Sleep–wake timeline" : "睡眠作息时间轴"}</h3>
      <p className="fine">{en ? "Pacific clock time · the bar spans sleep onset to final wake. Recorded time asleep is shown separately."
        : "使用太平洋时间。横条是入睡到起床的区间，实际睡眠时长单独显示。"}</p>
      {timeline.some(({ interval }) => interval) ? <>
        <div className="analytics-readout" aria-live="polite">
          <strong>{selected ? dateTitle(selected.day, language) : "—"}</strong>
          {selected?.night && selected.interval ? <>
            <span>{sleepClock(selected.night.start_at)} → {sleepClock(selected.night.end_at)} · {en ? "Window" : "区间"} {sleepDuration(selected.interval.elapsed, en)}</span>
            <span>{en ? "Asleep" : "实际睡眠"} {sleepDuration(selected.night.asleep_minutes, en)}</span>
            {selected.interval.repeatedHour && <small>{en ? "Repeated clock hour at the fall time change" : "秋季时制切换的重复时段"}</small>}
          </> : <span>{noRecord}</span>}
        </div>
        <div className="timing-axis timing-row" aria-hidden="true"><span>{en ? "Wake date" : "醒来日"}</span><div>
          {ticks.map((minute) => <span key={minute} style={{ left: `${position(minute)}%` }}>{clock(minute)}</span>)}
        </div></div>
        <div className="timing-list" role="group" aria-label={en ? "Sleep intervals by wake date" : "各醒来日的睡眠区间"}>
          {[...timeline].reverse().map(({ day: date, interval, night }) => {
            const from = interval ? Math.min(interval.start, interval.end) : 0;
            const to = interval ? Math.max(interval.start, interval.end) : 0;
            const label = dateTitle(date, language) + (night && interval
              ? ` · ${sleepClock(night.start_at)} → ${sleepClock(night.end_at)} · ${sleepDuration(night.asleep_minutes, en)}` : ` · ${noRecord}`);
            return <button type="button" key={date} className="timing-row" aria-pressed={selected?.day === date} aria-label={label}
              onClick={() => setPicked(date)} onPointerEnter={(event) => { if (event.pointerType === "mouse") setHover(date); }}
              onPointerLeave={() => setHover(undefined)}>
              <time dateTime={date}>{compactDay(date, language)}</time>
              <span className="timing-track" style={{ "--midnight": `${position(0)}%` } as CSSProperties}>
                {interval ? <i data-repeated={interval.repeatedHour} style={{ left: `${position(from)}%`, width: `${position(to) - position(from)}%` }}/>
                  : <small>{noRecord}</small>}
              </span>
            </button>;
          })}
        </div>
      </> : <p className="analytics-empty">{en ? "No measured sleep or wake times in this period." : "此范围没有可用的入睡和起床记录。"}</p>}
    </div>
    <div className="analytics-group">
      <h3>{en ? "Recovery trends" : "恢复趋势"}</h3>
      <AnalyticsSelect value={metric} onChange={setMetric} label={en ? "Measure" : "指标"} options={metrics}/>
      <div className="analytics-stats">
        <div><span>{en ? "Recent 7 days" : "近 7 天均值"} · {trend.recentCount}/7</span><strong>{durationLabel(trend.recent)}</strong></div>
        <div><span>{en ? "Prior personal baseline" : "此前个人基线"} · {trend.baselineCount}/23</span><strong>{durationLabel(trend.baseline)}</strong></div>
      </div>
      {trend.slots.some(({ value }) => value !== null) ? <AnalyticsPlot label={metricName} unit={unit}
        series={[{ label: metricName, color: stageColors[metric] ?? "var(--accent)" }]} reference={trend.baseline}
        points={trend.slots.map(({ day, value }) => ({ day, values: [value] }))}/> :
        <p className="analytics-empty">{en ? "No recorded values for this measure in the selected range." : "所选范围没有此指标的记录。"}</p>}
      <p className="fine">{en ? "The dashed line is the mean of recorded values in the 23 days before the recent week and appears with at least 3 readings."
        : "虚线为近一周之前 23 天的已记录均值，至少有 3 次记录才显示。"}{en ? " Stage totals are wearable estimates. This view describes trends." : "阶段时长为穿戴设备估算，仅用于观察趋势。"}</p>
    </div>
  </section>;
}
