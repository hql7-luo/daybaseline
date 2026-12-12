import assert from "node:assert/strict";
import test from "node:test";
import { shiftDay } from "../src/lib/dates.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { parseLocal } from "../src/lib/parse-food.ts";
import { analyzeWeight } from "../src/lib/weight-analysis.ts";
import { currentWeightTrend, weightTrendLabel } from "../src/lib/weight-trend.ts";

const today = "2026-12-01";
const profile = { ...DEFAULT_PROFILE, age: 25, goalWeight: 74, goalDay: "2027-03-15" };
const day = (offset) => shiftDay(today, offset);
const row = (kind, id, payload) => ({ kind, id, payload, revision: 1, cursor: 0 });
const trend = (weekly, count = 90) => Array.from({ length: count }, (_, i) =>
  row("weight", day(-i), { day: day(-i), kg: 79 + i * weekly / 7 }));
const analyze = (rows) => analyzeWeight(rows, profile, today, [], false, false);
const intake = parseLocal("200g 米饭")[0];
const meals = (confirmed) => Array.from({ length: 26 }, (_, i) => {
  const date = day(-i - 1);
  return [row("food", date, { ...intake, day: date, meal: "lunch", time: 0 }),
    ...(confirmed ? [row("food_day", date, { day: date, complete: true })] : [])];
}).flat();

test("forecast requires recent, dispersed weigh-ins and never assumes zero intake", () => {
  const sparse = analyze(trend(.6, 3));
  assert.equal(sparse.status, "insufficient");
  assert.equal(sparse.forecast, null);
  assert.equal(sparse.energy.estimatedAverage, null);
  assert.equal(sparse.energy.estimatedDays, 0);
  assert.equal(analyze(trend(.6).slice(8)).forecast, null);
});

test("sustained pace yields a date range and comparison while preserving goals", () => {
  const result = analyze(trend(.6));
  assert.equal(result.status, "on-track");
  assert.ok(Math.abs(result.loss - .6) < .01);
  assert.deepEqual(result.currentTrend, currentWeightTrend(trend(.6).map(({ payload }) => payload), today));
  assert.ok(result.forecast.from < result.forecast.to);
  assert.ok(result.deadline.maxDays >= result.deadline.minDays);
  assert.deepEqual(result.windows.map(({ count }) => count), [14, 30, 90]);
  assert.ok(result.progress > 0);
  assert.ok(result.advice.includes("maintain"));
  assert.equal(analyze(trend(1.2)).status, "fast");
  assert.equal(profile.goalWeight, 74);
});

test("plateau requires confirmed coverage and is suppressed after training shifts and weight spikes", () => {
  const partial = analyze([...trend(0), ...meals(false)]);
  assert.equal(partial.energy.estimatedDays, 26);
  assert.equal(partial.energy.confirmedDays, 0);
  assert.equal(partial.status, "slow");
  const complete = [...trend(0), ...meals(true)];
  assert.equal(analyze(complete).status, "plateau");
  assert.equal(analyze(complete).forecast, null);
  assert.notEqual(analyze([...complete, row("workout", "recent", {
    day: today, kind: "basketball", minutes: 120, exercises: [],
  })]).status, "plateau");
  const spike = complete.map((r) => r.kind === "weight" && r.id === today ? { ...r, payload: { day: today, kg: 80.1 } } : r);
  assert.notEqual(analyze(spike).status, "plateau");
});


// The latest shared trend should fall back when 14 days are sparse and withhold stale weights.
test("shared trend handles sparse, stale and flat weigh-ins without changing calibration windows", () => {
  const weights = [0, 2, 4, 6, 8, 16, 19, 21, 24, 28].map((offset) => ({ day: day(-offset), kg: 80 + offset * .08 }));
  const current = currentWeightTrend([...weights, weights[0], { day: day(1), kg: 99 }], today);
  assert.equal(current.windowDays, 30);
  assert.equal(current.count, 10);
  assert.equal(current.confidence, "supported");
  assert.ok(Math.abs(current.kgPerWeek + .56) < .001);
  assert.equal(currentWeightTrend(weights, today, 14).kgPerWeek, null);
  const old = weights.map((weight) => ({ ...weight, day: shiftDay(weight.day, -6) }));
  assert.equal(currentWeightTrend(old, today).confidence, "insufficient");
  assert.equal(weightTrendLabel(null, "zh"), "数据不足");
  assert.equal(weightTrendLabel(-.099, "zh"), "变化不明显");
  assert.equal(weightTrendLabel(.099, "en"), "Little change");
  assert.equal(weightTrendLabel(-.101, "zh"), "下降 0.1 kg/周");
});
