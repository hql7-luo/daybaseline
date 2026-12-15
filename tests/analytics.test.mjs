import test from "node:test";
import assert from "node:assert/strict";
import { nutritionSummary, nutritionTrend } from "../src/lib/analytics.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";

test("Nutrition distinguishes a missing day, a partial day, and a saved historic target", () => {
  const row = (kind, id, payload) => ({ kind, id, payload, revision: 1, cursor: 1 });
  const log = (day) => ({ day, name: "Oats", amount: 1, unit: "cup", grams: null,
    spec: { name: "Oats", basisGrams: null, defaultUnit: "cup", defaultAmount: 1, base: { kcal: 400, protein: 20, carbs: 50, fat: 10 } } });
  const rows = [row("food", "a", log("2026-10-30")), row("food", "b", log("2026-10-29")),
    row("food_day", "2026-10-29", { day: "2026-10-29", complete: true, target: { kcal: 1800, protein: 20, carbs: 200, fat: 50 } })];
  const result = nutritionTrend(rows, { ...DEFAULT_PROFILE, protein: 100 }, "2026-10-30", "2026-10-30", 3);
  assert.equal(result.days[0].nutritionIntake, null);
  assert.equal(result.days[1].targetSaved, true);
  assert.equal(result.days[1].nutritionTarget.protein, 20);
  assert.deepEqual(nutritionSummary(result.days, "protein", "2026-10-30"), { average: 20, recorded: 2, complete: 1, met: 1 });
  assert.equal(result.foods[0].frequency, 2);
  assert.equal(result.foods[0].kcal, 800);
});

test("Sleep intervals cross midnight on Pacific time and keep true elapsed time through DST", async () => {
  const { sleepTiming } = await import("../src/lib/sleep-analytics.ts");
  assert.deepEqual(sleepTiming({ day: "2026-11-02", start_at: "2026-11-01T23:15:00-08:00", end_at: "2026-11-02T07:45:00-08:00", asleep_minutes: 430 }),
    { start: -45, end: 465, elapsed: 510, repeatedHour: false });
  assert.deepEqual(sleepTiming({ day: "2026-11-01", start_at: "2026-11-01T01:40:00-07:00", end_at: "2026-11-01T01:20:00-08:00" }),
    { start: 100, end: 80, elapsed: 40, repeatedHour: true });
});

test("Recovery compares separate samples; an unrecorded stage stays null", async () => {
  const { recoveryTrend } = await import("../src/lib/sleep-analytics.ts");
  const nights = [1, 2, 3, 20, 30].map((date, i) => ({ day: `2026-11-${String(date).padStart(2, "0")}`, deep_minutes: [40, null, 60, 50, 0][i] }));
  const result = recoveryTrend(nights, "2026-11-30", 30, "deep_minutes");
  assert.equal(result.baseline, 50);
  assert.equal(result.baselineCount, 3);
  assert.equal(result.recent, 0);
  assert.equal(result.recentCount, 1);
  assert.equal(result.slots[1].value, null);
});

test("Progress excludes today's projections, bins by Pacific Monday, and leaves gaps empty", async () => {
  const { weeklyProgress } = await import("../src/lib/progress-analytics.ts");
  const row = (kind, id, payload) => ({ kind, id, payload, revision: 1, cursor: 1 });
  const day = "2026-11-24";
  const food = (day) => ({ day, name: "Test", amount: 1, unit: "bowl", grams: null,
    spec: { name: "Test", basisGrams: null, defaultUnit: "bowl", defaultAmount: 1, base: { kcal: 2000, protein: 100, carbs: 200, fat: 50 } } });
  const result = weeklyProgress([row("food", "a", food(day)), row("food", "b", food("2026-11-30")),
    row("weight", day, { day, kg: 72 }), row("weight", "2026-11-30", { day: "2026-11-30", kg: 71 })],
    { ...DEFAULT_PROFILE, age: 31 }, "2026-11-30", 30);
  assert.equal(result.weeks.at(-1).start, "2026-11-23");
  assert.equal(result.weeks.at(-1).end, "2026-11-29");
  assert.equal(result.weeks.at(-1).kg, 72);
  assert.equal(result.weeks.at(-2).deficit, null);
  assert.equal(result.foodDays, 1);
  assert.equal(result.weightDays, 1);
  assert.equal(result.change, null);
});

test("Body measurements compare like sources and reject future or unmeasured readings", async () => {
  const { measuredTrend, validBodyMeasurement } = await import("../src/lib/progress-analytics.ts");
  const tape = { id: "test", day: "2026-11-10", source: "tape", waist: 90.5 };
  assert.equal(validBodyMeasurement(tape, "2026-11-30"), true);
  assert.equal(validBodyMeasurement({ ...tape, day: "2026-12-01" }, "2026-11-30"), false);
  assert.equal(validBodyMeasurement({ ...tape, waist: undefined }, "2026-11-30"), false);
  assert.deepEqual(measuredTrend([tape, { ...tape, day: "2026-11-20", source: "scale" }], "waist", "tape", "2026-11-30"),
    [{ day: "2026-11-10", value: 90.5 }]);
});

test("Activity duration counts each session once and separates unmeasured duration and unique days", async () => {
  const { workoutAnalytics } = await import("../src/lib/workout-analytics.ts");
  const today = "2026-11-30";
  const workout = (id, kind, minutes, muscles = []) => ({ id, kind: "workout",
    payload: { kind, day: today, minutes, exercises: [], muscles }, revision: 1, cursor: 1 });
  const sample = { ...workout("sample", "basketball", 200), sample: true };
  const stats = workoutAnalytics([sample, workout("lift-a", "strength", 42, ["back"]),
    workout("lift-b", "strength", 18, ["back"]), workout("bike", "cycling", null)], today, 7);
  assert.deepEqual(stats.buckets.at(-1).minutes, [42, 18, 0, 0, 0]);
  assert.equal(stats.buckets.at(-1).untimed, 1);
  assert.equal(stats.week, 1);
  assert.equal(stats.muscles.find(({ muscle }) => muscle === "back").days, 1);
});

test("Daily activity spans Monday through Sunday and keeps weekly counts independent", async () => {
  const { workoutAnalytics } = await import("../src/lib/workout-analytics.ts");
  const workout = (day, kind, minutes) => ({ id: `${day}-${kind}`, kind: "workout",
    payload: { day, kind, minutes, exercises: [] }, revision: 1, cursor: 1 });
  const rows = [workout("2026-11-30", "strength", 50), workout("2026-11-30", "basketball", 150),
    workout("2026-12-01", "running", null), workout("2026-12-02", "walking", 30),
    workout("2026-11-29", "cycling", 45), workout("2026-06-15", "cycling", 20)];
  const current = workoutAnalytics(rows, "2026-12-01", "week");
  assert.deepEqual(current.days.map(({ day }) => day), [
    "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06",
  ]);
  assert.deepEqual(current.days[0].minutes, [50, 0, 0, 150, 0]);
  assert.deepEqual([current.days[1].untimed, current.days[2].timed], [1, 0]);
  assert.deepEqual(current.buckets.at(-1).minutes, [50, 0, 0, 150, 0]);
  assert.equal(current.week, 3);
  const history = workoutAnalytics(rows, "2026-12-01", "week", "2026-06-15");
  assert.deepEqual(history.days[0].minutes, [0, 0, 0, 0, 20]);
  assert.deepEqual(history.buckets, current.buckets);
});

test("Workout duration labels and chart ticks use readable hours and minutes", async () => {
  const { formatWorkoutDuration, workoutDurationTicks } = await import("../src/lib/workout-analytics.ts");
  assert.deepEqual([50, 150, 680].map((value) => formatWorkoutDuration(value, "zh")), ["50 分", "2 小时 30 分", "11 小时 20 分"]);
  assert.equal(formatWorkoutDuration(150, "en"), "2h 30m");
  assert.deepEqual(workoutDurationTicks(50), [0, 30, 60]);
  assert.deepEqual(workoutDurationTicks(150), [0, 60, 120, 180]);
  assert.deepEqual(workoutDurationTicks(680), [0, 180, 360, 540, 720]);
  assert.deepEqual(workoutDurationTicks(0), [0, 30, 60]);
});
