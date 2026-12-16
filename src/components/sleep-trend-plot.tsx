"use client";

import { useEffect, useRef, useState } from "react";
import { chartAxis } from "../lib/chart-axis";
import { compactDay, dateTitle, isDay, shiftDay } from "../lib/dates";
import { sleepDuration, type sleepTrend } from "../lib/sleep";
import { sleepStages, SLEEP_STAGES } from "../lib/sleep-quality";
import { useLanguage } from "./language";
import { IconButton } from "./ui";

const words = {
  zh: { core: "核心", deep: "深睡", rem: "REM", awake: "清醒", unknown: "未分期", additional: "额外睡眠", unset: "未知" },
  en: { core: "Core", deep: "Deep", rem: "REM", awake: "Awake", unknown: "Unclassified", additional: "Additional sleep", unset: "Unknown" },
};

// Hours and minutes as separate parts, so a narrow column can stack them on two lines.
function durationParts(minutes: number, english: boolean) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (!hours) return [english ? `${remainder}m` : `${remainder} 分`];
  return [english ? `${hours}h` : `${hours} 小时`, ...(remainder ? [english ? `${remainder}m` : `${remainder} 分`] : [])];
}

function compactDuration(minutes: number, english: boolean) {
  return durationParts(minutes, english).join(english ? "" : " ");
}

export function SleepTrendPlot({ slots, day, today, goal, gap, select }: {
  slots: ReturnType<typeof sleepTrend>["slots"]; day: string; today: string; goal?: number; gap: string; select: (date: string) => void;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const labels = words[language];
  const [percent, setPercent] = useState(false);
  const [hover, setHover] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const inspected = slots.find((slot) => slot.day === (hover ?? focused)) ?? slots.at(-1)!;
  const previous = shiftDay(day, -1);
  const breakdown = inspected.night && !inspected.sleep.usesExplicitMain ? sleepStages(inspected.night) : null;
  const displayGoal = goal !== undefined && Number.isFinite(goal) && goal > 0 ? goal : 420;
  const highest = Math.max(540, displayGoal, ...slots.map(({ night, sleep }) => (sleep.totalMinutes ?? 0) + (sleep.usesExplicitMain ? 0 : night?.awake_minutes ?? 0)));
  const axis = chartAxis(0, (highest + 25) / 60, 1, 5);
  const ceiling = percent ? 108 : axis.max * 60;
  const ticks = percent ? [0, 25, 50, 75, 100] : axis.ticks.map((hour) => hour * 60);
  const marker = (value: number) => ({ bottom: `${100 * value / ceiling}%` });

  useEffect(() => {
    if (scroller.current && slots.length > 7) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [slots.length]);

  return <div className="sleep-chart" data-range={slots.length}>
    <div className="sleep-chart-heading">
      <div className="sleep-chart-browse" role="group" aria-label={en ? "Browse sleep dates" : "浏览睡眠日期"}>
        <IconButton icon="arrow" className="date-step date-step-back" label={en ? "Previous day" : "前一天"}
          disabled={!isDay(previous)} onClick={() => { setHover(undefined); setFocused(undefined); select(previous); }}/>
        <div className="sleep-chart-reading" aria-live="polite">
          <time dateTime={inspected.day}>{dateTitle(inspected.day, language)}</time>
          <strong>{inspected.sleep.totalMinutes === null ? gap : sleepDuration(inspected.sleep.totalMinutes, en)}</strong>
        </div>
        <IconButton icon="arrow" className="date-step" label={en ? "Next day" : "后一天"}
          disabled={day >= today} onClick={() => { setHover(undefined); setFocused(undefined); select(shiftDay(day, 1)); }}/>
      </div>
      <div className="segments compact" role="group" aria-label={en ? "Sleep chart units" : "睡眠图表单位"}>
        <button type="button" aria-pressed={!percent} onClick={() => setPercent(false)}>{en ? "Duration" : "实际时长"}</button>
        <button type="button" aria-pressed={percent} onClick={() => setPercent(true)}>{en ? "Stage share" : "阶段占比"}</button>
      </div>
      {!percent && <span className="sleep-chart-goal"><i aria-hidden="true"/>{en ? "Goal" : "目标"} {compactDuration(displayGoal, en)}</span>}
    </div>
    {slots.some(({ sleep }) => sleep.totalMinutes !== null) ? <>
    <div className="sleep-chart-scroll" data-long={slots.length > 7} ref={scroller}>
      <div className="sleep-chart-grid" style={slots.length > 7 ? { minWidth: slots.length * 49 + 33 } : undefined}>
        <div className="sleep-chart-y" aria-hidden="true">
          {ticks.map((value) => <span key={value} style={marker(value)}>{percent ? `${value}%` : `${value / 60}${en ? "h" : "时"}`}</span>)}
        </div>
        <div className="sleep-chart-body" role="group" aria-label={en ? "Sleep stages by wake date" : "按醒来日期显示睡眠阶段"}>
          <div className="sleep-chart-guides" aria-hidden="true">
            {ticks.map((value) => <i key={value} style={marker(value)}/>)}
            {!percent && <i className="sleep-chart-goal-line" style={marker(displayGoal)}/>}
          </div>
          <div className="sleep-chart-columns" style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }}>
            {slots.map(({ day: date, night, sleep }) => {
              const stages = night && !sleep.usesExplicitMain ? sleepStages(night) : null;
              const asleep = sleep.mainMinutes ?? 0;
              const extra = sleep.extraMinutes ?? 0;
              const totalMinutes = asleep + extra;
              const total = percent ? (totalMinutes > 0 ? 100 : 0) : totalMinutes;
              const awake = !percent ? stages?.awake ?? 0 : 0;
              const duration = sleep.totalMinutes === null ? gap : sleepDuration(totalMinutes, en);
              return <button key={date} type="button" className="sleep-chart-night" data-recorded={sleep.totalMinutes !== null}
                data-inspected={inspected.day === date} aria-current={date === day ? "date" : undefined}
                aria-label={`${dateTitle(date, language)} · ${duration}`}
                onPointerMove={(event) => { if (event.pointerType === "mouse" || event.pointerType === "pen") setHover(date); }}
                onPointerLeave={() => setHover(undefined)} onFocus={() => setFocused(date)} onBlur={() => setFocused(undefined)}
                onClick={() => { setHover(undefined); setFocused(date); select(date); }}>
                {sleep.totalMinutes !== null ? <>
                  <span aria-hidden="true" className="sleep-stack" style={{ height: `${100 * total / ceiling}%` }}>
                    {totalMinutes > 0 && stages && SLEEP_STAGES.map((stage) => stages.drawing[stage] > 0 && <i key={stage} data-stage={stage}
                      style={{ height: `${100 * stages.drawing[stage] / totalMinutes}%` }}/>)}
                    {totalMinutes > 0 && (stages?.unclassified ?? asleep) > 0 && <i data-stage="unknown" style={{ height: `${100 * (stages?.unclassified ?? asleep) / totalMinutes}%` }}/>}
                    {extra > 0 && <i data-stage="additional" style={{ height: `${100 * extra / totalMinutes}%` }}/>}
                  </span>
                  {awake > 0 && <span className="sleep-awake-separate" aria-hidden="true" style={{ ...marker(total), height: `${100 * awake / ceiling}%` }}/>}
                  <span aria-hidden="true" className="sleep-chart-value" style={marker(total + awake)}>
                    {durationParts(totalMinutes, en).map((part, index) => <span key={part}>{index && !en ? " " : ""}{part}</span>)}
                  </span>
                </> : <span className="sleep-chart-missing" aria-hidden="true"/>}
                <span className="sleep-chart-date" aria-hidden="true">{compactDay(date, language)}</span>
              </button>;
            })}
          </div>
        </div>
      </div>
    </div>
    <div className="sleep-plot-readout" aria-live="polite">
      {[...SLEEP_STAGES, "awake", "unknown"].map((entry) => {
        const stage = entry as keyof typeof labels;
        const value = stage === "awake" ? breakdown?.awake : stage === "unknown" ? (breakdown ? breakdown.unclassified : inspected.sleep.mainMinutes) :
          (stage === "unset" || stage === "additional") ? null : breakdown?.minutes[stage];
        const share = stage === "core" || stage === "deep" || stage === "rem" ? breakdown?.share[stage] : null;
        // A night with no record shows the stage names only, not "Unknown" for every stage.
        return <span key={stage}><i data-stage={stage}/>{labels[stage]}{inspected.sleep.totalMinutes !== null && <> <strong>{value == null ? labels.unset : compactDuration(value, en)}
          {share != null && ` · ${Math.round(share)}%`}</strong></>}</span>;
      })}
      {slots.some(({ sleep }) => (sleep.extraMinutes ?? 0) > 0) && <span><i data-stage="additional"/>{labels.additional}
        <strong>{inspected.sleep.extraMinutes ? compactDuration(inspected.sleep.extraMinutes, en) : "—"}</strong></span>}
    </div>
    {slots.some(({ night, sleep }) => (sleep.mainMinutes ?? 0) > 0 && (!night || sleep.usesExplicitMain || (sleepStages(night).unclassified ?? 0) > 2)) &&
      <p className="fine">{en ? "Grey shows unclassified sleep: the source gave no stage data for that time." : "灰色为未分期睡眠：来源没有这段时间的阶段数据。"}</p>}
    {breakdown?.incompatible ? <p className="fine">{en ? "Stage totals exceed recorded sleep. The chart shows unclassified sleep for this night." :
      "阶段合计超过实际睡眠，图中这晚显示为未分期睡眠。"}</p> :
      breakdown?.rounding ? <p className="fine">{en ? "Source stage totals are within two minutes of recorded sleep." : "阶段合计与实际时长相差不超过两分钟，可能来自取整。"}</p> : null}
    </> : <p className="analytics-empty">{en ? "No sleep records in this period." : "所选范围暂无睡眠记录。"}</p>}
  </div>;
}
