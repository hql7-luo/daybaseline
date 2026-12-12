import assert from "node:assert/strict";
import test from "node:test";
import { dailyHealthAdvice, nutritionAdvice } from "../src/lib/daily-advice.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { nutrition } from "../src/lib/nutrition.ts";
import { sleepGuidance, sleepQuality, sleepSchedule } from "../src/lib/sleep-quality.ts";

const day = "2026-12-05";
const evening = new Date("2026-12-06T03:00:00Z");
const target = nutrition(2200, 160, 240, 65);
const stats = (intake, uncomputedFood = 0) => [{ day, nutritionTarget: target, nutritionIntake: intake, uncomputedFood }];
const meal = (kind) => ({ kind: "food", payload: { day, meal: kind } });
const meals = ["breakfast", "lunch", "dinner"].map(meal);
const workout = (kind, minutes, intensity = "moderate") => ({ kind: "workout", payload: { day, kind, minutes, intensity, exercises: [] } });
const sport = workout("basketball", 100);
const profile = { ...DEFAULT_PROFILE, age: 29, sleepGoalMinutes: 450 };

test("balanced logged meals do not require a snack or spending the remaining budget", () => {
  const daily = stats(nutrition(2040, 162, 234, 60));
  const advice = nutritionAdvice(meals, daily, day, evening);
  assert.equal(advice.state, "covered");
  assert.equal(advice.choice, null);
  assert.match(advice.line.action_zh, /无需特意安排加餐/);
  assert.match(nutritionAdvice(meals, daily, day, evening, "hungry").line.action_zh, /可以正常少量加餐/);
});

test("154 g of 160 g and a 708 kcal planned deficit do not prompt a banana", () => {
  const actual = [{
    day, nutritionTarget: nutrition(1778, 160, 138.3, 65), nutritionIntake: nutrition(1670, 154, 107, 61.8),
    uncomputedFood: 0, projectedBalance: 708, deficitGoal: { min: 600, max: 750 },
  }];
  const rows = [meal("lunch"), meal("dinner"), workout("strength", 60)];
  for (const hunger of [undefined, "satisfied", "hungry"]) {
    const result = nutritionAdvice(rows, actual, day, evening, hunger);
    assert.equal(result.evidence.protein_near_goal, true);
    assert.equal(result.evidence.remaining_kcal, 108);
    assert.equal(result.state, "covered");
    assert.equal(result.choice, null);
  }
});

test("a large post-strength carb gap prompts food only within the remaining budget", () => {
  const rows = [...meals, workout("strength", 60)];
  const lowerCarbs = stats(nutrition(1890, 162, 138, 60));
  const fit = nutritionAdvice(rows, lowerCarbs, day, evening);
  assert.equal(fit.state, "suggested");
  assert.match(fit.line.finding_zh, /训练后.*碳水/);
  assert.ok(fit.choice.total.carbs > 0 && fit.choice.total.kcal <= 310);
  assert.equal(nutritionAdvice(rows, lowerCarbs, day, evening, "satisfied").choice, null);
  const over = nutritionAdvice([...meals, sport], stats(nutrition(2270, 126, 161, 90)), day, evening);
  assert.equal(over.state, "routine");
  assert.equal(over.choice, null);
  assert.match(over.line.action_zh, /照常吃正餐/);
});

test("only an active flexible meal suppresses otherwise useful extra protein", () => {
  const rows = [...meals.map((row) => ({ ...row, id: row.payload.meal })), sport];
  const lowProtein = stats(nutrition(1750, 120, 232, 63));
  const plain = nutritionAdvice(rows, lowProtein, day, evening);
  assert.equal(plain.state, "suggested");
  assert.match(plain.line.finding_zh, /蛋白质.*40 g/);
  const tag = { kind: "flexible_meal", id: day + "-dinner",
    payload: { day, meal: "dinner", foodIds: ["dinner"], marked: true } };
  const tagged = nutritionAdvice([...rows, tag], lowProtein, day, evening);
  assert.equal(tagged.state, "routine");
  assert.equal(tagged.evidence.flexible_today, true);
  assert.equal(tagged.choice, null);
  assert.equal(nutritionAdvice([...rows, { ...tag, payload: { ...tag.payload, marked: false } }], lowProtein, day, evening).state, "suggested");
});

test("consecutive main strength dates can surface one specific recovery action", () => {
  const main = workout("strength", 60);
  const rows = [0, 1, 2].map((offset) => ({ ...main, payload: { ...main.payload, day: shiftDay(day, -offset) } }));
  const result = dailyHealthAdvice({ rows, profile, nights: [], day, today: day, now: evening });
  const recovery = result.priorities.filter(({ category }) => category === "recovery");
  assert.equal(recovery.length, 1);
  assert.equal(recovery[0].code, "strength-recovery");
  assert.match(recovery[0].action_zh, /减一组/);
});

test("suggestions reflect dinner timing, light workouts, known fat foods, and missing values", () => {
  const oil = { name: "核桃", category: "其他", source: "label", defaultUnit: "g", defaultAmount: 20, basisGrams: 100,
    portions: {}, base: nutrition(650, 15, 14, 65) };
  const rows = [...meals, { kind: "food_preset", payload: { spec: oil, amount: 20, unit: "g", grams: 20 } }];
  const fats = nutritionAdvice(rows, stats(nutrition(1850, 166, 235, 43)), day, evening, "hungry");
  assert.ok(fats.choice.portions.some(({ name }) => name === "核桃"));
  assert.equal(fats.choice.from_history, true);
  assert.equal(nutritionAdvice(meals, stats(nutrition(1800, 110, 120, 53), 1), day, evening).state, "insufficient");
  const dinner = nutritionAdvice([meal("lunch"), workout("walking", 50, "light")], stats(nutrition(1200, 91, 135, 57)), day, evening);
  assert.equal(dinner.evidence.meal, "dinner");
  assert.equal(dinner.evidence.loaded_training, false);
  assert.match(dinner.line.action_zh, /晚餐可选/);
});

const night = (offset, patch = {}) => {
  const date = shiftDay(day, -offset);
  return { day: date, start_at: date + "T11:00:00Z", end_at: date + "T17:45:00Z", asleep_minutes: 390,
    core_minutes: 215, deep_minutes: 65, rem_minutes: 110, awake_minutes: 15, resting_hr: 57, hrv_ms: 54,
    observed_at: date + "T19:00:00Z", ...patch };
};

test("sleep timing uses the seven-night median and stays within the 30-minute advance", () => {
  const unusualDay = shiftDay(day, -3);
  const nights = Array.from({ length: 18 }, (_, offset) => offset === 3 ? night(offset, {
    start_at: unusualDay + "T08:00:00Z", end_at: unusualDay + "T14:45:00Z",
  }) : night(offset));
  const quality = sleepQuality(nights, profile, [], day);
  const plan = sleepSchedule(quality, evening);
  assert.deepEqual(plan.windows.map(({ days }) => days), [7]);
  assert.equal(plan.usual_onset, "03:00");
  assert.equal(plan.usual_wake, "09:45");
  assert.equal(plan.advance_minutes, 30);
  assert.equal(plan.prepare, "02:00");
  assert.equal(plan.in_bed, "02:15");
  assert.equal(plan.asleep_from, "02:30");
  assert.equal(plan.asleep_until, "03:00");
  assert.equal(sleepSchedule(sleepQuality([nights[0]], profile, [], day), evening), null);
  const afterMidnight = sleepSchedule(quality, new Date(day + "T10:30:00Z"));
  assert.ok(afterMidnight.prepare >= "02:30");
  assert.match(sleepGuidance(quality, true, evening)[0].action_zh, /尝试入睡/);
  assert.equal(quality.score.duration_shortfall_minutes, 60);
  assert.notEqual(quality.score.rating, "good");
});

test("stage-only changes stay in evidence and priorities are capped at three", () => {
  const stable = Array.from({ length: 18 }, (_, offset) => night(offset, { asleep_minutes: 450,
    end_at: shiftDay(day, -offset) + "T18:45:00Z", core_minutes: offset < 7 ? 195 : 265,
    rem_minutes: offset < 7 ? 185 : 115, deep_minutes: 70 }));
  const result = dailyHealthAdvice({ rows: [], profile, nights: stable, day, today: day, now: evening });
  assert.ok(result.sleep_evidence.some(({ code }) => code === "rem-higher"));
  assert.ok(result.priorities.every(({ code }) => !code.includes("rem")));
  assert.ok(result.priorities.length <= 3);
});

// A day stays reviewable after Pacific midnight, using its own saved inputs.
test("historical advice retains the sleep, recovery and nutrition findings after midnight", () => {
  const main = workout("strength", 60);
  const training = [0, 1, 2].map((offset) => ({ ...main, payload: { ...main.payload, day: shiftDay(day, -offset) } }));
  const food = { kind: "food", id: "historic-food", payload: { day, meal: "dinner", name: "Example dinner",
    amount: 1, unit: "serving", grams: null, spec: { defaultUnit: "serving", defaultAmount: 1, basisGrams: null,
      base: nutrition(1670, 154, 107, 61.8) } } };
  const mark = { kind: "food_day", id: day, payload: { day, complete: true, target: nutrition(1778, 160, 138.3, 65) } };
  const today = shiftDay(day, 1);
  const now = new Date("2026-12-06T08:25:00Z");
  const options = { profile: { ...profile, smartFoodCompletion: false }, nights: [night(0)], day, today, now };
  const rows = [...training, food, mark];
  const result = dailyHealthAdvice({ ...options, rows });
  assert.equal(result.date, day);
  assert.deepEqual(result.priorities.map(({ code }) => code), ["short-night", "strength-recovery", "nutrition-history"]);
  const history = result.priorities.find(({ category }) => category === "nutrition");
  assert.match(history.finding_zh, /当天营养基本达标/);
  assert.match(history.action_zh, /154 \/ 160 g/);
  assert.match(history.action_zh, /估算热量(缺口|盈余)/);
  assert.equal(result.nutrition, null);
  assert.ok(!result.priorities.some(({ action_zh }) => /今晚|加餐/.test(action_zh)));

  const incomplete = dailyHealthAdvice({ ...options, rows: [...training, food] });
  const partial = incomplete.priorities.find(({ category }) => category === "nutrition");
  assert.match(partial.finding_zh, /待核对/);
  assert.doesNotMatch(partial.action_zh, /缺口|盈余/);
  const noFood = dailyHealthAdvice({ ...options, rows: training });
  assert.ok(!noFood.priorities.some(({ code }) => code === "nutrition-history"));
  const newDay = dailyHealthAdvice({ ...options, day: today, rows });
  assert.ok(!newDay.priorities.some(({ code }) => code === "nutrition-history"));
});
