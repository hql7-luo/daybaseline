"use client";

import type { StepIndex } from "../lib/steps";
import { useMemo, useState, type ReactNode } from "react";
import { analyticsRows, defaultNutritionViewport, moveNutritionViewport, nutritionSummary, nutritionTrend, zoomNutritionViewport, type NutritionViewport } from "../lib/analytics";
import { flexibleMarker, flexibleMarkerReason, flexibleMeals } from "../lib/flexible-meals";
import { dateRangeLabel, shiftDay } from "../lib/dates";
import { MEAL_LABELS, recordsOf } from "../lib/model";
import type { Nutrition, Profile, Row } from "../lib/model";
import { foodTotals, number, whole } from "../lib/nutrition";
import { AnalyticsPlot, AnalyticsSelect, type PlotPoint } from "./analytics-plot";
import { useLanguage } from "./language";
import { CardHead, IconButton } from "./ui";

export function NutritionAnalytics({ records, profile, day, today, steps, flexible }: { flexible?: ReactNode; records: Row[]; profile: Profile; day: string; today: string; steps: StepIndex }) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [range, setRange] = useState<7 | 30 | 90>(30);
  const [custom, setCustom] = useState<{ key: string; view: NutritionViewport }>();
  const [selected, setSelected] = useState<string>();
  const initial = useMemo(() => nutritionTrend(records, profile, day, today, range, steps), [records, profile, day, today, range, steps]);
  const key = day + ":" + range;
  const defaultView = defaultNutritionViewport(initial.days);
  const customView = custom?.key === key ? custom.view : undefined;
  const view = customView ?? defaultView;
  const visibleStart = shiftDay(view.end, 1 - view.days);
  const periodEnd = shiftDay(visibleStart, range - 1);
  const coverageEnd = periodEnd < day ? periodEnd : day;
  const period = useMemo(() => coverageEnd === day ? initial : nutritionTrend(records, profile, coverageEnd, today, range, steps),
    [initial, records, profile, coverageEnd, day, today, range, steps]);
  const visible = period.days.filter(({ day }) => day >= visibleStart && day <= view.end);
  const oldest = useMemo(() => recordsOf(analyticsRows(records), "food").reduce((first, { payload }) =>
    payload.day < first && foodTotals(payload) ? payload.day : first, shiftDay(day, 1 - range)), [records, day, range]);
  const tags = useMemo(() => flexibleMeals(analyticsRows(records), today), [records, today]);
  const canGoEarlier = visibleStart > oldest;
  const canGoLater = view.end < day;

  function pan(delta: number) {
    setCustom((current) => {
      const previous = current?.key === key ? current.view : defaultView;
      const next = moveNutritionViewport(previous, delta, oldest, day);
      return next.end === previous.end ? current : { key, view: next };
    });
  }

  function zoom(days: number) {
    const center = selected && selected >= visibleStart && selected <= view.end ? selected : shiftDay(view.end, -Math.floor(view.days / 2));
    setCustom({ key, view: zoomNutritionViewport(view, days, center, oldest, day) });
  }

  function chart(metric: keyof Nutrition) {
    const stats = nutritionSummary(period.days, metric, today);
    const calories = metric === "kcal";
    const unit = calories ? "kcal" : "g";
    const format = calories ? whole : number;
    const title = {
      kcal: en ? "Calorie intake" : "热量摄入趋势", protein: en ? "Protein intake" : "蛋白质摄入趋势",
      carbs: en ? "Carbohydrate intake" : "碳水摄入趋势", fat: en ? "Fat intake" : "脂肪摄入趋势",
    }[metric];
    const lastGoal = visible.findLast((date) => date.nutritionTarget?.[metric] != null)?.nutritionTarget?.[metric];
    const points = visible.map((date): PlotPoint => {
      const meals = metric === "kcal" ? tags.filter(({ day }) => day === date.day) : [];
      const actual = date.nutritionIntake?.[metric] ?? null;
      const target = date.nutritionTarget?.[metric] ?? null;
      const delta = actual !== null && target !== null ? Math.round((actual - target) * 10) / 10 : null;
      const live = date.day === today && actual !== null;
      return { day: date.day, marker: actual !== null ? flexibleMarker(meals) : undefined,
        values: [actual, target], partial: live, pointStatus: live ? "live" : undefined,
        details: [
          ...meals.map((meal) => `${t(MEAL_LABELS[meal.meal])} · ${meal.kcal === null ? "—" : whole.format(meal.kcal) + " kcal"} · ${flexibleMarkerReason(meal, en)}`),
          delta === null ? "" : en ? `Difference from target ${delta > 0 ? "+" : ""}${format.format(delta)} ${unit}` :
            delta === 0 ? "与目标持平" : `比目标${delta > 0 ? "多" : "少"} ${format.format(Math.abs(delta))} ${unit}`,
          live ? (en ? "Today so far" : "今日截至目前") :
            date.nutritionIntake && !date.foodComplete ? (en ? "Partial log" : "当天记录可能未齐") : "",
          date.nutritionTarget ? date.targetSaved ? (en ? "Saved daily target" : "当日保存目标")
            : date.day === today ? (en ? "Current target" : "当前目标") : (en ? "Retrospective estimate" : "目标按当时设置推算") : "",
        ].filter(Boolean).join(" · "),
      };
    });
    return <section className="nutrition-chart">
      <h3>{title}</h3>
      <div className="analytics-stats">
        <div><span>{en ? "Completed-day average" : "日均摄入（不含今天）"}</span><strong>{stats.average === null ? "—" : `${format.format(stats.average)} ${unit}`}</strong></div>
        <div><span>{en ? "Days with intake" : "摄入记录覆盖"}</span><strong>{stats.recorded}/{range}</strong>
          <span>{customView ? dateRangeLabel(period.days[0].day, coverageEnd, language) : en ? `Last ${range} days` : `近 ${range} 天`}{coverageEnd === today ? (en ? " · coverage only includes today" : "，含今天") : ""}</span></div>
        <div><span>{en ? "Target met · complete days" : "目标达成 · 记全的日期"}</span><strong>{stats.complete ? `${stats.met}/${stats.complete}${en ? " days" : " 天"}` : "—"}</strong></div>
      </div>
      {points.some((point) => point.values[0] !== null) ? <AnalyticsPlot points={points} unit={unit} label={title} zero axisUnit valueLabels showEmptyAxis selectedDay={selected}
        onSelectDay={setSelected} onPan={pan} series={[
        { label: en ? "Logged intake" : "实际记录", color: metric === "kcal" ? "var(--accent)" : `var(--nutrition-${metric})` },
        { label: en ? "Daily target" : "每日目标", color: "var(--muted)", dashed: true,
          endLabel: metric === "protein" && lastGoal != null ? (en ? `Target ${number.format(lastGoal)} g` : `目标 ${number.format(lastGoal)} g`) : undefined },
      ]}/> : <p className="analytics-empty">{en ? "No intake logged in these dates." : "所选日期暂无摄入记录。"}</p>}
      {calories && <p className="fine flexible-legend">
        <i className="flexible-dot" aria-hidden="true"/> {en ? "Flexible Meal" : "放纵餐"}
      </p>}
    </section>;
  }
  const rankings = [
    { title: en ? "Most frequent" : "近期常吃", key: "frequency", unit: en ? "days" : "天" },
    { title: en ? "Top calorie sources" : "主要热量来源", key: "kcal", unit: "kcal" },
    { title: en ? "Top protein sources" : "主要蛋白质来源", key: "protein", unit: "g" },
  ] as const;
  return <section className="card padded analytics-card">
    <CardHead title={en ? "Nutrition trends" : "营养趋势"} icon="chart"/>
    {flexible}
    <div className="analytics-controls">
      <AnalyticsSelect value={range} onChange={(next) => { setRange(next); setCustom(undefined); setSelected(undefined); }}
        label={en ? "Period" : "范围"} options={[[7, en ? "7 days" : "7 天"], [30, en ? "30 days" : "30 天"], [90, en ? "90 days" : "90 天"]]}/>
      <div className="nutrition-navigation" role="group" aria-label={en ? "Browse and zoom nutrition dates" : "浏览和缩放营养日期"}>
        <IconButton icon="arrow" className="date-step-back" label={en ? "Earlier dates" : "更早日期"} disabled={!canGoEarlier}
          onClick={() => pan(-Math.max(1, Math.floor(view.days / 3)))}/>
        <strong>{dateRangeLabel(visibleStart, view.end, language)}</strong>
        <IconButton icon="arrow" label={en ? "Later dates" : "稍后日期"} disabled={!canGoLater}
          onClick={() => pan(Math.max(1, Math.floor(view.days / 3)))}/>
        <button type="button" className="button quiet" aria-label={en ? "Zoom in" : "放大时段"} disabled={view.days <= 3}
          onClick={() => zoom(Math.max(3, Math.floor(view.days * .67)))}>+</button>
        <button type="button" className="button quiet" aria-label={en ? "Zoom out" : "缩小时段"} disabled={view.days >= range}
          onClick={() => zoom(Math.min(range, Math.ceil(view.days * 1.5)))}>−</button>
        <button type="button" className="text-link" disabled={!customView} onClick={() => { setCustom(undefined); setSelected(undefined); }}>
          {en ? "Reset view" : "恢复默认"}
        </button>
      </div>
    </div>
    {chart("kcal")}
    {chart("protein")}
    <details className="analytics-food-sources">
      <summary>{en ? "Carbs and fat" : "碳水和脂肪"}</summary>
      {chart("carbs")}
      {chart("fat")}
    </details>
    <details className="analytics-food-sources">
      <summary>{en ? "How targets are compared" : "目标对比口径"}</summary>
      <p className="fine">{en ? "Saved targets take priority. Other historical targets are estimates. Averages exclude today. Target checks use complete past days: calories at or below target, protein at or above, carbs and fat within ±10%."
        : "优先使用当天保存的目标，其他历史目标为回算。日均不含今天。达成率仅统计记全的过去日期：热量不超目标，蛋白质达标，碳水和脂肪在目标 ±10% 内。"}</p>
    </details>
    <details className="analytics-food-sources">
      <summary>{en ? "Food sources" : "饮食来源"}</summary>
      <div className="analytics-breakdown">{rankings.map(({ title, key, unit }) => {
        const ranked = [...period.foods].filter((food) => (food[key] ?? 0) > 0).sort((a, b) => b[key]! - a[key]!).slice(0, 4);
        return <div key={key}><h3>{title}</h3>{ranked.length ? <ul>{ranked.map((food) => <li key={food.name}>
          <span>{t(food.name)}</span><strong>{(key === "kcal" ? whole : number).format(food[key]!)} {unit}</strong>
        </li>)}</ul> : <p className="fine">{en ? "No entries yet" : "暂无可统计记录"}</p>}</div>;
      })}</div>
    </details>
  </section>;
}
