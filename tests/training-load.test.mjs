import assert from "node:assert/strict";
import test from "node:test";
import { calendarWorkoutSummary } from "../src/lib/calendar-training.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { estimateWorkoutEnergy } from "../src/lib/energy.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { classifiedWorkouts, recommendTraining, trainingCycle } from "../src/lib/training-cycle.ts";
import { trainingPlan } from "../src/lib/training-plan.ts";
import { trainingClassification } from "../src/lib/training-load.ts";

const today = "2026-08-18";
const session = (day, muscle, options = {}) => ({
  kind: "workout", id: day + muscle + (options.kind ?? ""), revision: 1, cursor: 1,
  payload: { day, kind: "strength", muscles: [muscle], exercises: [], note: "", time: 0, minutes: 45, ...options },
});
const base = [
  session("2026-08-15", "chest"),
  session("2026-08-16", "back"),
  session("2026-08-16", "legs", { kind: "basketball", minutes: 75, intensity: "vigorous" }),
];
const core = (overrides = {}, day = "2026-08-17") => session(day, "core", { minutes: 12, ...overrides });
const advice = (rows) => recommendTraining({ rows, profile: DEFAULT_PROFILE, day: today, today, nights: [] });
const completedExtra = (cycle) => cycle.slots.find(({ slot }) => slot === "extra").progress;

// A light core-only session remains a workout and does not occupy a rotation slot.
test("chest, back with basketball, then light core leaves shoulders ready to train", () => {
  const light = core({ intensity: "light" });
  const rows = [...base, light];
  const result = advice(rows);
  assert.equal(result.advice, "conditional");
  assert.deepEqual(result.target, ["shoulders"]);
  assert.equal(result.evidence.consecutive, 0);
  assert.equal(result.evidence.week, 2);
  assert.equal(result.evidence.muscleDates.core.last, "2026-08-17");
  assert.equal(completedExtra(trainingCycle(rows, today)), undefined);
  assert.equal(trainingPlan(rows, DEFAULT_PROFILE, today, result).reduced, false);
  assert.deepEqual(calendarWorkoutSummary(classifiedWorkouts([light], today), "zh"),
    { tags: [{ type: "small", label: "轻练核心" }], full: "轻练核心", minutes: 12, incomplete: false });
  assert.deepEqual(estimateWorkoutEnergy(light.payload, 80), estimateWorkoutEnergy({ ...light.payload, strengthRole: "main" }, 80));
  assert.equal(advice([...rows, core({}, today)]).completed.strength, false);
});

// Prolonged, vigorous, or high-set core work affects recovery without moving the default rotation.
test("substantial accessory work can make a session lighter without adding a main day", () => {
  const details = { exerciseId: "core", name: "Hanging knee raise", muscle: "core", mode: "bodyweight", variant: "" };
  const workingSet = { weight: null, unit: "kg", reps: 12 };
  const exercise = { name: "Crunch", muscle: "core", sets: 8, reps: 12, weight: 0, unit: "kg" };
  for (const form of [{ intensity: "vigorous" }, { minutes: 35 }, { exercises: [exercise] },
    { strengthDetails: [{ ...details, sets: Array(8).fill(workingSet) }] }]) {
    const rows = [...base, core(form)];
    const result = advice(rows);
    assert.equal(result.advice, "light");
    assert.ok(result.reasons.includes("accessory-load"));
    assert.equal(result.cycle.next, "shoulders");
    assert.equal(result.evidence.consecutive, 0);
    assert.equal(trainingPlan(rows, DEFAULT_PROFILE, today, result).reduced, true);
  }
  const warmups = { strengthDetails: [{ ...details, sets: Array(8).fill({ ...workingSet, warmup: true }) }] };
  assert.equal(advice([...base, core(warmups)]).advice, "conditional");
});

// The manual role changes recommendation eligibility without rewriting the recorded muscles.
test("manual primary and accessory roles override the inferred role", () => {
  const mainCore = core({ strengthRole: "main" });
  const result = advice([...base, mainCore]);
  assert.equal(result.evidence.consecutive, 3);
  assert.equal(result.advice, "rest");
  assert.equal(completedExtra(result.cycle).day, "2026-08-17");
  const accessoryShoulder = session(today, "shoulders", { minutes: 10, strengthRole: "accessory" });
  const manual = advice([...base, accessoryShoulder]);
  assert.equal(manual.completed.strength, false);
  assert.equal(manual.cycle.next, "shoulders");
  const combined = session(today, "shoulders", { muscles: ["shoulders", "core"] });
  assert.equal(advice([...base, combined]).completed.strength, true);
  assert.equal(advice([...base, combined]).cycle.next, "legs");
});

test("a streak of three short low-load main days does not mandate a recovery session", () => {
  const rows = ["chest", "back", "legs"].map((muscle, index) =>
    session(["2026-08-15", "2026-08-16", "2026-08-17"][index], muscle, { minutes: 10, intensity: "light", strengthRole: "main" }));
  const result = advice(rows);
  assert.equal(result.evidence.consecutive, 3);
  assert.equal(result.evidence.loadedStreak, false);
  assert.equal(result.advice, "conditional");
  assert.equal(trainingPlan(rows, DEFAULT_PROFILE, today, result).reduced, false);
});

test("an isolated wearable signal after four main days keeps the scheduled session", () => {
  const rows = [...base, core(), session(shiftDay(today, -5), "legs"), session(shiftDay(today, -6), "arms")];
  const night = (offset, heartRate, hrv) => {
    const day = shiftDay(today, -offset);
    return { day, start_at: day + "T06:00:00Z", end_at: day + "T14:00:00Z", observed_at: day + "T15:00:00Z",
      resting_hr: heartRate, hrv_ms: hrv, asleep_minutes: 470 };
  };
  const baseline = [1, 2, 3, 4, 5, 6].map((offset) => night(offset, 61, 48));
  const recommend = (current) => recommendTraining({ rows, profile: DEFAULT_PROFILE, day: today, today, nights: [current, ...baseline] });
  const result = recommend(night(0, 73, 54));
  assert.equal(result.evidence.week, 4);
  assert.deepEqual(result.target, ["shoulders"]);
  assert.equal(result.advice, "conditional");
  assert.ok(result.reasons.includes("resting-heart-rate"));
  assert.equal(trainingPlan(rows, DEFAULT_PROFILE, today, result).reduced, false);
  assert.equal(recommend(night(0, 73, 30)).advice, "rest");
});

// A strength log without a duration still counts when its recorded sets carry the day.
test("untimed sessions with enough working sets advance the rotation", () => {
  const move = (name, muscle, count) => ({ exerciseId: name, name, muscle, mode: "machine", variant: "",
    sets: Array(count).fill({ weight: 40, unit: "kg", reps: 10 }) });
  const untimed = session("2026-12-01", "back", { muscles: ["chest", "back"], minutes: null,
    strengthDetails: [move("Row", "back", 5), move("One-arm row", "back", 4), move("Pull-up", "back", 3), move("Press", "chest", 5)] });
  const result = trainingClassification([untimed.payload]);
  assert.ok(result.mainDays.has("2026-12-01"));
  assert.deepEqual([...result.mainMuscles.get(untimed.payload)], ["back"]);
  const thin = session("2026-12-01", "back", { minutes: null, strengthDetails: [move("Row", "back", 3)] });
  assert.equal(trainingClassification([thin.payload]).mainDays.size, 0);
});
