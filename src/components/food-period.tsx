"use client";

import { calendarPeriod, calendarStats, shiftMonth } from "../lib/calendar";
import { dateTitle, shiftDay } from "../lib/dates";
import { flexibleMarker, flexibleMarkerReason, flexibleMeals } from "../lib/flexible-meals";
import { MEALS, MEAL_LABELS, recordsOf, type Profile, type Row } from "../lib/model";
import { foodTotals, whole } from "../lib/nutrition";
import type { StepIndex } from "../lib/steps";
import { CalendarGrid, PeriodHeading } from "./calendar";
import { intakeStatus } from "./energy-balance";
import { useLanguage } from "./language";
import { CardHead } from "./ui";

export function FoodPeriod({ rows, profile, steps, day, today, view, select, browse }: {
  rows: Row[]; profile: Profile; steps: StepIndex; day: string; today: string; view: "week" | "month";
  select: (date: string) => void; browse: (date: string) => void;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const { start, end, label } = calendarPeriod(day, view, language);
  const { days, recorded, elapsed, consumed } = calendarStats(rows, profile, start, end, today, undefined, steps);
  const food = recordsOf(rows, "food").filter(({ payload }) => payload.day >= start && payload.day <= end);
  const tags = flexibleMeals(rows, today);
  const summaries = days.map((stats) => {
    const items = food.filter(({ payload }) => payload.day === stats.day).map(({ payload }) => payload);
    const primary = [...items].sort((a, b) => (foodTotals(b)?.total.kcal ?? 0) - (foodTotals(a)?.total.kcal ?? 0));
    const meals = MEALS.flatMap((meal) => {
      const main = primary.find((item) => item.meal === meal);
      return main ? [`${t(MEAL_LABELS[meal])} ${t(main.name)}`] : [];
    });
    const dayTags = tags.filter((tag) => tag.day === stats.day);
    const status = stats.day > today ? "" : intakeStatus(stats, language);
    const value = stats.kcal === null ? undefined : `${whole.format(stats.kcal)} kcal`;
    const abbreviated = { manual: en ? "Manual" : "手动记全", smart: en ? "Inferred" : "智能记全",
      review: en ? "Review" : "待核对", unrecorded: en ? "No log" : "未记录" }[stats.foodCompletion];
    const flexibleTitle = dayTags.map((tag) => flexibleMarkerReason(tag, en)).join(" · ");
    return { day: stats.day, value, meals, status, flexible: flexibleMarker(dayTags), flexibleTitle,
      foodSummary: primary[0] ? t(primary[0].name) : undefined,
      caption: stats.day <= today ? abbreviated : undefined,
      label: [value, primary[0] && t(primary[0].name), status, dayTags.length ? (en ? "Flexible Day" : "放纵餐") + " · " + flexibleTitle : ""].filter(Boolean).join(" · "),
    };
  });
  function move(offset: number) {
    const next = view === "week" ? shiftDay(start, offset * 7) : shiftMonth(start, offset);
    browse(next > today ? today : next);
  }
  return <section className="card padded food-period">
    <CardHead title={view === "week" ? (en ? "Food by week" : "一周饮食") : (en ? "Food by month" : "每月饮食")} icon="calendar"/>
    <PeriodHeading label={label} canAdvance={end < today} move={move}/>
    <p className="fine">{en ? "Logged intake" : "累计已记摄入"} <strong>{recorded ? `${whole.format(consumed)} kcal` : "—"}</strong> · {recorded}/{elapsed} {en ? "days recorded" : "天有记录"}</p>
    {view === "month" ? <CalendarGrid days={summaries} selected={day} today={today} select={select} food/> :
      <ul className="food-week">{summaries.map(({ day: date, meals, value, status, flexible, flexibleTitle }) =>
        <li key={date}><button type="button" className="food-week-day" onClick={() => select(date)} disabled={date > today}>
          <strong>{dateTitle(date, language)}{flexible && <i className="flexible-dot" data-source={flexible} title={flexibleTitle} aria-label={en ? "Flexible Day" : "放纵餐"}/>}</strong>
          <span>{date > today ? (en ? "Future date" : "未来日期") : meals.join(" · ") || "—"}</span>
          <strong>{value ?? "—"}</strong><small>{status}</small>
        </button></li>)}</ul>}
  </section>;
}
