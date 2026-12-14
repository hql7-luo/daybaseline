import assert from "node:assert/strict";
import test from "node:test";
import { isDay, shiftDay, todayLA, weekStart } from "../src/lib/dates.ts";
import { DEFAULT_PROFILE, dailyTarget, energyEstimate, recordsOf } from "../src/lib/model.ts";
import { CATALOG } from "../src/lib/catalog.ts";
import { foodTotals, MACROS, nutrition, nutritionSources, round, withNutritionTotals } from "../src/lib/nutrition.ts";
import { inferDay, parseLocal } from "../src/lib/parse-food.ts";
import { trend, trendReview, weeklyWorkouts } from "../src/lib/trends.ts";
import { applyChanges, emptySnapshot, mergeRemote, visibleRows } from "../src/lib/persistence.ts";
import { recordsCsv } from "../src/lib/export.ts";
import { normalizeAgentBatch, normalizeAgentFood, agentRevision } from "../src/lib/agent-contract.ts";
import { usdaResult } from "../src/server/usda.ts";
import { parseProviderItems } from "../src/server/ai-output.ts";
import { calendarPeriod, calendarStats, shiftMonth } from "../src/lib/calendar.ts";
import { calibrateTdee } from "../src/lib/calibration.ts";
import { activeCalibration, deficitAverageStatus, deficitGoal, estimateDayEnergy, estimateWorkoutEnergy, suggestedIntake, validDeficit } from "../src/lib/energy.ts";

test("LA midnight, DST and Monday-based weeks use calendar dates", () => {
  assert.equal(todayLA(new Date("2026-11-23T07:59:00Z")), "2026-11-22");
  assert.equal(todayLA(new Date("2026-11-23T08:00:00Z")), "2026-11-23");
  assert.equal(shiftDay("2026-11-01", 1), "2026-11-02");
  assert.equal(weekStart("2026-11-22"), "2026-11-16");
  assert.equal(isDay("2026-02-30"), false);
});

test("baseline waits for an adult profile and old target snapshots can still be read", () => {
  assert.equal(energyEstimate(DEFAULT_PROFILE), null);
  assert.equal(energyEstimate({ ...DEFAULT_PROFILE, height: 173, weight: 78, age: 25, sex: "male" }).bmr, 1741);
  assert.deepEqual(dailyTarget({ ...DEFAULT_PROFILE, protein: 160, fat: 65, calories: { strength: 2100 } }, "strength"),
    nutrition(2100, 160, 218.75, 65));
});

test("deficit-average status uses the displayed value, configured range and historical coverage", () => {
  const goal = deficitGoal({ ...DEFAULT_PROFILE, deficitLower: 600, deficitUpper: 750 });
  assert.equal(deficitAverageStatus(285, 7, 7, goal), "below");
  assert.equal(deficitAverageStatus(-285, 7, 7, goal), "below");
  assert.equal(deficitAverageStatus(599.8, 7, 7, goal), "met");
  assert.equal(deficitAverageStatus(750, 7, 7, goal), "met");
  assert.equal(deficitAverageStatus(751, 7, 7, goal), "above");
  assert.equal(deficitAverageStatus(650, 7, 7, { min: 650, max: 650 }), "met");
  assert.equal(deficitAverageStatus(650, 6, 7, goal), "provisional");
  assert.equal(deficitAverageStatus(null, 0, 7, goal), "insufficient");
});

test("macro sources group and sort known portions, mark missing nutrition and agree with the daily intake", () => {
  const day = "2026-11-22";
  const portion = parseLocal("200g 米饭")[0];
  const entry = (name, values) => ({
    ...withNutritionTotals({ ...portion, name }, values),
    day, meal: "lunch", time: 1,
  });
  const chicken = entry("Chicken", nutrition(140, 30, 0, 2));
  const egg = entry("Egg", nutrition(70, 6, 1, 5));
  const entries = [chicken, egg, entry("chicken", nutrition(70, 15, 0, 1)),
    { ...egg, spec: null }, entry("Oil", nutrition(45, 0, 0, 5)), { ...portion, name: "Unknown", spec: null, day }];
  const rows = entries.map((payload, i) => ({ kind: "food", id: String(i), payload }));
  const total = calendarStats(rows, DEFAULT_PROFILE, day, day, day).days[0].nutritionIntake;
  assert.deepEqual(nutritionSources(entries, "protein"), [
    { name: "Chicken", grams: 45, missing: false }, { name: "Egg", grams: 6, missing: true },
    { name: "Oil", grams: 0, missing: false }, { name: "Unknown", grams: null, missing: true },
  ]);
  for (const macro of MACROS) {
    const knownGrams = nutritionSources(entries, macro).flatMap(({ grams }) => grams === null ? [] : [grams]);
    assert.equal(knownGrams.reduce((sum, grams) => sum + grams, 0), total[macro]);
  }
});

// A single daily marker stores the budget used when the food log was completed.
function markFoodDay(day, target) {
  return { id: day, kind: "food_day", payload: { day, target } };
}

test("calendar totals distinguish logged, marked and comparable dates", () => {
  assert.deepEqual(calendarPeriod("2024-02-29", "quarter"), {
    start: "2024-01-01", end: "2024-03-31", label: "2024年第1季度",
  });
  assert.equal(shiftMonth("2026-01-31", 1), "2026-02-01");
  const first = "2026-01-06";
  const second = "2026-01-07";
  const before = "2026-01-05";
  const future = "2026-01-09";
  const profile = { ...DEFAULT_PROFILE, age: 25, height: 173, sex: "male" };
  const savedTarget = nutrition(2030, 145, 205, 70);
  const entry = (id, day, qty) => ({
    id, kind: "food", payload: { ...parseLocal(`${qty}g 米饭`)[0], day, meal: "lunch", time: 1 },
  });
  const rows = [
    entry("food-a", first, 200), entry("food-b", second, 2000), entry("future", future, 100),
    { id: "w1", kind: "weight", payload: { day: "2026-01-01", kg: 78 } },
    { id: "w2", kind: "weight", payload: { day: second, kg: 76 } },
    { id: "workout", kind: "workout", payload: { day: first, kind: "strength", muscles: ["chest"], exercises: [] } },
    { id: first, kind: "activity", payload: { day: first, activity: "basketball" } },
    markFoodDay(first, dailyTarget(profile, "basketball")), markFoodDay(second, savedTarget), markFoodDay(future, savedTarget),
  ];
  const stats = calendarStats(rows, profile, before, "2026-01-11", shiftDay(second, 1));
  assert.equal(stats.recorded, 2);
  assert.equal(stats.elapsed, 4);
  assert.equal(stats.marked, 2);
  assert.equal(stats.comparable, 1);
  assert.equal(stats.overTarget, 1);
  assert.equal(stats.target, profile.calories.basketball + savedTarget.kcal);
  assert.equal(stats.consumed, 2860);
  assert.equal(stats.expenditure, energyEstimate({ ...profile, weight: 76, level: "low" }).tdee);
  assert.equal(stats.unestimatedWorkouts, 1);
  assert.equal(stats.shortfall, stats.expenditure - 2600);
  const [empty, missingDuration, complete] = stats.days;
  assert.equal(empty.kcal, null);
  assert.equal(missingDuration.expenditure, energyEstimate({ ...profile, weight: 78, level: "low" }).tdee);
  assert.equal(missingDuration.foodComplete, true);
  assert.equal(missingDuration.shortfall, null);
  assert.equal(complete.foodComplete, true);
  assert.equal(complete.targetSaved, true);
  assert.deepEqual(complete.nutritionTarget, savedTarget);
  assert.equal(stats.days.find(({ day }) => day === future).foodMarked, false);
  assert.equal(calendarStats(rows, DEFAULT_PROFILE, before, second, second).shortfall, null);
  assert.equal(weeklyWorkouts([rows[5].payload], second).muscles.chest.size, 1);
});

test("historical estimates distinguish unconfirmed food from comparable complete days", () => {
  const day = "2026-11-22";
  const today = "2026-11-23";
  const profile = { ...DEFAULT_PROFILE, age: 25, height: 173, weight: 78, sex: "male", deficitLower: 300, deficitUpper: 500 };
  const target = nutrition(2100, 150, 240, 60);
  const rice = { kind: "food", id: "rice", payload: { ...parseLocal("200g 米饭")[0], day, meal: "lunch", time: 1 } };
  const invalid = { kind: "food", id: "unknown", payload: { ...rice.payload, spec: null } };
  const marked = markFoodDay(day, target);
  const stats = (rows, settings = profile) => calendarStats(rows, settings, day, day, today);

  const partial = stats([rice]);
  assert.equal(partial.days[0].kcal, 260);
  assert.equal(partial.days[0].foodComplete, false);
  assert.equal(partial.days[0].targetSaved, false);
  assert.equal(partial.days[0].nutritionTarget.kcal, partial.days[0].expenditure - 300);
  assert.equal(partial.days[0].estimatedBalance, partial.days[0].expenditure - 260);
  assert.equal(partial.estimated, 1);
  assert.equal(partial.estimatedIncomplete, 1);
  assert.equal(partial.estimatedShortfall, partial.days[0].estimatedBalance);
  assert.equal(partial.days[0].shortfall, null);
  assert.equal(partial.shortfall, null);
  assert.equal(partial.expenditure, null);

  const complete = stats([rice, marked]).days[0];
  assert.equal(complete.foodComplete, true);
  assert.equal(complete.shortfall, complete.expenditure - 260);
  assert.deepEqual(complete.nutritionIntake, foodTotals(rice.payload).total);
  assert.deepEqual(complete.nutritionTarget, target);
  assert.equal(stats([rice, marked], { ...profile, height: Infinity }).days[0].shortfall, null);

  const needsReview = stats([rice, invalid, marked]).days[0];
  assert.equal(needsReview.foodMarked, true);
  assert.equal(needsReview.foodComplete, false);
  assert.equal(needsReview.uncomputedFood, 1);
  assert.equal(needsReview.kcal, 260);
  assert.equal(needsReview.shortfall, null);

  const empty = stats([marked]).days[0];
  assert.equal(empty.foodMarked, true);
  assert.equal(empty.foodComplete, false);
  assert.equal(empty.kcal, null);
  assert.equal(empty.estimatedBalance, null);
  assert.equal(empty.shortfall, null);
  const water = { ...rice, payload: { ...withNutritionTotals({ ...rice.payload, name: "水" }, nutrition(0, 0, 0, 0)), day, meal: "lunch", time: 1 } };
  const zero = stats([water, marked]);
  assert.equal(zero.recorded, 1);
  assert.equal(zero.days[0].kcal, 0);
  assert.equal(zero.days[0].estimatedBalance, zero.days[0].expenditure);

  const reopened = stats([rice, { ...marked, payload: null }]).days[0];
  assert.equal(reopened.foodMarked, false);
  assert.equal(reopened.targetSaved, false);
  assert.deepEqual(reopened.nutritionTarget, partial.days[0].nutritionTarget);
  assert.equal(reopened.shortfall, null);
});

test("calendar distinguishes a long basketball and lifting day from lifting with short cardio", () => {
  const longDay = "2026-11-22";
  const shortDay = "2026-11-23";
  const future = "2026-11-24";
  const profile = { ...DEFAULT_PROFILE, age: 25, height: 173, sex: "male", weight: 80, level: "high" };
  const workout = (kind, day, minutes) => ({ kind: "workout", id: `${day}-${kind}`, payload: { day, kind, minutes, exercises: [] } });
  const rows = [workout("strength", longDay, 60), workout("basketball", longDay, 150),
    workout("strength", shortDay, 60), workout("incline", shortDay, 15), workout("other", shortDay, null),
    workout("basketball", future, 150),
    { kind: "food", id: "day-food", payload: { ...parseLocal("1600g 米饭")[0], day: longDay, meal: "lunch", time: 1 } },
    markFoodDay(longDay, dailyTarget(profile, "both")),
  ];
  const stats = calendarStats(rows, profile, longDay, future, shortDay);
  const [long, short, next] = stats.days;
  assert.equal(long.energy.baseline, 2114);
  assert.equal(short.energy.baseline, 2114);
  assert.equal(long.energy.training, 1260);
  assert.equal(short.energy.training, 300);
  assert.equal(long.expenditure, 3374);
  assert.equal(short.expenditure, 2414);
  assert.equal(long.shortfall, 1294);
  assert.equal(short.shortfall, null);
  assert.equal(short.energy.unestimatedWorkouts, 1);
  assert.equal(next.expenditure, null);
  assert.equal(stats.expenditure, long.expenditure);
  assert.equal(stats.unestimatedWorkouts, 0);
  assert.equal(calendarStats(rows, { ...profile, age: null }, longDay, longDay, shortDay).days[0].energy.training, 1260);
});

test("legacy activity choices add no burn and workouts use the weight available on their date", () => {
  const day = "2026-11-23";
  const tomorrow = "2026-11-24";
  const profile = { ...DEFAULT_PROFILE, age: 25, height: 173, sex: "male", weight: 80 };
  const workout = (id, kind, minutes) => ({ kind: "workout", id, payload: { day, kind, minutes, exercises: [] } });
  const food = { kind: "food", id: "lunch", payload: { ...parseLocal("200g 米饭")[0], day, meal: "lunch", time: 1 } };
  const workoutRows = [workout("strength-a", "strength", 35), workout("strength-b", "strength", 25),
    workout("bike", "other", 25), workout("unmeasured-cardio", "incline", null), workout("unmeasured-ball", "basketball", null)];
  const choice = (activity, logs = workoutRows, today = day) => calendarStats([
    ...logs, food, markFoodDay(day, dailyTarget(profile, activity)),
    { kind: "activity", id: day, payload: { day, activity } },
  ], profile, day, day, today).days[0];
  const views = ["rest", "strength", "basketball", "both"].map((activity) => choice(activity));
  assert.deepEqual(views.map(({ expenditure }) => expenditure), [2377, 2377, 2377, 2377]);
  assert.deepEqual(views.map(({ target }) => target), [1777, 1777, 1777, 1777]);
  assert.ok(views.every(({ shortfall, energy }) => shortfall === null && energy.unestimatedWorkouts === 2));
  const planOnly = choice("strength", []);
  assert.equal(planOnly.expenditure, planOnly.energy.baseline);
  assert.equal(planOnly.energy.workoutDetails.length, 0);
  assert.equal(planOnly.energy.unestimatedWorkouts, 0);
  assert.equal(planOnly.foodComplete, true);
  assert.equal(planOnly.shortfall, null);

  const ball = workout("game", "basketball", 120);
  const twoHours = choice("rest", [ball]);
  assert.equal(twoHours.energy.workoutDetails[0].extraKcal, 840);
  assert.equal(twoHours.expenditure, 2954);
  assert.equal(twoHours.projectedBalance, 2694);
  assert.equal(twoHours.target, 2354);
  const past = choice("basketball", [ball], tomorrow);
  assert.equal(past.target, profile.calories.basketball);
  assert.equal(past.shortfall, 2694);

  const priorDay = shiftDay(day, -4);
  const weight = (date, kg) => ({ kind: "weight", id: date, payload: { day: date, kg } });
  const measured = calendarStats([ball, weight(priorDay, 76), weight(tomorrow, 82)], profile, day, day, tomorrow).days[0];
  assert.equal(measured.weight, 76);
  assert.equal(measured.weightDay, priorDay);
  assert.equal(measured.energy.training, 798);
});

test("exercise method accounts for duration, pace, grade and reference-only device calories", () => {
  const base = { day: "2026-11-23", minutes: 30, exercises: [] };
  const run = estimateWorkoutEnergy({ ...base, kind: "running", distanceKm: 5 }, 80);
  assert.equal(run.met, 9.3);
  assert.equal(run.basis, "pace");
  assert.ok(Math.abs(run.extraKcal - 348.6) < 1e-9);
  const incline = estimateWorkoutEnergy({ ...base, kind: "incline", speedKph: 4.5, gradePercent: 6 }, 80);
  assert.equal(incline.basis, "treadmill");
  assert.equal(incline.referenceCode, "ACSM walk");
  assert.ok(Math.abs(incline.extraKcal - 187.2) < 1e-9);
  assert.ok(Math.abs(incline.grossKcal - incline.extraKcal - 42) < 1e-9);
  const bike = { ...base, kind: "cycling", speedKph: 18, deviceCalories: { kcal: 750, source: "Test display", kind: "total" } };
  assert.equal(estimateWorkoutEnergy(bike, 80).met, 6.8);
  assert.ok(estimateWorkoutEnergy(bike, 80).extraKcal < 250);
  assert.equal(estimateWorkoutEnergy({ ...bike, activeCaloriesOverride: 0 }, 80).extraKcal, 0);
  assert.equal(estimateWorkoutEnergy({ ...bike, minutes: null, activeCaloriesOverride: 125 }, 80).grossKcal, null);
  assert.equal(estimateWorkoutEnergy({ ...bike, minutes: null }, 80).extraKcal, null);
  assert.equal(estimateWorkoutEnergy({ ...base, kind: "walking" }, 80).basis, "default");
});

test("live balance accrues over the LA day, using logged rather than planned exercise", () => {
  const profile = { ...DEFAULT_PROFILE, age: 25, height: 173, sex: "male", weight: 80 };
  // These dates have 23 and 25 hours, respectively, with different midnight offsets.
  for (const [day, midpoint] of [["2026-03-08", "2026-03-08T19:30:00Z"], ["2026-11-01", "2026-11-01T19:30:00Z"]]) {
    const rows = [
      { kind: "food", id: "lunch", payload: { ...parseLocal("200g 米饭")[0], day, meal: "lunch", time: 1 } },
      { kind: "workout", id: "lift", payload: { day, kind: "strength", minutes: 60, exercises: [] } },
      { kind: "activity", id: day, payload: { day, activity: "both" } },
    ];
    const [live] = calendarStats(rows, profile, day, day, day, new Date(midpoint)).days;
    assert.equal(live.energy.baseline, 2114);
    assert.equal(live.energy.loggedTraining, 210);
    assert.equal(live.accumulatedBurn, 1267);
    assert.equal(live.accumulatedBalance, 1007);
    assert.equal(live.projectedBalance, 2064);
    const empty = calendarStats(rows.slice(1), profile, day, day, day, new Date(midpoint)).days[0];
    assert.equal(empty.accumulatedBurn, live.accumulatedBurn);
    assert.equal(empty.accumulatedBalance, null);
    assert.equal(empty.projectedBalance, null);
  }
});

test("suggested intake follows the editable deficit range and respects existing macro targets", () => {
  const oldProfile = { ...DEFAULT_PROFILE, sex: "male", protein: 160, fat: 65 };
  delete oldProfile.deficitLower;
  delete oldProfile.deficitUpper;
  assert.deepEqual(deficitGoal(oldProfile), { min: 600, max: 750 });
  assert.equal(validDeficit(750, 600), false);
  assert.equal(validDeficit(500.25, 600), false);
  assert.deepEqual(suggestedIntake(oldProfile, 2400), { min: 1650, max: 1800 });
  assert.deepEqual(suggestedIntake({ ...oldProfile, deficitLower: 400, deficitUpper: 500 }, 2400), { min: 1900, max: 2000 });
  assert.deepEqual(suggestedIntake(oldProfile, 2150), { min: 1500, max: 1550 });
  assert.equal(suggestedIntake(oldProfile, 1900), null);
  assert.equal(suggestedIntake({ ...oldProfile, age: 17 }, 2600), null);
  assert.equal(suggestedIntake(oldProfile, 1800), null);
  assert.equal(suggestedIntake({ ...oldProfile, fat: 200 }, 2500), null);
});

test("calibration checks complete food, distributed recent weights, and recorded workout duration", () => {
  const today = "2026-11-29";
  const profile = { ...DEFAULT_PROFILE, age: 25, weight: 80 };
  const target = dailyTarget(profile, "rest");
  const rice = parseLocal("1500g 米饭")[0];
  const rows = [];
  for (let index = 0; index < 30; index++) {
    const day = shiftDay(today, index - 30);
    rows.push({ kind: "food", id: day, payload: { ...rice, day, meal: "lunch", time: 1 } }, markFoodDay(day, target),
      { kind: "weight", id: day, cursor: 2, payload: { day, kg: 80 - index * 0.08 } });
  }
  const start = shiftDay(today, -30);
  const last = shiftDay(today, -1);
  const workout = { kind: "workout", id: "basketball", payload: { day: last, kind: "basketball", minutes: 60, exercises: [] } };
  const sample = { kind: "workout", id: "demo", sample: true, payload: { ...workout.payload, minutes: null } };
  const duplicate = { kind: "weight", id: "old", cursor: 1, payload: { day: last, kg: 90 } };
  const todayFood = { kind: "food", id: today, payload: { ...rice, day: today, meal: "lunch", time: 1 } };
  const complete = [...rows, workout, sample, duplicate, todayFood, markFoodDay(today, target)];
  for (const days of [14, 30]) {
    const result = calibrateTdee(complete, profile, today, days);
    assert.equal(result.completeFoodDays, days);
    assert.equal(result.weightDays, days);
    assert.equal(result.averageIntake, 1950);
    assert.ok(Math.abs(result.weightChangeKgPerWeek + 0.56) < 1e-8);
    assert.equal(result.estimatedTdee, 2566);
    assert.equal(result.missingTrainingDays, 0);
    assert.deepEqual(result.suggestion, { tdee: 2566, baseline: Math.round(2566 - result.averageTraining) });
  }
  assert.equal(calibrateTdee(complete.filter(({ kind }) => kind !== "food_day"), profile, today, 30).reason, "food-coverage");
  assert.equal(calibrateTdee(complete.filter(({ kind, payload }) => kind !== "weight" || payload.day >= shiftDay(start, 15)),
    profile, today, 30).reason, "weight-coverage");
  const untimed = { ...workout, payload: { ...workout.payload, minutes: null } };
  const blocked = calibrateTdee([...complete.filter(({ id }) => id !== workout.id), untimed], profile, today, 14);
  assert.equal(blocked.reason, "workout-coverage");
  assert.equal(blocked.estimatedTdee, 2566);
  assert.equal(blocked.suggestion, null);
  assert.equal(profile.energyCalibrations, undefined);
});

test("later confirmed baselines preserve earlier estimates", () => {
  const profile = { ...DEFAULT_PROFILE, age: 25, energyCalibrations: [
    { fromDay: "2026-11-23", days: 30, baseline: 2300, tdee: 2500 },
    { fromDay: "2026-11-17", days: 14, baseline: 2150, tdee: 2400 },
  ] };
  assert.equal(activeCalibration(profile, "2026-11-16"), undefined);
  assert.equal(estimateDayEnergy(profile, [], "2026-11-16").source, "formula");
  assert.equal(estimateDayEnergy(profile, [], "2026-11-17").total, 2150);
  assert.equal(estimateDayEnergy(profile, [], "2026-11-23").total, 2300);
  assert.equal(estimateDayEnergy(profile, [], "2026-11-29").source, "calibrated");
});

test("local Chinese examples resolve known references and keep restaurant ranges", () => {
  const results = parseLocal("今天中午吃了两碗米饭、三个鸡蛋和一份炒牛肉");
  assert.deepEqual(results.map((food) => food.name), ["白米饭", "鸡蛋", "炒牛肉"]);
  assert.equal(results[0].grams, 300);
  assert.equal(foodTotals(results[0]).total.kcal, 390);
  assert.equal(results[1].grams, 150);
  assert.ok(foodTotals(results[2]).bounds.high.kcal > foodTotals(results[2]).total.kcal);
  const noodles = parseLocal("晚上吃了200g鸡胸肉和一碗面");
  assert.equal(foodTotals(noodles[0]).total.protein, 62.04);
  assert.equal(noodles[1].grams, 180);
  const scoop = parseLocal("刚刚喝了两勺蛋白粉")[0];
  assert.equal(scoop.amount, 2);
  assert.equal(scoop.spec.source, "estimate");
  assert.equal(parseLocal("今天在外面吃了一份牛肉拉面")[0].name, "牛肉拉面");
});

test("English, fractions, known raw weights, unknown foods and user labels", () => {
  const parsed = parseLocal("I ate 2 eggs and 200 g raw chicken breast");
  assert.equal(parsed[0].spec.fdcId, 173424);
  assert.equal(parsed[1].spec.fdcId, 171077);
  assert.equal(parseLocal("半碗米饭")[0].grams, 75);
  assert.equal(parseLocal("一碗半米饭")[0].grams, 225);
  assert.equal(parseLocal("banana 1/2 serving")[0].grams, 59);
  const apple = parseLocal("100g苹果")[0];
  assert.equal(apple.spec.fdcId, 171688);
  assert.equal(foodTotals(apple).total.kcal, 52);
  assert.equal(parseLocal("一个苹果")[0].grams, 182);
  const unknown = parseLocal("一份花雕鱼")[0];
  assert.equal(unknown.name, "花雕鱼");
  assert.equal(foodTotals(unknown), null);
  assert.equal(inferDay("昨天吃了饭", "2026-11-23", "2026-11-23"), "2026-11-22");
  const preferred = { ...CATALOG.find(({ name }) => name === "乳清蛋白粉"), source: "label", base: nutrition(120, 25, 2, 1) };
  const whey = parseLocal("两勺蛋白粉", [preferred, ...CATALOG])[0];
  assert.equal(foodTotals(whey).total.protein, 50);
  assert.equal(whey.spec.source, "label");
});

test("spoken nutrition applies to its food and saved portions take precedence over defaults", () => {
  const [whey, banana] = parseLocal("两勺蛋白粉，每勺120大卡，24克蛋白，再加一根香蕉");
  assert.equal(foodTotals(whey).total.kcal, 240);
  assert.equal(foodTotals(whey).total.protein, 48);
  assert.equal(banana.name, "香蕉");
  assert.equal(parseLocal("两勺蛋白粉 每勺120大卡24克蛋白").length, 1);
  const english = parseLocal("2 scoops whey protein, 120 kcal per scoop, 24 g protein");
  assert.equal(english.length, 1);
  assert.equal(foodTotals(english[0]).total.protein, 48);
  assert.equal(foodTotals(parseLocal("200 g cooked white rice")[0]).total.kcal, 260);
  const [unknown] = parseLocal("一盒验收饮料，120大卡，蛋白质6克");
  assert.equal(foodTotals(unknown), null);
  assert.deepEqual(unknown.reportedNutrition, { kcal: 120, protein: 6 });
  const spec = { ...whey.spec, defaultAmount: 1, basisGrams: null, base: nutrition(120, 24, 2, 1) };
  const saved = { spec, amount: 2, unit: "勺", grams: 60 };
  const [habitual] = parseLocal("蛋白粉", [spec, ...CATALOG], [saved]);
  assert.equal(habitual.amount, 2);
  assert.equal(foodTotals(habitual).total.kcal, 240);
});

test("exports workout duration once for a session with multiple exercises", () => {
  const move = { name: "深蹲", muscle: "legs", weight: 40, unit: "kg", sets: 3, reps: 8 };
  const payload = { day: "2026-11-23", kind: "strength", exercises: [move, { ...move, name: "腿弯举" }], minutes: 45, note: "", time: 0 };
  const csv = recordsCsv([{ id: "leg", kind: "workout", payload }]);
  const [, first, second] = csv.split("\r\n").map((row) => row.slice(1, -1).split('","'));
  assert.equal(first[12], "45");
  assert.equal(second[12], "");
  assert.equal(second[3], "腿弯举");
});

test("USDA mapping rejects incomplete results, and the model can only supply parsing fields", () => {
  const food = { fdcId: 99999, description: "Fixture chicken", dataType: "Foundation", foodNutrients: [
    { nutrientId: 2048, unitName: "KCAL", value: 160 }, { nutrientId: 1003, unitName: "G", value: 30 },
    { nutrientId: 1004, unitName: "G", value: 4 }, { nutrientId: 1005, unitName: "G", value: 0 },
  ] };
  assert.equal(usdaResult(food).base.carbs, 0);
  assert.equal(usdaResult({ ...food, foodNutrients: food.foodNutrients.slice(0, 2) }), null);
  assert.equal(usdaResult({ ...food, dataType: "Branded" }), null);
  const [item] = parseProviderItems(JSON.stringify({ items: [
    { name: "米饭", amount: 150, unit: "g", grams: 150, lowGrams: 100, highGrams: 210, kcal: 9000, fdcId: 9 },
  ] }));
  assert.equal(item.kcal, undefined);
  assert.equal(item.fdcId, undefined);
  assert.deepEqual(item.photoRange, { low: 100, high: 210 });
  const draft = { ...parseLocal("150g米饭")[0], photoRange: item.photoRange };
  assert.deepEqual([foodTotals(draft).bounds.low.kcal, foodTotals(draft).bounds.high.kcal], [130, 273]);
});

test("training counts distinct days and 14-day reviews require two comparable weekly changes", () => {
  const today = "2026-11-22";
  const originalBudget = DEFAULT_PROFILE.calories.rest;
  const workouts = [{ day: "2026-11-16", kind: "strength", minutes: 35, exercises: [{ muscle: "legs" }] },
    { day: "2026-11-16", kind: "strength", minutes: 15, exercises: [{ muscle: "legs" }] },
    { day: "2026-11-17", kind: "basketball", exercises: [] }];
  const week = weeklyWorkouts(workouts, today);
  assert.equal(week.muscles.legs.size, 1);
  assert.equal(week.strength, 1);
  assert.equal(week.basketball, 1);
  const days = (length, start, slope) => Array.from({ length }, (_, i) => ({ day: shiftDay(start, i), kg: 80 - i * slope }));
  assert.equal(trend([{ day: today, kg: 78 }], today, DEFAULT_PROFILE).rate, null);
  assert.equal(trendReview(days(14, "2026-10-26", 0.01), "2026-11-08", DEFAULT_PROFILE).adjustment, 0);
  assert.equal(trendReview(days(28, "2026-10-26", 0.01), today, DEFAULT_PROFILE).adjustment, -125);
  assert.equal(trendReview(days(28, "2026-10-26", 0.13), today, DEFAULT_PROFILE).adjustment, 125);
  assert.equal(trendReview(days(28, "2026-10-26", 0.01), today, { ...DEFAULT_PROFILE, handledReview: today }).adjustment, 0);
  assert.equal(round(trend(days(28, "2026-10-26", 0.07), today, DEFAULT_PROFILE).rate, 2), 0.49);
  assert.equal(DEFAULT_PROFILE.calories.rest, originalBudget);
});

test("browser writes, reversals, CSV guarding, and independent remote records", () => {
  const day = "2026-11-22";
  const food = { ...parseLocal("100g 米饭")[0], name: "=SUM(1,1)", day, meal: "lunch", time: 4 };
  const source = { kind: "food", id: "d1", payload: food };
  const local = applyChanges(emptySnapshot(), [source], false);
  assert.equal(recordsOf(visibleRows(local), "food").length, 1);
  const csv = recordsCsv(visibleRows(local));
  assert.ok(csv.includes('"\'=SUM(1,1)"'));
  assert.equal(recordsOf(visibleRows(applyChanges(local, [{ ...source, payload: null }], false)), "food").length, 0);
  const restored = applyChanges(emptySnapshot(), [{ ...source, sample: true }], false);
  assert.equal(visibleRows(restored)[0].sample, true);
  assert.ok(!recordsCsv(visibleRows(restored)).includes("SUM(1,1)"));
  const cloud = applyChanges(emptySnapshot(), [source, { ...source, payload: null }], true);
  assert.deepEqual(cloud.pending.map(({ expected }) => expected), [0, 1]);
  const merged = mergeRemote(cloud, [{ ...source, id: "agent-2", revision: 1, cursor: 6 }], true);
  assert.equal(merged.cursor, 6);
  assert.deepEqual(recordsOf(visibleRows(merged), "food").map(({ id }) => id), ["agent-2"]);
});

test("external contract requires complete values, valid history dates and an edit revision", () => {
  const rice = { name: "米饭", amount: 150, unit: "g", kcal: 195, protein_g: 4, carbs_g: 42, fat_g: 0.4 };
  const batch = normalizeAgentBatch({ date: "2026-11-20", meal: "lunch", items: [rice, rice], input_type: "photo", preview: true }, "2026-11-22");
  assert.equal(batch.items.length, 2);
  assert.equal(batch.items[0].grams, 150);
  assert.equal(batch.items[0].source, "estimate");
  assert.equal(batch.confirmed, false);
  assert.throws(() => normalizeAgentFood({ ...rice, protein_g: null }));
  assert.throws(() => normalizeAgentFood({ ...rice, grams: 130 }));
  assert.throws(() => normalizeAgentBatch({ ...batch, date: "2026-11-23" }, "2026-11-22"));
  assert.throws(() => normalizeAgentBatch({ ...batch, items: [{ ...rice, source: "label" }] }, "2026-11-22"));
  assert.throws(() => agentRevision(null), { status: 428 });
  assert.equal(agentRevision('"2"'), 2);
});
