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
  assert.match(nutritionAdvice(meals, daily, day, evening, "hungry").line.action_zh, /可以正常加餐/);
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

test("protein and carbs after basketball can produce a measured combo with a small or exhausted budget", () => {
  const incomplete = stats(nutrition(2250, 126, 161, 90));
  const result = nutritionAdvice([...meals, sport], incomplete, day, evening);
  assert.equal(result.evidence.meal, "snack");
  assert.equal(result.evidence.loaded_training, true);
  assert.equal(result.evidence.remaining_kcal, -50);
  assert.equal(result.choice.portions.length, 2);
  assert.ok(result.choice.total.protein >= 15 && result.choice.total.carbs >= 20);
  assert.match(result.line.finding_zh, /100 分钟篮球/);
  assert.match(result.line.action_zh, /可以按需要进食/);
  assert.equal(nutritionAdvice([...meals, sport], incomplete, day, evening, "satisfied").choice, null);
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

test("sleep timing combines available 3/7/30 windows and only advances gradually", () => {
  const nights = Array.from({ length: 18 }, (_, offset) => night(offset));
  const quality = sleepQuality(nights, profile, [], day);
  const plan = sleepSchedule(quality, true, evening);
  assert.deepEqual(plan.windows.map(({ days }) => days), [3, 7, 30]);
  assert.equal(plan.usual_onset, "03:00");
  assert.equal(plan.usual_wake, "09:45");
  assert.equal(plan.advance_minutes, 45);
  assert.equal(plan.prepare, "01:30");
  assert.equal(plan.in_bed, "01:45");
  assert.equal(plan.asleep_from, "02:00");
  assert.equal(plan.asleep_until, "02:30");
  assert.equal(sleepSchedule(sleepQuality([nights[0]], profile, [], day), true, evening), null);
  const afterMidnight = sleepSchedule(quality, true, new Date(day + "T10:30:00Z"));
  assert.ok(afterMidnight.prepare >= "02:30");
  assert.match(sleepGuidance(quality, true, evening)[0].action_zh, /尝试入睡/);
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
