import assert from "node:assert/strict";
import test from "node:test";
import { createBackup, demoBackupData, parseBackup } from "../src/lib/backup.ts";
import { calorieBalance, calendarStats } from "../src/lib/calendar.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { flexibleBalance, flexibleMealChange, flexibleMeals } from "../src/lib/flexible-meals.ts";
import { classifyMeal, reconcileFlexibleMeals, withFlexibleReconciliation } from "../src/lib/meal-intent.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { muscleVolume } from "../src/lib/muscle-volume.ts";
import { foodTotals, nutritionEvidence } from "../src/lib/nutrition.ts";
import { normalizedSleepSegments, sleepDay, validSleepSourceSessions } from "../src/lib/sleep.ts";
import { sleepGuidance, sleepQuality } from "../src/lib/sleep-quality.ts";

const date = "2026-11-20";
const today = "2026-11-21";
const profile = { ...DEFAULT_PROFILE, age: 30, sex: "male", height: 172, weight: 80 };
const row = (kind, id, payload) => ({ kind, id, payload, revision: 1, cursor: 1 });
const kcal = (value) => ({ kcal: value, protein: 20, carbs: 30, fat: 5 });
const food = (date, id, value, meal = "snack", extra = {}) => row("food", id, {
  name: id, day: date, meal, time: 0, grams: null, amount: 1, unit: "serving", note: "", lookup: "", estimatedPortion: false,
  spec: { name: id, source: "manual", basisGrams: null, defaultUnit: "serving", defaultAmount: 1, portions: {}, base: kcal(value) },
  ...extra,
});
const apply = (rows, changes) => changes.reduce((all, change) =>
  [...all.filter(({ kind, id }) => kind !== change.kind || id !== change.id), row(change.kind, change.id, change.payload)], rows);

test("automatic meal tags re-evaluate whole meals, including calorie changes and new training", () => {
  const rows = [food(date, "prior", 1050, "lunch"), food(date, "dish-a", 425), food(date, "dish-b", 425)];
  const addition = food(date, "dish-c", 350);
  const combined = apply(rows, withFlexibleReconciliation(rows, [addition], today, profile));
  const tag = flexibleMeals(combined, today)[0];
  assert.equal(tag.source, "automatic");
  assert.equal(tag.evidence.mealKcal, 1200);
  assert.deepEqual(reconcileFlexibleMeals(combined, [date], today, profile), []);
  const slight = apply(combined, withFlexibleReconciliation(combined, [food(date, "dish-a", 410)], today, profile));
  assert.equal(flexibleMeals(slight, today)[0].source, "automatic");
  const workout = row("workout", "sport", { day: date, kind: "basketball", time: 0, minutes: 120, activeCaloriesOverride: 1500, exercises: [] });
  const trained = apply(slight, withFlexibleReconciliation(slight, [workout], today, profile));
  assert.equal(flexibleMeals(trained, today).length, 0);
  assert.equal(trained.find(({ id }) => id === tag.id).payload, null);
  const removed = [workout, slight.find(({ id }) => id === "dish-c")].map((entry) => ({ ...entry, payload: null }));
  const reduced = apply(trained, withFlexibleReconciliation(trained, removed, today, profile));
  assert.equal(flexibleMeals(reduced, today).length, 0);
});

test("cross-date changes preserve the user's confirmed tag and dismissal", () => {
  const original = [food(date, "a", 550), food(date, "b", 380), food(date, "c", 340), food(today, "other", 850, "lunch")];
  const confirmed = apply(original, flexibleMealChange(original, date, "snack", true, "User choice", undefined, "manual"));
  const dismissal = apply(confirmed, flexibleMealChange(confirmed, date, "snack", false));
  const moved = food(today, "a", 550);
  for (const rows of [confirmed, dismissal]) {
    const changes = withFlexibleReconciliation(rows, [moved], today, profile);
    assert.ok(changes.every(({ id }) => id !== date + "-snack"));
  }
  assert.equal(classifyMeal(original, [], date, "snack", { intent: "regular" }, true, { profile }), "none");
});

test("today's plot uses the full-day projection while historical totals exclude today", () => {
  const rows = [food(date, "previous", 1300), food(today, "today", 700)];
  const { days } = calendarStats(rows, profile, date, today, today, new Date(today + "T18:00:00Z"));
  const [past, live] = days.map(calorieBalance);
  assert.equal(past.historical, past.plotted);
  assert.equal(live.projected, live.plotted);
  assert.notEqual(live.live, live.projected);
  assert.equal(flexibleBalance(rows, profile, date, today, today).total, past.historical);
});

test("sleep segments deduplicate overlap, exclude gaps and round-trip in backup", () => {
  const segments = [
    { kind: "main", startAt: date + "T01:00:00-08:00", endAt: date + "T05:00:00-08:00" },
    { kind: "catch_up", startAt: date + "T07:00:00-08:00", endAt: date + "T09:00:00-08:00" },
    { kind: "nap", startAt: date + "T08:30:00-08:00", endAt: date + "T09:00:00-08:00" },
  ];
  const saved = normalizedSleepSegments(date, [...segments, segments[0]]);
  assert.equal(saved.segments.length, 3);
  assert.deepEqual(sleepDay(undefined, saved.segments), { mainMinutes: 240, extraMinutes: 120, totalMinutes: 360,
    recordedSegments: 3, usesExplicitMain: true, ambiguous: false });
  const backup = createBackup("demo", demoBackupData([row("sleep_segments", date, saved)]));
  assert.deepEqual(parseBackup(backup, "demo").data.records[0].payload, saved);
  const unknown = sleepDay({ start_at: segments[0].startAt, end_at: segments[0].endAt, asleep_minutes: 360 }, saved.segments.slice(1));
  assert.equal(unknown.extraMinutes, null);
});

test("nutrition provenance retains one logged estimate, with range only when supplied", () => {
  const base = food(date, "estimate", 400).payload;
  const dinner = { ...base, nutritionOrigin: "restaurant_estimate", spec: {
    ...base.spec, source: "estimate", bounds: { low: kcal(290), high: kcal(510) },
  } };
  assert.deepEqual(nutritionEvidence(dinner), { origin: "restaurant_estimate", uncertain: true, kcalRange: { low: 290, high: 510 } });
  assert.equal(foodTotals(dinner).total.kcal, 400);
  assert.equal(nutritionEvidence({ ...base, nutritionOrigin: "image_estimate" }).kcalRange, null);
});

test("muscle volume counts one direct working set with known RIR, while excluding warmups", () => {
  const rows = [row("workout", "bench", { day: date, time: 0, kind: "strength", muscles: ["chest", "arms"], exercises: [],
    strengthDetails: [{ exerciseId: "bench", name: "Bench", muscle: "chest", mode: "barbell", variant: "",
      sets: [{ weight: 20, unit: "kg", reps: 12, warmup: true }, { weight: 60, unit: "kg", reps: 8, rir: 2 }] }] })];
  const result = muscleVolume(rows, today, 7);
  const chest = result.find(({ muscle }) => muscle === "chest");
  const arms = result.find(({ muscle }) => muscle === "arms");
  assert.deepEqual([chest.work, chest.frequency, chest.knownRir, chest.nearFailure, chest.baseline], [1, 1, 1, 1, null]);
  assert.equal(arms.work, 0);
});

test("bedtime variability triggers bedtime advice without a wake-time claim", () => {
  const nights = Array.from({ length: 30 }, (_, index) => {
    const day = shiftDay(today, -index);
    const end = Date.parse(day + "T16:00:00Z");
    return { day, start_at: new Date(end - (index < 7 && index % 2 ? 580 : 440) * 60_000).toISOString(),
      end_at: new Date(end).toISOString(), asleep_minutes: 430 };
  });
  const guidance = sleepGuidance(sleepQuality(nights, profile, [], today), false, new Date(today + "T18:00:00Z"));
  assert.ok(guidance.some(({ code, action_zh }) => code === "bedtime" && /尝试入睡|睡前准备/.test(action_zh)));
  assert.ok(guidance.every(({ code }) => code !== "wake-time"));
});

test("Apple sleep sessions retain measured duration and do not add an overlapping source session twice", () => {
  const main = { start_at: date + "T01:00:00-08:00", end_at: date + "T05:10:00-08:00", asleep_minutes: 240, in_bed_minutes: 250 };
  const catchUp = { start_at: date + "T07:00:00-08:00", end_at: date + "T09:10:00-08:00", asleep_minutes: 120 };
  const overlap = { start_at: date + "T08:30:00-08:00", end_at: date + "T09:30:00-08:00", asleep_minutes: 50 };
  const sessions = [main, catchUp, catchUp, overlap];
  assert.equal(validSleepSourceSessions(date, sessions), true);
  const night = { ...main, day: date, source_sessions: sessions };
  const summary = sleepDay(night, []);
  assert.equal(summary.totalMinutes, 360);
  assert.equal(summary.extraMinutes, 120);
  assert.equal(summary.overlappingSource, true);
});
