import assert from "node:assert/strict";
import test from "node:test";
import { calendarStats, historicalEnergyStats } from "../src/lib/calendar.ts";
import { calibrateTdee } from "../src/lib/calibration.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { accumulatedEnergy, dailyDeficitStatus, estimateDayEnergy } from "../src/lib/energy.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { remainingCaloriesAsCarbs } from "../src/lib/nutrition.ts";
import { estimateExtraWalking } from "../src/lib/walking-energy.ts";

const today = "2026-11-30";
const yesterday = shiftDay(today, -1);
const profile = { ...DEFAULT_PROFILE, age: 30, height: 173, weight: 80, deficitLower: 400, deficitUpper: 500 };
const snapshot = (steps, day = today, final = day < today, override = null) => ({
  day, steps, is_final: final, override_steps: override, observed_at: day + "T19:00:00Z", received_at: day + "T19:00:00Z",
});
const workout = (kind, minutes, day = today) => ({ day, kind, minutes });
const log = (kind, day, payload = {}) => ({ kind, id: day, cursor: 1, payload: { ...payload, day } });
const food = (day) => log("food", day, { name: "Example", amount: 1, unit: "meal", grams: null,
  spec: { defaultUnit: "meal", defaultAmount: 1, basisGrams: null, base: { kcal: 1800, protein: 120, carbs: 195, fat: 60 } } });

// The cumulative snapshot contributes once; a corrected count is authoritative, even when it is zero.
test("walking counts steps above basal activity, caps outliers and separates a partial or missing record from zero", () => {
  // 80 kg, 173 cm man: step 0.718 m, 0.5 kcal/kg/km net, so about 28.7 kcal per 1,000 steps above 2,500.
  const body = { weight: 80, height: 173, sex: "male" };
  const eight = estimateExtraWalking(snapshot(8000), [], today, today, body);
  assert.equal(eight.kcal, 158);
  assert.equal(eight.reason, "estimated");
  assert.deepEqual([eight.detail.countedSteps, eight.detail.kcalPer1000, eight.detail.capped], [5500, 29, false]);
  assert.equal(estimateExtraWalking(snapshot(2500), [], today, today, body).kcal, 0);
  assert.equal(estimateExtraWalking(snapshot(2600), [], today, today, body).kcal, 3);
  // More steps always add more, with no plateau below the 40,000-step ceiling.
  const series = [5000, 10000, 15000, 20000, 30000, 40000].map((steps) => estimateExtraWalking(snapshot(steps), [], today, today, body).kcal);
  assert.deepEqual(series, [72, 215, 359, 503, 790, 1077]);
  // A taller person takes longer steps and covers more distance per step.
  assert.ok(estimateExtraWalking(snapshot(8000), [], today, today, { ...body, height: 190 }).kcal > 158);
  assert.equal(estimateExtraWalking(snapshot(8000), [], today, today, 80).kcal, 154);
  assert.deepEqual(estimateExtraWalking(snapshot(12000, today, false, 0), [], today, today, 80), { kcal: 0, reason: "reserve" });
  assert.deepEqual(estimateExtraWalking(snapshot(8000, yesterday, false), [], yesterday, today, 80), { kcal: null, reason: "partial" });
  assert.deepEqual(estimateExtraWalking(undefined, [], today, today, 80), { kcal: null, reason: "missing" });
  assert.deepEqual(estimateExtraWalking(snapshot(8000), [], today, today, null), { kcal: null, reason: "weight" });
  const outlier = estimateExtraWalking(snapshot(150000), [], today, today, body);
  assert.deepEqual([outlier.kcal, outlier.detail.capped], [1077, true]);
  assert.equal(estimateExtraWalking(snapshot(150000, shiftDay(today, 1)), [], shiftDay(today, 1), today, 80).kcal, null);
});

test("timed workouts reserve their own steps; an untimed non-strength session withholds walking", () => {
  for (const kind of ["basketball", "running", "walking", "incline", "treadmill", "other", "unknown"]) {
    const logged = [workout(kind, null)];
    const plain = estimateDayEnergy(profile, logged, today);
    const linked = estimateDayEnergy(profile, logged, today, snapshot(18000));
    assert.equal(linked.total, plain.total, kind);
    assert.equal(linked.workoutDetails.length, 1);
    assert.deepEqual(linked.walking, { kcal: null, reason: "overlap" });
  }
  // 30 basketball minutes reserve 3,300 steps: 18,000 − 3,300 − 2,500 = 12,200 counted steps.
  const game = estimateDayEnergy(profile, [workout("basketball", 30)], today, snapshot(18000));
  assert.deepEqual([game.walking.kcal, game.walking.detail.sessionSteps], [350, 3300]);
  assert.equal(game.total, game.baseline + game.training + 350);
  // A walk with distance reserves distance ÷ step length.
  const walk = estimateDayEnergy(profile, [{ ...workout("walking", 30), distanceKm: 3 }], today, snapshot(18000));
  assert.deepEqual([walk.walking.kcal, walk.walking.detail.sessionSteps], [325, 4179]);
  // A long session can use up the day's steps without making walking negative.
  assert.deepEqual(estimateDayEnergy(profile, [workout("basketball", 120)], today, snapshot(9000)).walking.kcal, 0);
  const sessions = [workout("strength", 30), workout("cycling", 20), workout("basketball", 20, yesterday)];
  const mixed = estimateDayEnergy(profile, sessions, today, snapshot(15000));
  assert.equal(mixed.walking.kcal, 322);
  assert.equal(mixed.workoutDetails.length, 2);
  assert.equal(mixed.total, mixed.baseline + mixed.training + 322);
  // An untimed lift still counts walking, reserving an hour of gym steps.
  const untimed = estimateDayEnergy(profile, [workout("strength", null)], today, snapshot(15000)).walking;
  assert.deepEqual([untimed.kcal, untimed.detail.sessionSteps], [307, 1800]);
  assert.equal(estimateDayEnergy(profile, [], today, snapshot(15000)).workoutDetails.length, 0);
});

test("same-day updates recalculate once and historical totals preserve a saved target", () => {
  const now = new Date(today + "T20:00:00Z");
  const historyTarget = { kcal: 2000, protein: 160, fat: 50, carbs: 227 };
  const weighIn = log("weight", yesterday, { kg: 80 });
  const rows = [food(today), food(yesterday), weighIn, log("food_day", yesterday, { complete: true, target: historyTarget })];
  const step = snapshot(8000);
  const steps = new Map([[today, step], [yesterday, snapshot(8000, yesterday)]]);
  const stats = () => calendarStats(rows, { ...profile, weight: 90 }, yesterday, today, today, now, steps).days;
  const [history, daily] = stats();
  const base = calendarStats(rows, { ...profile, weight: 90 }, yesterday, today, today, now).days.at(-1);
  assert.equal(daily.expenditure - base.expenditure, 158);
  assert.equal(daily.projectedBalance - base.projectedBalance, 158);
  assert.equal(daily.target - base.target, 158);
  assert.equal(daily.accumulatedBurn - base.accumulatedBurn, 158);
  assert.equal(history.target, historyTarget.kcal);
  assert.equal(history.energy.walking.kcal, 158);
  const weekly = historicalEnergyStats(rows, profile, today, today, 7, steps);
  assert.equal(weekly.estimatedDays, 1);
  assert.equal(weekly.estimatedAverage, history.estimatedBalance);
  steps.set(today, { ...step });
  assert.equal(stats()[1].expenditure, daily.expenditure);
  steps.set(today, snapshot(9000));
  assert.equal(stats()[1].expenditure - daily.expenditure, 29);
  steps.set(today, snapshot(9000, today, false, 7000));
  assert.equal(stats()[1].expenditure - base.expenditure, 129);
  assert.equal(accumulatedEnergy(daily.energy, yesterday, now), null);
});

// Reuse the same completed-day window for today's card and historical selection.
test("the seven-day average skips missing days and anchors to the selected completed day", () => {
  const start = shiftDay(today, -7);
  const older = shiftDay(today, -8);
  const recorded = [food(older), food(start), food(yesterday), food(today)];
  const history = (rows, date = today, steps) => historicalEnergyStats(rows, profile, date, today, 7, steps);
  const current = history(recorded);
  assert.deepEqual([current.start, current.end, current.estimatedDays], [start, yesterday, 2]);
  assert.deepEqual(history(recorded.slice(0, 3)), current);
  assert.equal(history([food(today)]).estimatedAverage, null);
  assert.equal(history(recorded, start).end, start);
  assert.equal(history(recorded, start).estimatedDays, 2);
  const correctedSteps = new Map([[yesterday, snapshot(8000, yesterday)]]);
  assert.equal(history(recorded, today, correctedSteps).estimatedAverage, current.estimatedAverage + 79);
});

// The two overview windows share eligibility and never treat absent daily intake as zero.
test("the 30-day average excludes today and requires comparable food coverage", () => {
  const start = shiftDay(today, -30);
  const earlier = food(start);
  earlier.payload.spec.base.kcal = 1200;
  const recorded = [food(shiftDay(start, -1)), earlier, food(yesterday), food(today)];
  const history = (rows, day = today) => historicalEnergyStats(rows, { ...profile, smartFoodCompletion: false }, day, today, 30);
  const stats = history(recorded);
  const burn = estimateDayEnergy(profile, [], yesterday).total;
  assert.deepEqual([stats.start, stats.end, stats.estimatedDays], [start, yesterday, 2]);
  assert.equal(stats.estimatedAverage, burn - 1500);
  assert.equal(stats.goalStatus, "provisional");
  assert.deepEqual(history(recorded.slice(0, -1)), stats);
  assert.equal(history(recorded, start).end, start);
  assert.equal(history([food(today)]).goalStatus, "insufficient");

  const dates = Array.from({ length: 30 }, (_, index) => shiftDay(start, index));
  const foods = dates.map((day) => {
    const entry = food(day);
    entry.payload.spec.base.kcal = burn - 450;
    return entry;
  });
  const marks = dates.map((day) => log("food_day", day, { complete: true }));
  assert.equal(history(foods).estimatedDays, 30);
  assert.equal(history(foods).goalStatus, "provisional");
  assert.equal(history([...foods, ...marks.slice(0, -1)]).goalStatus, "provisional");
  assert.equal(history([...foods, ...marks]).goalStatus, "met");
});

test("calibration separates only verified full step windows and never adds to a legacy baseline", () => {
  const rows = Array.from({ length: 30 }, (_, index) => {
    const day = shiftDay(today, index - 30);
    return [food(day), log("food_day", day, { complete: true }), log("weight", day, { kg: 80 - index * .08 })];
  }).flat();
  const sessions = [log("workout", yesterday, { kind: "basketball", minutes: null, activeCaloriesOverride: 400 })];
  const steps = new Map(Array.from({ length: 30 }, (_, index) => {
    const day = shiftDay(today, index - 30);
    return [day, snapshot(9000, day)];
  }));
  for (const window of [14, 30]) {
    const legacy = calibrateTdee([...rows, ...sessions], profile, today, window);
    const overlapping = calibrateTdee([...rows, ...sessions], profile, today, window, false, steps);
    assert.equal(overlapping.completeStepDays, window);
    assert.equal(overlapping.unseparatedStepDays, 1);
    assert.deepEqual(overlapping.suggestion, legacy.suggestion);

    // A confirmed zero can be separated even on a day with a manually logged workout.
    const clean = new Map(steps);
    clean.set(yesterday, snapshot(0, yesterday));
    const proposed = calibrateTdee([...rows, ...sessions], profile, today, window, false, clean);
    assert.equal(proposed.completeStepDays, window);
    assert.ok(proposed.suggestion.walkingAdjustment > 0);
    assert.equal(proposed.suggestion.tdee, legacy.suggestion.tdee);
    assert.equal(proposed.suggestion.baseline, legacy.suggestion.baseline - proposed.suggestion.walkingAdjustment);
    const prior = { ...profile, energyCalibrations: [{ ...legacy.suggestion, fromDay: today, days: window }] };
    const next = { ...profile, energyCalibrations: [{ ...proposed.suggestion, fromDay: today, days: window }] };
    assert.deepEqual(estimateDayEnergy(prior, [], today, snapshot(9000)).walking, { kcal: null, reason: "calibration" });
    assert.equal(estimateDayEnergy(next, [], today, snapshot(9000)).total, proposed.suggestion.baseline + 187);
    const partial = new Map(steps);
    partial.set(yesterday, snapshot(9000, yesterday, false));
    const blocked = calibrateTdee([...rows, ...sessions], profile, today, window, false, partial);
    assert.equal(blocked.completeStepDays, window - 1);
    assert.deepEqual(blocked.suggestion, legacy.suggestion);
  }
});


test("optional carbohydrate allowance derives from calories left rather than carb grams or a ceiling", () => {
  assert.equal(remainingCaloriesAsCarbs(2100, 1800), 75);
  assert.equal(remainingCaloriesAsCarbs(2100, 2200), 0);
  assert.equal(remainingCaloriesAsCarbs(2100, null), null);
  assert.equal(remainingCaloriesAsCarbs(null, 1800), null);
});

test("live calorie estimates never determine deficit goal status", () => {
  const goal = { min: 600, max: 750 };
  const today = "2026-12-12";
  for (const kcal of [null, -100, 670, 1200]) {
    assert.equal(dailyDeficitStatus(kcal, true, today, today, goal), "in-progress");
  }
  assert.equal(dailyDeficitStatus(670, true, "2026-12-13", today, goal), "insufficient");
  assert.equal(dailyDeficitStatus(670, false, "2026-12-11", today, goal), "provisional");
  assert.equal(dailyDeficitStatus(670, true, "2026-12-11", today, goal), "met");
  assert.equal(dailyDeficitStatus(1200, true, "2026-12-11", today, goal), "above");
  assert.equal(dailyDeficitStatus(470, true, "2026-12-11", today, goal), "below");
});
