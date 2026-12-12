import assert from "node:assert/strict";
import test from "node:test";
import { calibrateTdee } from "../src/lib/calibration.ts";
import { deficitGoal, weeklyLossGoal } from "../src/lib/energy.ts";
import { clearLocalDraft, readLocalDraft, writeLocalDraft } from "../src/lib/local-draft.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { sampleCalibrationRows, sampleRows } from "../src/lib/sample.ts";
import { datedWeighIns } from "../src/lib/trends.ts";
import { currentWeightTrend, weightTrendLabel } from "../src/lib/weight-trend.ts";

test("one deficit range defines the weekly loss estimate", () => {
  const profile = { ...DEFAULT_PROFILE, deficitLower: 600, deficitUpper: 750, paceMin: 0.4, paceMax: 0.6 };
  const goal = weeklyLossGoal(deficitGoal(profile));
  assert.equal(goal.min.toFixed(2), "0.55");
  assert.equal(goal.max.toFixed(2), "0.68");
});

test("fictional calibration has enough evidence but stays out of personal calculations", () => {
  const date = "2026-11-29";
  const rows = sampleCalibrationRows(date);
  assert.ok(rows.every(({ sample }) => sample));
  for (const days of [14, 30]) {
    const example = calibrateTdee(rows, DEFAULT_PROFILE, date, days, true);
    assert.equal(example.completeFoodDays, days);
    assert.ok(example.suggestion);
    assert.equal(calibrateTdee(rows, DEFAULT_PROFILE, date, days).suggestion, null);
  }
});

test("the demo trend agrees with both fictional calibration windows", () => {
  const day = "2026-12-12";
  const visible = sampleRows(day);
  const rows = sampleCalibrationRows(day, visible);
  assert.deepEqual(datedWeighIns(rows), datedWeighIns(visible));
  const progress = currentWeightTrend(datedWeighIns(visible), day);
  assert.equal(weightTrendLabel(progress.kgPerWeek, "en"), "Down 0.13 kg/week");
  for (const days of [14, 30]) {
    const calibration = calibrateTdee(rows, DEFAULT_PROFILE, day, days, true);
    assert.equal(weightTrendLabel(calibration.weightChangeKgPerWeek, "en"), weightTrendLabel(progress.kgPerWeek, "en"));
  }
});

test("workout drafts preserve raw set inputs and separate account keys", (t) => {
  const saved = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
      removeItem: (key) => saved.delete(key),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  const key = "account-one:new";
  const draft = { sets: [{ unit: "lb", weight: "100", reps: "10" }] };
  assert.equal(writeLocalDraft(key, draft), true);
  assert.deepEqual(JSON.parse(saved.get(key)), draft);
  assert.deepEqual(readLocalDraft(key), draft);
  assert.equal(readLocalDraft("account-two:new"), null);
  clearLocalDraft(key);
  assert.equal(readLocalDraft(key), null);
});
