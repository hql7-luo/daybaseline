"use client";

import { useMemo, useState } from "react";
import { dateRangeLabel, dateTitle, shiftDay, weekStart } from "../lib/dates";
import { trainingGroupLabel, TRAINING_TYPES, TRAINING_TYPE_LABELS } from "../lib/calendar-training";
import { isLightTrainingDay } from "../lib/training-load";
import type { ClassifiedWorkout } from "../lib/training-cycle";
import { MUSCLE_LABELS, type LogRow } from "../lib/model";
import { formatWorkoutDuration, workoutAnalytics, workoutDurationTicks } from "../lib/workout-analytics";
import { AnalyticsPlot, AnalyticsSelect, type PlotPoint } from "./analytics-plot";
import { useLanguage } from "./language";
import { IconButton } from "./ui";

const weekdays = {
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  zh: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
};

export function WorkoutAnalytics({ rows, today, classified, dailyStart, moveWeek, resetWeek }: {
  rows: LogRow<"workout">[]; today: string; classified: ClassifiedWorkout[];
  dailyStart: string; moveWeek: (direction: number) => void; resetWeek: () => void;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  // Last 7 days by default, so early in the week the muscle split is not nearly empty.
  const [range, setRange] = useState<"week" | 7 | 30>(7);
  const [view, setView] = useState<"day" | "week">("day");
  const currentStart = weekStart(today);
  const stats = useMemo(() => workoutAnalytics(rows, today, range, dailyStart, classified), [rows, today, range, dailyStart, classified]);
  const current = stats.buckets.at(-1)!;
  const dayView = view === "day";
  const thisWeek = en ? "This week" : "本周";
  const format = (value: number, compact?: boolean) => formatWorkoutDuration(value, language, compact);
  const totalMinutes = (minutes: number[]) => minutes.reduce((a, b) => a + b, 0);

  // Carry the day status through to the plot and its interaction details.
  const points = (dayView ? stats.days : stats.buckets).map((bucket, i): PlotPoint => {
    const future = bucket.day > today;
    const state = future ? "future" : bucket.timed ? undefined : "missing";
    const activeWeek = !dayView && bucket.day === currentStart;
    const total = totalMinutes(bucket.minutes);
    const missingDuration = en ? `${bucket.untimed} sessions without duration` : `${bucket.untimed} 次运动未填时长`;
    const weekEnd = activeWeek ? today : shiftDay(bucket.day, 6);
    const muscleLabel = (muscles: (typeof bucket.strength)[number]["muscles"]) =>
      muscles.map((muscle) => t(MUSCLE_LABELS[muscle])).join(en ? " + " : "＋");
    const lightDay = isLightTrainingDay(bucket.strength.map(({ minutes }) => ({ kind: "strength", minutes })),
      bucket.strength.some(({ type }) => type === "main" || type === "extra"));
    const strengthDetails = bucket.strength.map(({ muscles, mainMuscles, type, minutes }) => {
      // A mixed record has a single clock. Never assign its full duration to either group.
      const secondary = type === "main" && mainMuscles?.length ? muscles.filter(muscle => !mainMuscles.includes(muscle)) : [];
      // Put a mixed record's duration next to its name, before the muscle list.
      const showTime = minutes !== null && minutes > 0 && minutes !== total;
      const mixedName = `${en ? "Strength" : "力量"}${showTime ? ` ${format(minutes)}` : ""}`;
      const mixed = Boolean(mainMuscles && secondary.length);
      const label = mixed
        ? en ? `${mixedName}: main ${muscleLabel(mainMuscles!)}, accessory ${muscleLabel(secondary)}`
          : `${mixedName}：主练${muscleLabel(mainMuscles!)}，辅助${muscleLabel(secondary)}`
        : type === "small" && !lightDay
        ? `${en ? "Accessory" : "辅助"} · ${trainingGroupLabel(muscles, "main", language)}`
        : trainingGroupLabel(muscles, type, language);
      if (minutes === null) return `${label} · ${en ? "Duration unlogged" : "未填时长"}`;
      // A zero duration adds nothing, and a single record already matches the total shown first.
      return mixed || minutes <= 0 || minutes === total ? label : `${label} ${format(minutes)}`;
    });
    const timedMain = [...new Set(bucket.strength.flatMap(({ mainMuscles, minutes, type }) =>
      type === "main" && (minutes ?? 0) > 0 ? mainMuscles ?? [] : []))];
    return {
      day: bucket.day,
      label: dayView ? dateTitle(bucket.day, language)
        : `${dateRangeLabel(bucket.day, weekEnd, language)}${activeWeek ? ` · ${thisWeek}` : ""}`,
      axisCaption: dayView ? weekdays[language][i] : activeWeek ? thisWeek : undefined,
      values: bucket.timed ? bucket.minutes : TRAINING_TYPES.map(() => null),
      state,
      barLabel: dayView ? future ? "○" : bucket.timed ? format(total, true) : "—" : undefined,
      segmentLabel: dayView ? muscleLabel(timedMain) : undefined,
      details: future ? en ? "Future date" : "未来日期"
        : [bucket.timed ? `${en ? "Total" : "合计"} ${format(total)}` : "",
          ...strengthDetails,
          bucket.untimed && (!dayView || bucket.untimed > bucket.strength.filter(({ minutes }) => minutes === null).length) ? missingDuration : "",
          !bucket.timed && !bucket.untimed ? en ? "No workouts logged" : "暂无运动记录" : "",
        ].filter(Boolean).join(" · "),
    };
  });
  return <div className="analytics-group workout-analytics">
    <div className="workout-duration-head">
      <h3>{en ? "Workout duration" : "运动时长"}</h3>
      <div className="segments compact" role="group" aria-label={en ? "Workout duration view" : "运动时长视图"}>
        <button type="button" aria-pressed={dayView} onClick={() => setView("day")}>{en ? "By day" : "按日"}</button>
        <button type="button" aria-pressed={!dayView} onClick={() => setView("week")}>{en ? "By week" : "按周"}</button>
      </div>
    </div>
    <div className="analytics-stats">
      <div><span>{en ? "Logged time this week" : "本周已记时长"}</span><strong>{current.timed ? format(totalMinutes(current.minutes)) : "—"}</strong></div>
      <div><span>{en ? "Active days" : "运动天数"}</span>
        <span className="workout-active-days">
          <span>{en ? "Last 7 days: " : "近 7 天："}<strong>{stats.week}{en ? stats.week === 1 ? " day" : " days" : " 天"}</strong></span>
          <span>{en ? "Last 30 days: " : "近 30 天："}<strong>{stats.month}{en ? stats.month === 1 ? " day" : " days" : " 天"}</strong></span>
        </span>
      </div>
    </div>
    {dayView && <div className="workout-period">
      <div className="workout-week-navigation" role="group" aria-label={en ? "Select week" : "选择周"}>
        <IconButton icon="arrow" label={en ? "Previous week" : "上一周"} className="workout-week-back"
          onClick={() => moveWeek(-1)}/>
        <strong aria-live="polite">{dateRangeLabel(dailyStart, shiftDay(dailyStart, 6), language)}</strong>
        <IconButton icon="arrow" label={en ? "Next week" : "下一周"} disabled={dailyStart >= currentStart}
          onClick={() => moveWeek(1)}/>
      </div>
      {dailyStart === currentStart ? <span>{thisWeek}</span> :
        <button type="button" className="text-link" onClick={resetWeek}>{en ? "Back to this week" : "返回本周"}</button>}
    </div>}
    <AnalyticsPlot key={dayView ? dailyStart : "weekly"} kind="stack" label={en ? "Workout duration" : "运动时长"} unit=""
      duration={{ format, ticks: workoutDurationTicks }}
      series={TRAINING_TYPES.map((type) => ({ label: type === "small" ? (en ? "Accessory strength" : "辅助力量") : TRAINING_TYPE_LABELS[language][type], color: `var(--training-${type})` }))}
      points={points}/>
    {dayView && <p className="fine workout-duration-key">{en ? "— No duration logged   ○ Future date" : "— 无时长记录　○ 未来日期"}</p>}
    <p className="fine">{en ? "Each logged session contributes its time once. Sessions without a duration still count toward active days."
      : "每次运动的时长只统计一次。未填写时长的记录仍计入有运动的日期。"}</p>
    <details className="analytics-food-sources">
      <summary>{en ? "Muscle group distribution" : "各肌群训练天数"}</summary>
      <AnalyticsSelect value={range} onChange={setRange} label={en ? "Muscle period" : "肌群范围"} options={[
        ["week", en ? "This calendar week" : "本周"], [7, en ? "Last 7 days" : "近 7 天"], [30, en ? "Last 30 days" : "近 30 天"],
      ]}/>
      <div className="muscle-grid">{stats.muscles.map(({ muscle, days }) => <div key={muscle}>
        <span>{t(MUSCLE_LABELS[muscle])}</span><strong>{days} <small>{t("天")}</small></strong>
      </div>)}</div>
    </details>
  </div>;
}
