import assert from "node:assert/strict";
import test from "node:test";
import { calendarWorkoutSummary } from "../src/lib/calendar-training.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { estimateWorkoutEnergy } from "../src/lib/energy.ts";
import { muscleVolume } from "../src/lib/muscle-volume.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { classifiedWorkouts, recommendTraining, trainingCycle } from "../src/lib/training-cycle.ts";
import { trainingSessions } from "../src/lib/training-load.ts";
import { trainingPlan } from "../src/lib/training-plan.ts";
import { weeklyWorkouts } from "../src/lib/trends.ts";
import { workoutAnalytics } from "../src/lib/workout-analytics.ts";

// Fictional Saturday and Sunday in a single Monday-based week.
const saturday = "2025-02-08", sunday = shiftDay(saturday, 1), monday = shiftDay(sunday, 1);
const lift = (id, day, muscles, minutes, fields = {}) => ({
  kind: "workout", id, revision: 1, cursor: 1,
  payload: { kind: "strength", day, muscles, time: 1, minutes, exercises: [], note: "", ...fields },
});
const move = (name, muscle, count, rir = 3, warmup = false) => ({
  exerciseId: name, name, muscle, mode: "machine", variant: "",
  sets: Array.from({ length: count }, () => ({ reps: 8, weight: 20, unit: "kg", rir, warmup })),
});
const exercise = (name, muscle, sets) => ({ name, muscle, sets, weight: 20, unit: "kg", reps: 8 });
const weekend = () => [
  lift("a", saturday, ["chest"], 45),
  lift("b", saturday, ["shoulders"], 15, { time: 2 }),
  lift("c", sunday, ["legs"], 42),
  lift("d", sunday, ["back"], 8, { time: 2, exercises: [exercise("Pull-up", "arms", 2)] }),
];
const payloads = rows => rows.map(row => row.payload);
const done = cycle => cycle.slots.filter(({ progress }) => progress?.status === "done").map(({ slot }) => slot);
const advice = (rows, day = sunday) => recommendTraining({ rows, profile: DEFAULT_PROFILE, day, today: day, nights: [] });

test("the week shows every trained muscle but only the main work advances the rotation", () => {
  const rows = weekend();
  const original = structuredClone(rows);
  const cycle = trainingCycle(rows, sunday);
  assert.deepEqual(done(cycle), ["chest", "legs"]);
  assert.deepEqual(cycle.slots.map(({ progress }) => progress?.day), [saturday, undefined, undefined, sunday, undefined]);
  assert.equal(cycle.next, "back");
  const suggestion = advice(rows);
  assert.deepEqual(suggestion.completed.muscles, ["legs"]);
  assert.deepEqual(suggestion.accessoryMuscles, ["back"]);
  assert.deepEqual(suggestion.target, ["back"]);
  assert.equal(suggestion.evidence.week, 2);
  assert.deepEqual(trainingPlan(rows, DEFAULT_PROFILE, sunday, suggestion).muscles, ["back"]);

  const week = weeklyWorkouts(payloads(rows), sunday);
  assert.equal(week.strength, 2);
  for (const { payload } of rows) assert.ok(week.muscles[payload.muscles[0]].has(payload.day));
  const entries = classifiedWorkouts(rows, sunday);
  assert.deepEqual(entries.map(({ type }) => type), ["main", "small", "main", "small"]);
  const summary = date => calendarWorkoutSummary(entries.filter(({ row }) => row.payload.day === date), "zh");
  for (const [date, labels, minutes] of [[saturday, ["胸", "肩"], 60], [sunday, ["背", "腿"], 50]]) {
    assert.equal(summary(date).minutes, minutes);
    assert.equal(summary(date).full, labels.join("＋"));
  }
  const chart = workoutAnalytics(rows, sunday, "week");
  assert.deepEqual(chart.days.slice(-2).map(d => d.minutes.slice(0, 2)), [[45, 15], [42, 8]]);
  assert.equal(advice(rows, monday).evidence.muscleDates.back.last, sunday);
  assert.deepEqual(rows, original);
});

test("a mixed 54-minute legacy log credits the five recorded chest sets only", () => {
  const mixed = lift("mixed", sunday, ["chest", "shoulders"], 54, {
    exercises: [exercise("Press", "chest", 5)],
  });
  assert.deepEqual(done(trainingCycle([mixed], sunday)), ["chest"]);
  const suggestion = advice([mixed]);
  assert.deepEqual(suggestion.completed.muscles, ["chest"]);
  assert.deepEqual(suggestion.accessoryMuscles, ["shoulders"]);
  assert.equal(suggestion.evidence.week, 1);
  assert.equal(weeklyWorkouts([mixed.payload], sunday).muscles.shoulders.size, 1);
});

test("goal-day duration and per-muscle evidence are independent", () => {
  const cases = [
    [lift("mixed", sunday, ["legs", "back"], 50)],
    [lift("first", sunday, ["chest"], 20), lift("second", sunday, ["shoulders"], 20)],
  ];
  for (const rows of cases) {
    assert.equal(weeklyWorkouts(payloads(rows), sunday).strength, 1);
    assert.deepEqual(done(trainingCycle(rows, sunday)), []);
    const result = advice(rows);
    assert.equal(result.evidence.week, 1);
    assert.equal(result.completed.strength, true);
    assert.deepEqual(result.completed.muscles, []);
  }
  const brief = lift("brief", sunday, ["back"], 10);
  const unknown = lift("unknown", sunday, ["shoulders"], null);
  const cardio = lift("sport", sunday, [], 60, { kind: "basketball" });
  assert.deepEqual(done(trainingCycle([brief, unknown, cardio], sunday)), []);
  assert.equal(weeklyWorkouts(payloads([brief, cardio]), sunday).strength, 0);
});

test("same-muscle blocks aggregate on one date only, without promoting a separate short lift", () => {
  const rows = [lift("a", sunday, ["chest"], 23), lift("b", sunday, ["chest"], 17, { time: 2 }),
    lift("c", sunday, ["shoulders"], 10, { time: 3 })];
  assert.deepEqual(done(trainingCycle(rows, sunday)), ["chest"]);
  assert.equal(weeklyWorkouts(payloads(rows), sunday).strength, 1);
  assert.deepEqual(done(trainingCycle([rows[0], lift("b", saturday, ["chest"], 17)], sunday)), []);
});

test("two substantial muscle groups can finish together and count as one main day", () => {
  const blocks = [lift("first", sunday, ["chest"], 40), lift("second", sunday, ["back"], 40, { time: 2 })];
  const joint = [lift("joint", sunday, ["chest", "back"], 55, { strengthDetails: [
    move("Press", "chest", 4), move("Fly", "chest", 4),
    move("Row", "back", 4), move("Pulldown", "back", 4),
  ] })];
  for (const rows of [blocks, joint]) {
    assert.deepEqual(done(trainingCycle(rows, sunday)), ["chest", "back"]);
    assert.equal(weeklyWorkouts(payloads(rows), sunday).strength, 1);
    assert.equal(advice(rows).cycle.next, "shoulders");
  }
});

test("short, dense work can count on a qualifying day, while warmups cannot", () => {
  const primary = lift("legs", sunday, ["legs"], 40);
  const brief = warmup => lift("short", sunday, ["back"], 20, {
    strengthDetails: [move("Row", "back", 3, 1, warmup), move("Pulldown", "back", 2, 1, warmup)],
  });
  assert.deepEqual(done(trainingCycle([primary, brief(false)], sunday)), ["back", "legs"]);
  assert.deepEqual(done(trainingCycle([primary, brief(true)], sunday)), ["legs"]);
  assert.deepEqual(done(trainingCycle([brief(false)], sunday)), []);
});

test("manual intent wins, and vigorous accessory work remains in recovery and energy", () => {
  const main = lift("main", sunday, ["chest"], 10, {
    strengthRole: "main", exercises: [exercise("Row", "back", 8)],
  });
  assert.deepEqual(advice([main]).completed.muscles, ["chest"]);
  assert.deepEqual(advice([main]).accessoryMuscles, ["back"]);
  const accessory = lift("accessory", sunday, ["back"], 50, { strengthRole: "accessory", intensity: "vigorous" });
  assert.deepEqual(done(trainingCycle([main, accessory], sunday)), ["chest"]);
  assert.deepEqual(done(trainingCycle([accessory], sunday)), []);
  const sessions = trainingSessions(payloads([main, accessory]));
  assert.equal(sessions.mainDays.size, 1);
  assert.ok(sessions.recovery.includes(accessory.payload));
  const energy = estimateWorkoutEnergy(accessory.payload, 72);
  assert.ok(energy.extraKcal > 0);
  assert.deepEqual(energy, estimateWorkoutEnergy({ ...accessory.payload, strengthRole: "main" }, 72));
});

test("late additions, edits, deletions and retries re-evaluate the current round", () => {
  const base = weekend();
  const revised = { ...base[3], revision: 2, cursor: 2, payload: { ...base[3].payload, minutes: 41 } };
  const removed = { ...revised, revision: 3, cursor: 3, payload: null };
  const replay = [revised, ...base, revised];
  assert.deepEqual(done(trainingCycle(replay, sunday)), ["chest", "back", "legs"]);
  assert.equal(advice(replay).cycle.next, "shoulders");
  assert.equal(advice([removed, ...replay]).cycle.next, "back");
  assert.deepEqual(done(trainingCycle([removed, ...replay], saturday)), ["chest"]);
  const withShoulders = [...base, lift("shoulders", monday, ["shoulders"], 45)];
  assert.equal(trainingCycle(withShoulders, monday).next, "back");
  const complete = [...withShoulders, lift("back", monday, ["back"], 45, { time: 3 })];
  assert.equal(trainingCycle(complete, monday).next, "extra");
});

test("mixed exercises stay visible and only independently qualifying groups fill slots", () => {
  const rows = [
    lift("mixed1", saturday, ["chest", "shoulders"], 54, { exercises: [exercise("Press", "chest", 5)] }),
    lift("mixed2", sunday, ["back", "legs"], 58, { exercises: [
      exercise("Squat", "legs", 5), exercise("Leg press", "legs", 6), exercise("Pull-up", "back", 4),
    ] }),
  ];
  const result = advice(rows);
  assert.deepEqual(done(result.cycle), ["chest", "legs"]);
  assert.deepEqual(result.completed.muscles, ["legs"]);
  assert.deepEqual(result.accessoryMuscles, ["back"]);
  assert.deepEqual(result.target, ["back"]);
  const volume = muscleVolume(rows, sunday, 7);
  const totals = muscle => {
    const { work, main, accessory } = volume.find(item => item.muscle === muscle);
    return [work, main, accessory];
  };
  assert.deepEqual(totals("legs"), [11, 11, 0]);
  assert.deepEqual(totals("back"), [4, 0, 4]);
});

test("a first out-of-order chest day cannot wipe an earlier leg day", () => {
  const rows = [lift("legs", saturday, ["legs"], 45), lift("chest", sunday, ["chest"], 45)];
  const cycle = trainingCycle(rows, sunday);
  assert.deepEqual(done(cycle), ["chest", "legs"]);
  assert.equal(cycle.next, "back");
});

test("automatic arm work does not fill the extra slot while core rotation slots are still open", () => {
  const rows = [lift("chest", saturday, ["chest"], 45), lift("arms", sunday, ["arms"], 45)];
  const cycle = trainingCycle(rows, sunday);
  assert.deepEqual(done(cycle), ["chest"]);
  assert.equal(cycle.next, "back");
});

test("a completed round and an ambiguous opener do not carry old shoulder work into a new round", () => {
  const date = offset => shiftDay("2024-04-01", offset);
  const settings = { extraMuscles: ["back", "core"] };
  const previous = ["chest", "back", "shoulders", "legs"].map((group, i) =>
    lift("old-" + group, date(i), [group], 47));
  previous.push(lift("full-extra", date(5), ["back", "core"], 56, {
    strengthDetails: [move("Row", "back", 6), move("Crunch", "core", 6)],
  }));
  assert.equal(trainingCycle(previous, date(5), settings).roundComplete, true);
  const partial = [...previous, lift("unallocated", date(7), ["chest", "legs"], 53),
    lift("old-row", date(8), ["back"], 42), lift("old-press", date(10), ["shoulders"], 48)];
  assert.deepEqual(done(trainingCycle(partial, date(10), settings)), ["back", "shoulders"]);
  const current = [...partial,
    lift("new-press", date(12), ["chest", "shoulders"], 51, { strengthDetails: [move("Press", "chest", 6)] }),
    lift("new-squat", date(13), ["back", "legs"], 57, { strengthDetails: [
      move("Squat", "legs", 6), move("Leg curl", "legs", 4), move("Row", "back", 3),
    ] }),
  ];
  const cycle = trainingCycle(current, date(13), settings);
  assert.deepEqual(done(cycle), ["chest", "legs"]);
  assert.equal(cycle.next, "back");
});

test("a legacy pull-up stays available to a back plan without modifying the stored move", () => {
  const pull = { ...move("Pull-up", "arms", 2), mode: "bodyweight" };
  pull.sets = pull.sets.map(set => ({ ...set, weight: null, unit: null }));
  const rows = [lift("press", saturday, ["chest"], 46), lift("pull", sunday, ["arms"], 9, { strengthDetails: [pull] })];
  const original = structuredClone(rows);
  const plan = trainingPlan(rows, DEFAULT_PROFILE, monday, advice(rows, monday));
  assert.deepEqual(plan.muscles, ["back"]);
  assert.ok(plan.moves.some(({ move }) => move.name === "Pull-up" && move.muscle === "back"));
  assert.deepEqual(rows, original);
});

test("an isolated brief set count is weighed against prior main sessions, never future ones", () => {
  const history = count => [8, 15, 22].map(offset => lift("old-" + offset, shiftDay(sunday, -offset), ["back"], 45, {
    strengthDetails: [move("Row", "back", count)],
  }));
  const now = [lift("legs", sunday, ["legs"], 40),
    lift("brief", sunday, ["back"], 18, { strengthDetails: [move("Row", "back", 5)] })];
  const completedToday = prior => advice([...now, ...prior]).completed.muscles;
  assert.deepEqual(completedToday(history(6)), ["back", "legs"]);
  assert.deepEqual(completedToday(history(12)), ["legs"]);
  const future = history(12).map(({ payload }, index) =>
    lift("future-" + index, shiftDay(monday, index), ["back"], 45, { strengthDetails: payload.strengthDetails }));
  assert.deepEqual(completedToday([...history(6), ...future]), ["back", "legs"]);
});
