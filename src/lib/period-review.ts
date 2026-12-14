import type { StepIndex } from "./steps.ts";
import { analyticsRows, mean, nutritionSummary } from "./analytics.ts";
import { calendarPeriod, calendarStats, shiftMonth } from "./calendar.ts";
import { dayIndex, shiftDay } from "./dates.ts";
import { recordsOf, type Profile, type Row } from "./model.ts";
import { compareWorkingPerformance, strengthEntries, strengthHistorySetup } from "./strength.ts";
import { precedingMainStreak, trainingSessions } from "./training-load.ts";
import { datedWeighIns } from "./trends.ts";
import { sleepTrend, type Night } from "./sleep.ts";

export type ReviewRange = 30 | 90 | "all";
export const reviewNutrients = ["kcal", "protein", "carbs", "fat"] as const;

const positive = (value: number | null | undefined) => value != null && Number.isFinite(value) && value > 0 ? value : null;
const average = (values: (number | null | undefined)[]) => mean(values.filter((value): value is number => value != null && Number.isFinite(value)));

// Keep one comparison per variant and calendar day, with the preceding session as its reference.
function performanceChanges(rows: Row[], profile: Profile, from: string, end: string) {
  const variants = new Map<string, ReturnType<typeof strengthEntries>>();
  const changes = new Map<string, number[]>();
  const entries = strengthEntries(recordsOf(rows, "workout"), end, profile.strengthHistoryLinks);
  for (const entry of entries) {
    const setup = strengthHistorySetup(entry.move);
    if (!setup) continue;
    const key = JSON.stringify([entry.move.exerciseId, setup]);
    const group = variants.get(key) ?? [];
    if (group.at(-1)?.day === entry.day) continue;
    group.push(entry);
    variants.set(key, group);
  }
  for (const group of variants.values()) {
    for (let i = 0; i + 1 < group.length; i++) {
      const { day, move } = group[i];
      if (day < from) break;
      const { direction } = compareWorkingPerformance(move, group[i + 1].move);
      if (direction === "unknown") continue;
      const values = changes.get(day) ?? [];
      values.push(direction === "up" ? 1 : direction === "down" ? -1 : 0);
      changes.set(day, values);
    }
  }
  return changes;
}

type Pair = readonly [number, number];
function association(values: Pair[]) {
  const count = values.length;
  if (count < 8) return { count, coefficient: null };
  const x = mean(values.map(([value]) => value))!;
  const y = mean(values.map(([, value]) => value))!;
  const varianceX = values.reduce((total, [a]) => total + (a - x) ** 2, 0);
  const varianceY = values.reduce((total, [, b]) => total + (b - y) ** 2, 0);
  const scale = Math.sqrt(varianceX * varianceY);
  const product = values.reduce((total, [a, b]) => total + (a - x) * (b - y), 0);
  return { count, coefficient: scale > 0 ? Math.min(1, Math.max(-1, product / scale)) : null };
}

export function recoveryReview(rows: Row[], profile: Profile, nights: Night[], today: string, window: ReviewRange, steps?: StepIndex) {
  const source = analyticsRows(rows);
  const workouts = recordsOf(source, "workout");
  const from = window === "all" ? workouts.reduce((first, { payload }) => payload.day < first ? payload.day : first, today)
    : shiftDay(today, 1 - window);
  const changes = performanceChanges(source, profile, from, today);
  const daily = new Map(calendarStats(source, profile, shiftDay(from, -7), today, today, undefined, steps).days.map((entry) => [entry.day, entry]));
  const strengthDays = new Set(workouts.filter(({ payload }) => payload.kind === "strength").map(({ payload }) => payload.day));
  const classified = trainingSessions(workouts.map(({ payload }) => payload));
  const byDay = new Map(nights.map((night) => [night.day, night]));
  const sleepPairs: Pair[] = [], energyPairs: Pair[] = [], proteinPairs: Pair[] = [], rhrPairs: Pair[] = [], hrvPairs: Pair[] = [];
  for (const [day, values] of changes) {
    const score = mean(values)!;
    const sleep = positive(byDay.get(day)?.asleep_minutes);
    if (sleep !== null) sleepPairs.push([sleep, score]);
    const prior = Array.from({ length: 7 }, (_, index) => daily.get(shiftDay(day, -index - 1)));
    const deficit = prior.flatMap((entry) => entry?.shortfall != null ? [entry.shortfall] : []);
    const protein = prior.flatMap((entry) => entry?.foodComplete && entry.nutritionIntake ? [entry.nutritionIntake.protein] : []);
    if (deficit.length >= 3) energyPairs.push([mean(deficit)!, score]);
    if (protein.length >= 3) proteinPairs.push([mean(protein)!, score]);
  }
  // Count only the recorded streak immediately before the reading.
  let recoveryDays = 0;
  for (const night of byDay.values()) {
    if (night.day < from || night.day > today) continue;
    const rhr = positive(night.resting_hr), hrv = positive(night.hrv_ms);
    if (rhr === null && hrv === null) continue;
    const streak = precedingMainStreak(classified.mainDays, night.day);
    recoveryDays++;
    if (rhr !== null) rhrPairs.push([streak, rhr]);
    if (hrv !== null) hrvPairs.push([streak, hrv]);
  }
  const goal = profile.sleepGoalMinutes ?? 480;
  const split = (meetsGoal: boolean) => {
    const group = sleepPairs.filter(([minutes]) => (minutes >= goal) === meetsGoal);
    return { days: group.length, maintained: group.filter(([, score]) => score >= 0).length };
  };
  return { from, strengthDays: [...strengthDays].filter((day) => day >= from && day <= today).length, comparedDays: changes.size, recoveryDays,
    sleep: association(sleepPairs), deficit: association(energyPairs), protein: association(proteinPairs),
    rhr: association(rhrPairs), hrv: association(hrvPairs), below: split(false), met: split(true) };
}

export function monthlyReview(rows: Row[], profile: Profile, nights: Night[], month: string, today: string, steps?: StepIndex) {
  const period = calendarPeriod(month, "month");
  const end = period.end > today ? today : period.end;
  const from = period.start;
  const source = analyticsRows(rows);
  const { days, recorded, comparable, estimated } = calendarStats(source, profile, from, end, today, undefined, steps);
  const weighIns = datedWeighIns(source).filter(({ day }) => day >= from && day <= end);
  const kg = mean(weighIns.map(({ kg }) => kg));
  const nightsInMonth = nights.filter(({ day }) => day >= from && day <= end);
  const history = recordsOf(source, "workout").filter(({ payload }) => payload.day <= end);
  const workouts = history.filter(({ payload }) => payload.day >= from);
  const classified = trainingSessions(workouts.map(({ payload }) => payload), history.map(({ payload }) => payload));
  const activity = Object.fromEntries((["strength", "basketball", "cardio"] as const).map((key) => {
    const group = workouts.filter(({ payload }) => key === "cardio"
      ? payload.kind !== "strength" && payload.kind !== "basketball" : payload.kind === key);
    const minutes = group.flatMap(({ payload }) => payload.minutes != null ? [payload.minutes] : []);
    return [key, { count: group.length, minutes: minutes.length ? minutes.reduce((a, b) => a + b) : null, timed: minutes.length }];
  }));
  const changes = [...performanceChanges(source, profile, from, end).values()].flat();
  const elapsed = dayIndex(end) - dayIndex(from) + 1;
  const averages = Object.fromEntries(reviewNutrients.map((nutrient) => [nutrient, nutritionSummary(days, nutrient, today)]));
  const { bedtime, wake } = sleepTrend(nightsInMonth, end, elapsed);
  return { from, end, previous: shiftMonth(from, -1), elapsed, kg, weighIns: weighIns.length,
    toGoal: kg !== null && profile.goalWeight > 0 ? kg - profile.goalWeight : null,
    foodDays: recorded, comparable, estimated, deficit: average(days.map(({ estimatedBalance }) => estimatedBalance)),
    confirmedDeficit: average(days.map(({ shortfall }) => shortfall)), averages, activity,
    trainingSessions: { logged: classified.logged, main: classified.main.length, recovery: classified.recovery.length },
    strength: { up: changes.filter((value) => value > 0).length, steady: changes.filter((value) => value === 0).length, down: changes.filter((value) => value < 0).length },
    sleepDays: nightsInMonth.filter((night) => positive(night.asleep_minutes) !== null).length,
    sleepMinutes: average(nightsInMonth.map((night) => positive(night.asleep_minutes))),
    bedtime, wake,
    rhr: average(nightsInMonth.map((night) => positive(night.resting_hr))),
    hrv: average(nightsInMonth.map((night) => positive(night.hrv_ms))),
  };
}
