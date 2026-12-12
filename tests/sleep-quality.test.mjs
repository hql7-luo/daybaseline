import assert from "node:assert/strict";
import test from "node:test";
import { shiftDay } from "../src/lib/dates.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { sleepGuidance, sleepQuality, sleepStages } from "../src/lib/sleep-quality.ts";
import { recommendTraining } from "../src/lib/training-cycle.ts";

const day = "2026-12-03";
const profile = { ...DEFAULT_PROFILE, sleepGoalMinutes: 450 };
const sample = (daysAgo, details = {}) => {
  const date = shiftDay(day, -daysAgo);
  return { day: date, start_at: date + "T07:30:00Z", end_at: date + "T15:30:00Z",
    asleep_minutes: 450, core_minutes: 250, deep_minutes: 80, rem_minutes: 120, awake_minutes: 24,
    resting_hr: 58, hrv_ms: 52, observed_at: date + "T16:00:00Z", ...details };
};
const prior = Array.from({ length: 13 }, (_, index) => sample(index + 7));

// Partial stages retain null; the measured total anchors the chart.
test("stage sums reconcile small rounding discrepancies and expose unknown minutes", () => {
  const missing = sleepStages(sample(0, { rem_minutes: null }));
  assert.equal(missing.unclassified, 120);
  assert.equal(missing.share.rem, null);
  assert.equal(missing.asleep, 450);
  assert.equal(missing.onset_to_wake_share, 93.75);
  assert.equal(missing.awake, 24);
  assert.equal(missing.sleep_efficiency, null);
  assert.equal(sleepStages(sample(0, { in_bed_minutes: 500 })).sleep_efficiency, 90);
  const separated = sleepStages(sample(0, { start_at: day + "T04:00:00Z" }));
  assert.equal(separated.onset_to_wake_share, null);
  assert.equal(separated.awake, 24);
  const rounded = sleepStages(sample(0, { rem_minutes: 122 }));
  assert.equal(rounded.rounding, true);
  assert.ok(Math.abs(Object.values(rounded.drawing).reduce((sum, value) => sum + value, 0) - 450) < .01);
  const mismatch = sleepStages(sample(0, { rem_minutes: 145 }));
  assert.equal(mismatch.incompatible, true);
  assert.equal(mismatch.unclassified, 450);
  assert.equal(mismatch.share.rem, null);
  assert.equal(sleepStages(sample(0, { asleep_minutes: 560 })).onset_to_wake_share, null);
});

test("multi-night personal trends report sustained changes without interpreting one REM estimate", () => {
  const good = [sample(0, { core_minutes: 340, rem_minutes: 30 }), sample(1), sample(2), sample(3), sample(4)];
  const solo = sleepQuality([...prior, ...good], profile, [], day);
  assert.ok(!solo.findings.includes("rem-lower"));
  assert.equal(solo.measures.rem.baseline, 120);
  const lowRem = [0, 1, 2, 3, 4].map((offset) => sample(offset, { core_minutes: 285, rem_minutes: 85 }));
  const repeat = sleepQuality([...prior, ...lowRem], profile, [], day);
  assert.ok(repeat.findings.includes("rem-lower"));
  assert.equal(repeat.recoveryConcern, false);
  assert.notEqual(recommendTraining({ rows: [], profile, nights: [...prior, ...lowRem], day, today: day }).advice, "rest");
});

test("multiple nights of paired vitals or fragmented sleep inform recovery, with coverage and events", () => {
  const weak = [0, 1, 2, 3, 4].map((offset) => sample(offset, { resting_hr: 66, hrv_ms: 36,
    start_at: shiftDay(day, -offset) + "T06:30:00Z", awake_minutes: 66 }));
  const rows = [{ kind: "health_event", id: "qa-event", payload: {
    start: shiftDay(day, -1), end: day, category: "travel", title: "Synthetic",
  } }];
  const trend = sleepQuality([...prior, ...weak], profile, rows, day);
  assert.deepEqual(trend.findings.slice(0, 2), ["vitals", "continuity"]);
  assert.deepEqual(trend.context.events, ["travel"]);
  assert.equal(trend.recoveryConcern, true);
  assert.equal(trend.windows[0].nights, 5);
  assert.equal(sleepQuality([], profile, rows, day).findings[0], "limited");
});


test("same stage proportions in shorter nights indicate duration rather than a composition shift", () => {
  const short = Array.from({ length: 5 }, (_, i) => sample(i, { asleep_minutes: 360, core_minutes: 200,
    deep_minutes: 64, rem_minutes: 96 }));
  const quality = sleepQuality([...prior, ...short], profile, [], day);
  assert.equal(quality.measures.deep.interpretation, "duration");
  assert.equal(quality.measures.core.interpretation, "duration");
  assert.equal(quality.measures.rem.interpretation, "duration");
  assert.equal(quality.findings.some((code) => code.endsWith("-lower")), false);
  const morning = sleepGuidance(quality, false, new Date(day + "T19:00:00Z"));
  const afternoon = sleepGuidance(quality, true, new Date(day + "T23:30:00Z"));
  assert.match(morning[0].zh, /小睡约 20 分钟/);
  assert.doesNotMatch(afternoon[0].zh, /小睡/);
  assert.match(afternoon[0].zh, /尝试入睡/);
});

test("sustained deep and core share shifts are measured independently from recovery", () => {
  const deep = Array.from({ length: 5 }, (_, offset) => sample(offset, { core_minutes: 280, deep_minutes: 50 }));
  const deepQuality = sleepQuality([...prior, ...deep], profile, [], day);
  assert.equal(deepQuality.measures.deep.interpretation, "composition");
  assert.ok(deepQuality.findings.includes("deep-lower"));
  const core = Array.from({ length: 5 }, (_, offset) => sample(offset, { core_minutes: 190, deep_minutes: 105, rem_minutes: 155 }));
  const coreQuality = sleepQuality([...prior, ...core], profile, [], day);
  assert.equal(coreQuality.measures.core.share.direction, "lower");
  assert.ok(coreQuality.findings.includes("core-lower"));
  assert.equal(coreQuality.recoveryConcern, false);
});

test("sleep score normalizes known components and suppresses scores with sparse inputs", () => {
  const noStages = sample(0, { awake_minutes: null, core_minutes: null, deep_minutes: null, rem_minutes: null });
  const sparse = sleepQuality([noStages], profile, [], day).score;
  assert.equal(sparse.value, null);
  assert.equal(sparse.covered_weight, 40);
  assert.equal(sparse.components.find(({ dimension }) => dimension === "stages").points, null);
  const known = sleepQuality([{ ...noStages, awake_minutes: 10 }], profile, [], day).score;
  assert.equal(known.value, 100);
  assert.equal(known.covered_weight, 65);
  assert.equal(known.continuity_source, "awake");
  const past = sleepQuality(prior, profile, [], day).score;
  assert.equal(past.value, null);
  assert.equal(past.covered_weight, 0);
});

test("sleep duration reduces the score and drives the same finding and advice", () => {
  const earlier = Array.from({ length: 13 }, (_, index) => sample(index + 1));
  const stageMinutes = { core_minutes: 225, deep_minutes: 72, rem_minutes: 108 };
  const full = sleepQuality([sample(0, { awake_minutes: 10 }), ...earlier], profile, [], day);
  const short = sleepQuality([sample(0, { awake_minutes: 10, asleep_minutes: 405, ...stageMinutes }), ...earlier], profile, [], day);
  assert.equal(full.score.value, 100);
  assert.equal(full.score.rating, "good");
  assert.equal(short.score.covered_weight, full.score.covered_weight);
  assert.equal(short.score.duration_shortfall_minutes, 45);
  assert.equal(short.score.components.find(({ dimension }) => dimension === "duration").points, 24);
  assert.equal(short.score.value, 84);
  assert.equal(short.score.rating, "fair");
  assert.ok(short.findings.includes("short-night"));
  const advice = sleepGuidance(short, false, new Date(day + "T20:00:00Z"));
  assert.match(advice[0].zh, /少约 45 分/);
});

test("scoring separates split sleep, vitals, and sustained deep-sleep changes", () => {
  const weak = Array.from({ length: 7 }, (_, offset) => sample(offset, { deep_minutes: 45, core_minutes: 285 }));
  const short = sample(0, { asleep_minutes: 390, deep_minutes: 40, core_minutes: 245, rem_minutes: 105 });
  const naps = [{ kind: "sleep_segments", id: day, payload: { day, segments: [{
    kind: "nap", startAt: day + "T21:00:00Z", endAt: day + "T21:50:00Z",
  }] } }];
  const original = sleepQuality([...prior, ...weak.slice(1), short], profile, [], day);
  const withNap = sleepQuality([...prior, ...weak.slice(1), short], profile, naps, day);
  assert.deepEqual(original.score.sustained_lower_stages, ["deep"]);
  assert.equal(original.score.components.find(({ dimension }) => dimension === "stages").points, 13);
  assert.equal(withNap.score.supplement_credit_minutes, 25);
  assert.ok(withNap.score.value > original.score.value);
  assert.equal(withNap.score.components.find(({ dimension }) => dimension === "continuity").points,
    original.score.components.find(({ dimension }) => dimension === "continuity").points);
  const vitals = weak.map((entry) => ({ ...entry, resting_hr: 66, hrv_ms: 32 }));
  const normal = sleepQuality([...prior, ...weak], profile, [], day);
  const changed = sleepQuality([...prior, ...vitals], profile, [], day);
  assert.deepEqual(changed.score, normal.score);
  assert.ok(changed.findings.includes("vitals"));
  const isolated = sleepQuality([...prior, ...weak.slice(1).map((entry) => ({
    ...entry, core_minutes: 250, deep_minutes: 80,
  })), short], profile, [], day).score;
  assert.deepEqual(isolated.sustained_lower_stages, []);
  assert.equal(isolated.components.find(({ dimension }) => dimension === "stages").points, 15);
});
