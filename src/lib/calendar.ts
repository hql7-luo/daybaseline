import { dateRangeLabel, dayIndex, monthTitle, shiftDay, weekStart } from "./dates.ts";
import { accumulatedEnergy, deficitAverageStatus, deficitGoal, estimateDayEnergy, suggestedIntake } from "./energy.ts";
import { assessFoodDay, foodHistory, FOOD_HISTORY_DAYS } from "./food-completeness.ts";
import type { Language } from "./locale.ts";
import { recordsOf, targetFromCalories, type Nutrition, type Profile, type Row, type Workout } from "./model.ts";
import { foodTotals, nutritionEvidence, NUTRIENTS, sum } from "./nutrition.ts";
import type { StepIndex } from "./steps.ts";
import { datedWeighIns } from "./trends.ts";

export const CALENDAR_VIEWS = ["week", "month", "quarter"] as const;
export type CalendarView = typeof CALENDAR_VIEWS[number];

// Advance from the first of a month so short months cannot skip a period.
export function shiftMonth(day: string, months: number) {
  const date = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

export function calendarPeriod(day: string, view: CalendarView, language: Language = "zh") {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  if (view === "week") {
    const start = weekStart(day);
    const end = shiftDay(start, 6);
    const dates = dateRangeLabel(start, end, language);
    const label = start.slice(0, 4) !== end.slice(0, 4) ? dates :
      language === "en" ? `${dates}, ${year}` : `${year}年 · ${dates}`;
    return { start, end, label };
  }
  const quarter = Math.ceil(month / 3);
  const start = shiftMonth(day, view === "quarter" ? -((month - 1) % 3) : 0);
  const end = shiftDay(shiftMonth(start, view === "quarter" ? 3 : 1), -1);
  const label = language === "en"
    ? view === "quarter" ? `Q${quarter} ${year}` : `${monthTitle(start, language)} ${year}`
    : view === "quarter" ? `${year}年第${quarter}季度` : `${year}年${month}月`;
  return { start, end, label };
}

export function calendarDays(start: string, end: string) {
  return Array.from({ length: dayIndex(end) - dayIndex(start) + 1 }, (_, index) => shiftDay(start, index));
}

// Zero is a valid nutrient amount. Missing and non-finite values are unusable.
function validNutrition(value: Nutrition | null | undefined): value is Nutrition {
  return value != null && NUTRIENTS.every((key) => Number.isFinite(value[key]) && value[key] >= 0);
}

// Track unusable food entries alongside valid totals, so they cannot disappear from the completeness check.
export function calendarStats(rows: Row[], profile: Profile, start: string, end: string, today: string, now?: Date, steps?: StepIndex) {
  const intake = new Map<string, { nutrition: Nutrition | null; uncomputed: number; uncertainKcal: number; kcalLowOffset: number; kcalHighOffset: number }>();
  for (const { payload } of recordsOf(rows, "food")) {
    if (payload.day < start || payload.day > end || payload.day > today) continue;
    const entry = intake.get(payload.day) ?? { nutrition: null, uncomputed: 0, uncertainKcal: 0, kcalLowOffset: 0, kcalHighOffset: 0 };
    const total = foodTotals(payload)?.total;
    const combined = total && entry.nutrition ? sum([entry.nutrition, total]) : total;
    if (validNutrition(combined) && total) {
      entry.nutrition = combined;
      const evidence = nutritionEvidence(payload);
      if (evidence.uncertain) entry.uncertainKcal += total.kcal;
      if (evidence.kcalRange) {
        entry.kcalLowOffset += Math.min(0, evidence.kcalRange.low - total.kcal);
        entry.kcalHighOffset += Math.max(0, evidence.kcalRange.high - total.kcal);
      }
    }
    else entry.uncomputed += 1;
    intake.set(payload.day, entry);
  }
  const foodDays = new Map(recordsOf(rows, "food_day").filter(({ payload }) => payload.day <= today)
    .map(({ payload }) => [payload.day, payload]));
  const history = foodHistory(rows, shiftDay(start, -FOOD_HISTORY_DAYS), end < today ? end : today);
  const foodMarks = new Map([...foodDays].map(([day, { complete }]) => [day, complete !== false]));
  const workouts = new Map<string, Workout[]>();
  for (const { payload } of recordsOf(rows, "workout")) {
    if (payload.day < start || payload.day > end) continue;
    const entries = workouts.get(payload.day) ?? [];
    entries.push(payload);
    workouts.set(payload.day, entries);
  }
  const personalWeights = datedWeighIns(rows.filter(({ sample }) => !sample));
  const weights = personalWeights.length ? personalWeights : datedWeighIns(rows);
  const goal = deficitGoal(profile);
  let weightIndex = 0;
  let weight = profile.weight;
  let weightDay: string | null = null;
  const days = calendarDays(start, end).map((day) => {
    while (weightIndex < weights.length && weights[weightIndex].day <= day) {
      weight = weights[weightIndex].kg;
      weightDay = weights[weightIndex].day;
      weightIndex += 1;
    }
    const dayWorkouts = workouts.get(day) ?? [];
    const foodDay = foodDays.get(day);
    const savedTarget = foodDay?.target;
    const food = intake.get(day);
    const nutritionIntake = food?.nutrition ?? null;
    const kcal = nutritionIntake?.kcal ?? null;
    const uncomputedFood = food?.uncomputed ?? 0;
    const foodMarked = foodMarks.get(day) === true;
    const foodManualReview = foodMarks.get(day) === false;
    const hasIntake = kcal !== null;
    // Use recorded sessions and the last known weight at this date. Legacy activity selections are retained as data.
    const energy = day <= today ? estimateDayEnergy({ ...profile, weight }, dayWorkouts, day, steps?.get(day), today) : null;
    const expenditure = energy?.total ?? null;
    const intakeRange = suggestedIntake(profile, expenditure, goal);
    const targetSaved = day < today && validNutrition(savedTarget) && savedTarget.kcal > 0;
    const nutritionTarget = targetSaved ? savedTarget : intakeRange ? targetFromCalories(profile, intakeRange.max) : null;
    const target = nutritionTarget?.kcal ?? null;
    const accumulatedBurn = day === today ? accumulatedEnergy(energy, day, now) : null;
    const accumulatedBalance = hasIntake && accumulatedBurn !== null ? accumulatedBurn - kcal : null;
    const loggedBalance = hasIntake && expenditure !== null ? expenditure - kcal : null;
    const projectedBalance = day === today ? loggedBalance : null;
    const estimatedBalance = day < today ? loggedBalance : null;
    // Use known burn for the shared inference even if the Connector lacks a step grant.
    const foodAssessmentDeficit = day < today && loggedBalance !== null && energy?.unestimatedWorkouts === 0
      ? loggedBalance - (energy.walking.kcal ?? 0) : null;
    const foodAssessment = assessFoodDay(day, history, foodMarks, foodAssessmentDeficit, goal.max,
      profile.smartFoodCompletion !== false, day < today);
    const foodCompletion = foodAssessment.status;
    const foodComplete = (foodCompletion === "manual" || foodCompletion === "smart") && hasIntake && uncomputedFood === 0;
    const shortfall = day < today && foodComplete && energy?.unestimatedWorkouts === 0 ? loggedBalance : null;
    return { day, weight, weightDay, kcal, target, nutritionIntake, nutritionTarget, targetSaved, foodMarked, foodManualReview, foodComplete, foodCompletion, foodAssessment, foodAssessmentDeficit, uncomputedFood,
      uncertainKcal: food?.uncertainKcal ?? 0, kcalLowOffset: food?.kcalLowOffset ?? 0, kcalHighOffset: food?.kcalHighOffset ?? 0,
      deficitGoal: goal, intakeRange, energy, expenditure, accumulatedBurn, accumulatedBalance, projectedBalance, estimatedBalance,
      shortfall, overTarget: hasIntake && target !== null && Math.round(kcal) > target };
  });
  // Historical estimates use calculable logged intake. Keep fully comparable dates visible separately.
  const recorded = days.filter(({ kcal }) => kcal !== null);
  const estimated = days.filter(({ estimatedBalance }) => estimatedBalance !== null);
  const comparable = days.filter(({ shortfall }) => shortfall !== null);
  const consumed = recorded.reduce((total, day) => total + (day.kcal ?? 0), 0);
  const target = recorded.length && recorded.every((day) => day.target !== null)
    ? recorded.reduce((total, day) => total + day.target!, 0) : null;
  return {
    days, recorded: recorded.length, elapsed: days.filter(({ day }) => day <= today).length,
    historicalElapsed: days.filter(({ day }) => day < today).length,
    marked: days.filter(({ foodMarked }) => foodMarked).length, comparable: comparable.length,
    estimated: estimated.length,
    estimatedIncomplete: estimated.filter(({ foodComplete }) => !foodComplete).length,
    overTarget: recorded.filter((day) => day.overTarget).length,
    unestimatedWorkouts: recorded.reduce((total, day) => total + (day.energy?.unestimatedWorkouts ?? 0), 0),
    consumed, target,
    estimatedConsumed: estimated.length ? estimated.reduce((total, day) => total + (day.kcal ?? 0), 0) : null,
    estimatedTarget: estimated.length && estimated.every((day) => day.target !== null)
      ? estimated.reduce((total, day) => total + day.target!, 0) : null,
    estimatedExpenditure: estimated.length ? estimated.reduce((total, day) => total + (day.expenditure ?? 0), 0) : null,
    estimatedShortfall: estimated.length ? estimated.reduce((total, day) => total + (day.estimatedBalance ?? 0), 0) : null,
    expenditure: comparable.length ? comparable.reduce((total, day) => total + (day.expenditure ?? 0), 0) : null,
    shortfall: comparable.length ? comparable.reduce((total, day) => total + (day.shortfall ?? 0), 0) : null,
  };
}

export type CalendarDayStats = ReturnType<typeof calendarStats>["days"][number];

// External values and charts use intake minus burn. Deficit-specific fields elsewhere retain their original sign.
export function calorieBalance(day: CalendarDayStats) {
  const signed = (value: number | null) => value === null || value === 0 ? value : -value;
  return {
    accumulatedBurn: day.accumulatedBurn, fullDayBurn: day.expenditure,
    live: signed(day.accumulatedBalance), projected: signed(day.projectedBalance), historical: signed(day.estimatedBalance),
    plotted: signed(day.projectedBalance ?? day.estimatedBalance),
  };
}


// Use completed calendar days so today's forecast is never part of a historical average.
export function historicalEnergyStats(rows: Row[], profile: Profile, day: string, today: string, window: number, steps?: StepIndex) {
  const end = day < today ? day : shiftDay(today, -1);
  const start = shiftDay(end, 1 - window);
  const { days, estimated, estimatedShortfall, estimatedIncomplete, comparable, shortfall } =
    calendarStats(rows, profile, start, end, today, undefined, steps);
  const estimatedAverage = estimatedShortfall === null || !estimated ? null : estimatedShortfall / estimated;
  const usable = days.filter(({ shortfall }) => shortfall !== null);
  const manualDays = usable.filter(({ foodCompletion }) => foodCompletion === "manual").length;
  const unboundedFoodDays = usable.filter(({ kcal, uncertainKcal, kcalLowOffset, kcalHighOffset }) =>
    kcal !== null && kcal > 0 && uncertainKcal >= kcal / 2 && kcalLowOffset === 0 && kcalHighOffset === 0).length;
  const intakeSensitivity = (offset: "kcalLowOffset" | "kcalHighOffset") =>
    usable.length ? usable.reduce((total, day) => total + day[offset], 0) / usable.length : null;
  const low = intakeSensitivity("kcalLowOffset");
  const high = intakeSensitivity("kcalHighOffset");
  const goal = deficitGoal(profile);
  const status = deficitAverageStatus(estimatedAverage, comparable, window, goal);
  // An unconfirmed day or a known intake range that crosses a goal boundary cannot support a firm verdict.
  const unstable = comparable === window && estimatedAverage !== null && low !== null && high !== null
    && deficitAverageStatus(estimatedAverage - high, comparable, window, goal) !==
       deficitAverageStatus(estimatedAverage - low, comparable, window, goal);
  const goalStatus = unstable || (status !== "insufficient" && unboundedFoodDays * 2 >= window) ? "provisional" as const : status;
  return {
    start, end, window, estimatedDays: estimated, completeFoodDays: estimated - estimatedIncomplete,
    estimatedAverage, manualDays, smartDays: comparable - manualDays, unboundedFoodDays, goalStatus,
    intakeRangeOffsets: low === null || high === null ? null : { low, high },
    confirmedDays: comparable, confirmedAverage: shortfall === null || !comparable ? null : shortfall / comparable,
  };
}
