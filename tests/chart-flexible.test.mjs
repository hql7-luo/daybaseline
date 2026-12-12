import assert from "node:assert/strict";
import test from "node:test";
import { defaultNutritionViewport, moveNutritionViewport, zoomNutritionViewport } from "../src/lib/analytics.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { flexibleMealChange, flexibleMealOverview, flexibleMealPlan } from "../src/lib/flexible-meals.ts";
import { weeklyWorkouts } from "../src/lib/trends.ts";
import { workoutAnalytics } from "../src/lib/workout-analytics.ts";

test("nutrition trims empty edges and keeps the actual dates between observations", () => {
  const today = "2026-12-04";
  const dates = Array.from({ length: 30 }, (_, index) => ({
    day: shiftDay(today, index - 29),
    nutritionIntake: index === 20 || index === 27 ? { kcal: 1800 } : null,
  }));
  const initial = defaultNutritionViewport(dates);
  assert.deepEqual(initial, { end: "2026-12-02", days: 8 });
  assert.equal(dates.filter(({ day }) => day >= shiftDay(initial.end, 1 - initial.days) && day <= initial.end)
    .filter(({ nutritionIntake }) => nutritionIntake === null).length, 6);
  const first = dates[0].day;
  assert.deepEqual(moveNutritionViewport(initial, 50, first, today), { end: today, days: 8 });
  assert.equal(moveNutritionViewport(initial, -90, first, today).end, shiftDay(first, 7));
  assert.deepEqual(zoomNutritionViewport(initial, 3, "2026-11-29", first, today), { end: "2026-11-30", days: 3 });
  assert.equal(defaultNutritionViewport(dates.slice(-7)).end, today);
});

test("training duration groups known muscles while weekly strength counts only unique main days", () => {
  const day = "2026-12-03";
  const workout = (id, muscles, minutes, strengthRole) => ({
    id, kind: "workout", payload: { day, kind: "strength", muscles, minutes, strengthRole, exercises: [] },
  });
  const auxiliary = workout("core", ["core"], 10);
  const entries = [auxiliary, workout("back-chest", ["back", "chest"], 50, "main"), workout("shoulder", ["shoulders"], 60, "main")];
  assert.equal(weeklyWorkouts([auxiliary.payload], day).strength, 0);
  assert.equal(weeklyWorkouts(entries.map(({ payload }) => payload), day).strength, 1);
  const result = workoutAnalytics(entries, day, "week").days.find((item) => item.day === day);
  assert.deepEqual(result.minutes, [110, 10, 0, 0, 0]);
  assert.deepEqual(result.strength.map(({ muscles, type }) => [muscles, type]), [
    [["chest", "back"], "main"], [["core"], "small"], [["shoulders"], "main"],
  ]);
});

test("optional next date follows the saved weekly frequency", () => {
  const day = "2026-12-02";
  const food = { kind: "food", id: "logged-food", payload: { day, meal: "snack", name: "Example", amount: 1, unit: "serving" } };
  const [tag] = flexibleMealChange([food], day, "snack", true, undefined, undefined, "automatic");
  const withEvidence = { ...tag, payload: { ...tag.payload, evidence: { signals: [] } } };
  const [changed] = flexibleMealChange([food, withEvidence], day, "snack", true, "A note");
  assert.equal(changed.payload.source, "automatic");
  assert.deepEqual(changed.payload.evidence.signals, []);
  const after = flexibleMealOverview([food, changed], "2026-12-12");
  assert.equal(after.daysSince, 10);
  assert.deepEqual(flexibleMealPlan(after, "2026-12-12", 1), {
    referenceDate: "2026-12-09", intervalDays: 7, referenceReached: true, code: "reference_only", basis: "interval_only",
  });
  assert.equal(flexibleMealPlan(after, "2026-12-12", 1, {
    planning: { short: -600, long: -2500, recovery: false, weight: "slow" },
  }).referenceDate, "2026-12-09");
  assert.equal(flexibleMealPlan(after, "2026-12-12", 2).referenceDate, "2026-12-06");
  assert.equal(flexibleMealPlan(after, "2026-12-12", 7).referenceDate, "2026-12-03");
  for (const disabled of [undefined, null, 0, -1, 7.5]) {
    const plan = flexibleMealPlan(after, day, disabled);
    assert.equal(plan.referenceDate, null);
    assert.equal(plan.intervalDays, null);
  }
  assert.equal(flexibleMealPlan(flexibleMealOverview([], day), day, 1).referenceDate, null);
});
