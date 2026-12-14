import test from "node:test";
import assert from "node:assert/strict";
import { reviewBalance, reviewPeriod } from "../src/lib/balance-review.ts";
import { calendarStats } from "../src/lib/calendar.ts";
import { calibrateTdee } from "../src/lib/calibration.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { nutrition, withNutritionTotals } from "../src/lib/nutrition.ts";

const today = "2025-03-11", day = shiftDay(today, -1);
const profile = { ...DEFAULT_PROFILE, age: 28, height: 174, weight: 73, deficitLower: 600, deficitUpper: 750 };
const stats = (rows, options = profile, steps) => calendarStats(rows, options, day, day, today, undefined, steps).days[0];
const burn = stats([]).expenditure;
const row = (kind, id, payload) => ({ kind, id, payload, cursor: 1, revision: 1 });
const food = (date, meal, kcal) => row("food", date + meal, {
  ...withNutritionTotals({ name: "Test meal", spec: null, amount: 1, unit: "serving", grams: null, note: "", lookup: "" },
    nutrition(kcal, 40, 65, 20)),
  day: date, meal, time: 1,
});
const meals = (deficit, date = day) => [food(date, "lunch", 650), food(date, "dinner", burn - deficit - 650)];
const mark = complete => row("food_day", day, { day, complete });
const review = (...args) => reviewBalance(stats(...args), today);

test("a finished 651 kcal deficit is screened without writing a food mark or granting calibration credit", () => {
  const rows = meals(651);
  const data = stats(rows);
  const original = structuredClone({ rows, data, profile });
  const calibration = calibrateTdee(rows, profile, today, 14);
  assert.equal(data.estimatedBalance, 651);
  assert.deepEqual(reviewBalance(data, today), { status: "smart", reason: null, comparable: true });
  assert.deepEqual({ rows, data, profile }, original);
  assert.deepEqual(calibrateTdee(rows, profile, today, 14), calibration);
  assert.equal(calibration.completeFoodDays, 0);
  assert.equal(calibration.reason, "food-coverage");
  assert.equal(review([...rows, mark(true)]).status, "manual");
  assert.equal(review([...rows, mark(false)]).reason, "incomplete");
  const optedOut = stats(rows, { ...profile, smartFoodCompletion: false });
  assert.equal(reviewBalance(optedOut, today).status, "smart");
  assert.equal(optedOut.foodComplete, false);
  assert.equal(optedOut.shortfall, null);
  assert.equal(reviewBalance(data, day).status, "ongoing");
  assert.equal(reviewBalance(data, shiftDay(day, -1)).comparable, false);
});

test("screening uses full estimated burn and keeps unusually large deficits provisional even if marked", () => {
  assert.equal(review(meals(1000)).status, "smart");
  const highGoal = { ...profile, deficitUpper: 1200 };
  for (const rows of [meals(1001), [...meals(1001), mark(true)]]) {
    assert.equal(stats(rows, highGoal).shortfall, 1001);
    assert.deepEqual(review(rows, highGoal), { status: "provisional", reason: "large-deficit", comparable: false });
  }
  const steps = new Map([[day, { day, steps: 15000, is_final: true, override_steps: null }]]);
  const active = stats(meals(900), profile, steps);
  assert.equal(active.foodAssessmentDeficit, 900);
  assert.ok(active.estimatedBalance > 1000);
  assert.equal(reviewBalance(active, today).reason, "large-deficit");
});

test("a sudden widening uses only the previous week and enough usable days", () => {
  const rows = [1, 2, 3].flatMap(n => meals(510, shiftDay(day, -n)));
  const previous = calendarStats(rows, profile, shiftDay(day, -3), shiftDay(day, -1), today).days;
  const spike = stats(meals(930));
  assert.deepEqual(reviewBalance(spike, today, previous),
    { status: "provisional", reason: "deficit-jump", comparable: false });
  assert.equal(reviewBalance(stats(meals(651)), today, previous).status, "smart");
  const current = { ...previous[0], day };
  const later = { ...previous[0], day: today };
  const stale = { ...previous[0], day: shiftDay(day, -8) };
  assert.equal(reviewBalance(spike, today, [...previous.slice(1), stale, current, later]).status, "smart");
  assert.equal(reviewBalance(stats(meals(-200)), today, previous).status, "smart");
});

test("missing, partial and backfilled logs re-evaluate the same date using the journal's meal history", () => {
  assert.equal(reviewBalance(undefined, today).reason, "no-food");
  assert.equal(review([mark(true)]).status, "insufficient");
  const prior = Array.from({ length: 6 }, (_, i) => meals(651, shiftDay(day, -i - 1))).flat();
  const [lunch, dinner] = meals(651);
  const partial = [...prior, lunch];
  assert.equal(review(partial).reason, "missing-meal");
  assert.equal(review([...partial, dinner]).status, "smart");
  assert.equal(review([...partial, { ...dinner, payload: { ...dinner.payload, day: today } }]).reason, "missing-meal");
  assert.equal(review([...partial, { ...dinner, payload: { ...dinner.payload, spec: null } }]).reason, "missing-nutrition");
  assert.equal(review([...prior, food(day, "lunch", 260), food(day, "dinner", 300)]).reason, "low-intake");
});

test("an ordinary-looking balance cannot attest to sparse single-meal or snack-only coverage", () => {
  for (const meal of ["lunch", "snack"]) {
    const single = food(day, meal, burn - 651);
    assert.equal(stats([single]).estimatedBalance, 651);
    assert.equal(review([single]).reason, "sparse-meals");
    assert.equal(review([single, mark(true)]).status, "manual");
    assert.equal(review([single, mark(false)]).reason, "incomplete");
    assert.equal(review([single, food(day, "breakfast", 12)]).reason, "sparse-meals");
    assert.equal(review([single, food(day, "dinner", 300)]).status, "smart");
  }
});

test("unknown training, missing expenditure, partial steps and uncertain intake cannot support a firm verdict", () => {
  const rows = meals(651);
  const workout = row("workout", "bike", { day, kind: "cycling", minutes: null });
  assert.equal(review([...rows, workout]).reason, "missing-workout");
  assert.equal(review(rows, { ...profile, age: null }).status, "insufficient");
  const steps = new Map([[day, { day, steps: 1200, is_final: false, override_steps: null }]]);
  assert.equal(review(rows, profile, steps).reason, "missing-burn");
  const approximate = rows.map(r => ({ ...r, payload: { ...r.payload, estimatedPortion: true } }));
  assert.equal(review(approximate).reason, "uncertain");
  const bounded = stats(rows);
  assert.equal(reviewBalance({ ...bounded, kcalHighOffset: 125 }, today).reason, "uncertain");
  assert.equal(reviewBalance({ ...bounded, kcalHighOffset: 5 }, today).status, "smart");
});

test("an anomalous day keeps a target-looking weekly or monthly average provisional", () => {
  for (const window of [7, 30]) {
    const period = { start: shiftDay(day, 1 - window), end: day, window, goalStatus: "met", estimatedAverage: 652 };
    const ordinary = new Map(Array.from({ length: window }, (_, i) => [shiftDay(day, -i), review(meals(651))]));
    assert.equal(reviewPeriod(period, ordinary).goalStatus, "met");
    ordinary.set(day, review([...meals(1010), mark(true)]));
    const checked = reviewPeriod(period, ordinary);
    assert.equal(checked.goalStatus, "provisional");
    assert.equal(checked.checkedDays, window - 1);
    assert.equal(checked.estimatedAverage, 652);
    assert.equal(period.goalStatus, "met");
    assert.equal(reviewPeriod({ ...period, goalStatus: "insufficient" }, new Map()).goalStatus, "insufficient");
  }
});
