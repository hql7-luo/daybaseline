import assert from "node:assert/strict";
import test from "node:test";
import { recordsOf } from "../src/lib/model.ts";
import { applyChanges, initialSnapshot, updateExamples, visibleRows } from "../src/lib/persistence.ts";
import { trendReview } from "../src/lib/trends.ts";

test("the English demo has a review and realistic favorite portions", () => {
  const day = "2026-11-29";
  const example = visibleRows(initialSnapshot("guest", day));
  const profile = recordsOf(example, "profile")[0].payload;
  const review = trendReview(recordsOf(example, "weight").map(({ payload }) => payload), day, profile);
  assert.ok(review?.day && review.rate !== null && review.next > day);
  const favorites = recordsOf(example, "food_preset");
  assert.equal(favorites.length, 4);
  assert.ok(favorites.every(({ sample, payload }) => sample && payload.grams > 0 && payload.spec.base.kcal > 0));
  assert.deepEqual(visibleRows(initialSnapshot("signed-in-account", day)), []);
});

// A dated demo stays useful while local edits and cleared demos are retained.
test("the fictional demo covers 90 days and only refreshes untouched examples", () => {
  const day = "2026-12-04";
  const nextDay = "2026-12-05";
  const saved = initialSnapshot("guest", day);
  const records = visibleRows(saved);
  assert.ok(records.every((row) => row.sample));
  const dates = (kind) => new Set(recordsOf(records, kind).map(({ payload }) => payload.day));
  assert.ok(dates("food").size >= 75 && dates("food").size < 90);
  assert.ok(dates("weight").size >= 55 && dates("workout").size >= 35);
  assert.ok(recordsOf(records, "food_day").every(({ payload }) => payload.target?.kcal > 0));
  assert.deepEqual(new Set(recordsOf(records, "flexible_meal").map(({ payload }) => payload.source)), new Set(["manual", "automatic"]));
  assert.equal(updateExamples(saved, "guest", day), saved);
  assert.equal(updateExamples(saved, "guest", nextDay).sampleDay, nextDay);
  assert.equal(updateExamples({ ...saved, sampleVersion: 4 }, "guest", day).sampleVersion, 5);
  const weight = recordsOf(records, "weight")[0];
  const edited = applyChanges(saved, [{ kind: "weight", id: weight.id, payload: null }], false);
  assert.equal(updateExamples(edited, "guest", nextDay), edited);
  const editedOldDemo = { ...edited, sampleVersion: 4 };
  assert.equal(updateExamples(editedOldDemo, "guest", nextDay), editedOldDemo);
  const cleared = { ...saved, rows: {} };
  assert.equal(updateExamples(cleared, "guest", nextDay), cleared);
});
