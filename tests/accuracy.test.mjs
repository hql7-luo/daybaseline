import assert from "node:assert/strict";
import test from "node:test";
import { reviewTdeeCalibrations } from "../src/lib/calibration.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { activeCalibration } from "../src/lib/energy.ts";
import { recordsCsv } from "../src/lib/export.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { monthlyReview, recoveryReview } from "../src/lib/period-review.ts";
import { progressionTrend } from "../src/lib/strength.ts";
import { precedingMainStreak, trainingSessions } from "../src/lib/training-load.ts";

const today = "2026-12-07";
const day = (offset) => shiftDay(today, offset);
const profile = { ...DEFAULT_PROFILE, age: 30 };
const row = (kind, id, payload) => ({ kind, id, payload, revision: 1, cursor: 1 });
const press = (reps, rir) => ({ exerciseId: "press", name: "Press", muscle: "chest", mode: "dumbbell", variant: "",
  sets: Array.from({ length: 3 }, () => ({ weight: 30, unit: "kg", reps, ...(rir !== undefined ? { rir } : {}) })) });
const workout = (date, muscle, minutes, options = {}) => row("workout", date + muscle, {
  day: date, kind: "strength", muscles: [muscle], exercises: [], time: 0, note: "", minutes, ...options,
});

// Replay a light core day between main workouts; the next morning gets the same streak as Training.
test("history keeps light core logs and breaks the main strength streak", () => {
  const rows = [workout(day(-3), "chest", 45), workout(day(-2), "back", 45), workout(day(-1), "core", 10)];
  const summary = trainingSessions(rows.map(({ payload }) => payload));
  assert.equal(precedingMainStreak(summary.mainDays, today), 0);
  assert.equal(summary.recovery.length, 2);
  const month = monthlyReview(rows, profile, [], day(-3), today);
  assert.deepEqual(month.trainingSessions, { logged: 3, main: 2, recovery: 2 });
  const nights = Array.from({ length: 8 }, (_, i) => ({ day: day(-i), resting_hr: i === 0 ? 56 : i === 1 ? 64 : i === 2 ? 60 : 56 }));
  const result = recoveryReview(rows, profile, nights, today, 30);
  assert.equal(result.strengthDays, 3);
  assert.equal(result.rhr.coefficient, 1);
});

// Comparable effort can explain rep variation. A one-off decline must not become a trend.
test("RIR and working sets distinguish effort, repeated decline and short fluctuations", () => {
  const entries = (moves) => moves.map((move, index) => ({ day: day(-index - 1), move }));
  assert.equal(progressionTrend(entries([press(8, 3), press(9, 2), press(10, 1), press(10, 1)])).status, "stalled");
  assert.equal(progressionTrend(entries([press(8, 1), press(9, 1), press(10, 1)])).status, "declining");
  assert.equal(progressionTrend(entries([press(8, 1), press(10, 1), press(10, 1)])).status, "variable");
  const changed = { ...press(10), sets: press(10).sets.slice(1) };
  assert.equal(progressionTrend(entries([press(8), press(9), changed])).status, "insufficient");
  const csv = recordsCsv([workout(day(-1), "chest", 45, { strengthDetails: [press(8, 0), press(6, 4)] })], "en");
  assert.match(csv, /"RIR"\r?\n/);
  assert.match(csv, /"0"\r?\n/);
  assert.match(csv, /"4\+"/);
});

function logs(intake, weight, omit = () => false) {
  return Array.from({ length: 30 }, (_, i) => {
    const date = day(-30 + i);
    const food = { day: date, name: "Fictional meals", amount: 1, unit: "day",
      spec: { defaultUnit: "day", defaultAmount: 1, basisGrams: null, base: { kcal: intake(i), protein: 140, carbs: 255, fat: 70 } } };
    return [row("food", date, food), row("weight", date, { day: date, kg: weight(i) }),
      ...(omit(date) ? [] : [row("food_day", date, { day: date, complete: true })])];
  }).flat();
}

// A robust weight trend alone cannot validate intake that systematically omits weekends.
test("calibration withholds adjustment for disagreement and systematically missing days", () => {
  const stable = logs(() => 2100, (i) => 84 - i * .05);
  const [valid] = reviewTdeeCalibrations(stable, profile, today);
  assert.equal(valid.review.confidence, "supported");
  assert.ok(valid.suggestion);
  const [disagreement] = reviewTdeeCalibrations(logs((i) => i < 16 ? 1500 : 2300, (i) => 84 - i * .05), profile, today);
  assert.equal(disagreement.reason, "window-disagreement");
  assert.equal(disagreement.suggestion, null);
  const dropsSunday = (date) => new Date(date + "T00:00:00Z").getUTCDay() === 0;
  const [biased] = reviewTdeeCalibrations(logs(() => 2100, (i) => 84 - i * .05, dropsSunday), profile, today);
  assert.equal(biased.reason, "food-representativeness");
  const [variation] = reviewTdeeCalibrations(logs(() => 2100, (i) => 84 - i * .05 + (i === 29 ? 2 : 0)), profile, today);
  assert.equal(variation.reason, "weight-variation");
  const events = [row("health_event", "trip", { category: "travel", start: day(-8), end: day(-4) })];
  assert.equal(reviewTdeeCalibrations([...stable, ...events], profile, today)[0].reason, "health-context");
});

// A whole-day total can still overlap basketball, even with full step coverage.
test("walking stays embedded when workout overlap is unresolved; restore is date effective", () => {
  const data = logs(() => 2100, (i) => 84 - i * .05);
  const steps = new Map(Array.from({ length: 30 }, (_, i) => [day(-i - 1), {
    day: day(-i - 1), steps: 8500, override_steps: null, is_final: true,
  }]));
  const [clean] = reviewTdeeCalibrations(data, profile, today, false, steps);
  assert.ok(clean.suggestion.walkingAdjustment > 0);
  const sessions = [...data, workout(day(-2), "legs", null, { kind: "basketball", activeCaloriesOverride: 400 })];
  const [overlapped] = reviewTdeeCalibrations(sessions, profile, today, false, steps);
  assert.equal(overlapped.completeStepDays, 14);
  assert.equal(overlapped.unseparatedStepDays, 1);
  assert.equal(overlapped.suggestion.walkingAdjustment, undefined);
  const earlier = { fromDay: day(-7), days: 14, baseline: 2000, tdee: 2350 };
  const reset = { fromDay: today, days: 14, baseline: 0, tdee: 0, formula: true };
  const settings = { ...profile, energyCalibrations: [earlier, reset] };
  assert.equal(activeCalibration(settings, day(-1)), earlier);
  assert.equal(activeCalibration(settings, today), undefined);
});
