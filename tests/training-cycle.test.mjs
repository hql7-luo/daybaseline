import assert from "node:assert/strict";
import test from "node:test";
import { shiftDay } from "../src/lib/dates.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { parseLocal } from "../src/lib/parse-food.ts";
import { emptySnapshot, mergeRemote, visibleRows } from "../src/lib/persistence.ts";
import { normalizeTrainingCycleSettings, recommendTraining, trainingCycle } from "../src/lib/training-cycle.ts";

const today = "2026-11-28";
const date = (back) => shiftDay(today, -back);
const row = (kind, payload, id, revision = 0) => ({ kind, id, payload, revision, cursor: revision });
const workout = (id, back, muscles = [], options = {}) => row("workout", {
  day: date(back), kind: "strength", muscles, exercises: [], time: 0, minutes: 45, note: "", ...options,
}, id);
const advice = (overrides = {}, checkIn = {}) => recommendTraining({ rows: [], nights: [], day: today, today,
  profile: { ...DEFAULT_PROFILE, trainingCycle: { checkIns: { [today]: checkIn } } }, ...overrides });
const progress = (cycle, slot) => cycle.slots.find((item) => item.slot === slot).progress;
const fourSlots = () => [workout("chest", 9, ["chest"]), workout("back", 7, ["back"]),
  workout("shoulders", 4, ["shoulders"]), workout("legs", 2, ["legs"])];

// A rest, basketball or cardio date can occur anywhere between strength entries.
test("rotation reads actual LA dates and ignores rest, cardio, and future workouts", () => {
  const rows = [workout("legs", 7, ["legs"]), workout("chest", 15, [], { time: 200, exercises: [{ name: "Press", muscle: "chest" }] }),
    workout("future", -1, ["core"]), workout("ball", 5, ["shoulders"], { kind: "basketball" }),
    workout("run", 3, ["shoulders"], { kind: "running" }), workout("back", 12, ["back"], { time: 100 })];
  assert.deepEqual(trainingCycle([], today).order, ["chest", "back", "shoulders", "legs", "extra"]);
  assert.equal(trainingCycle(rows, today).next, "shoulders");
  assert.deepEqual(progress(trainingCycle(rows, today), "legs"), { status: "done", day: date(7) });
  assert.equal(trainingCycle(rows, date(13)).next, "back");
  const shoulders = workout("shoulders", 0, [], { strengthDetails: [{ muscle: "shoulders" }] });
  assert.equal(trainingCycle([...rows, shoulders], today).next, "extra");
});

test("daily duplicates do not start another round, while distinct sessions follow their actual time", () => {
  const rows = [workout("extra", 0, ["arms"], { time: 40, note: "Rotation extra" }), workout("chest", 0, ["chest"], { time: 10 }),
    workout("legs", 0, ["legs"], { time: 35 }), workout("back", 0, ["back"], { time: 20 }),
    workout("shoulders", 0, ["shoulders"], { time: 30 }), workout("repeat", 0, ["chest"], { time: 45 })];
  const cycle = trainingCycle(rows, today);
  assert.equal(cycle.roundComplete, true);
  assert.equal(cycle.next, "chest");
  assert.deepEqual(progress(cycle, "extra"), { status: "done", day: today });

  const reordered = rows.map((entry) => entry.id === "extra" ? { ...entry, payload: { ...entry.payload, time: 1 } } : entry);
  assert.equal(trainingCycle(reordered, today).roundComplete, true);
  const newDay = shiftDay(today, 1);
  const next = trainingCycle([...rows, workout("next chest", -1, ["chest"])], newDay);
  assert.equal(next.roundComplete, false);
  assert.equal(next.next, "back");
});

test("a new main workout can start the next round while the default extra remains optional", () => {
  const rows = fourSlots();
  assert.equal(trainingCycle(rows, today).next, "extra");
  const chest = workout("new chest", 0, ["chest", "arms"]);
  const next = trainingCycle([...rows, chest], today);
  assert.equal(next.next, "back");
  assert.deepEqual(progress(next, "chest"), { status: "done", day: today });
  assert.equal(progress(next, "extra"), undefined);

  const settings = { extraMuscles: ["back"], extraLabel: "Upper back focus" };
  const extra = workout("back extra", 0, ["back"], { time: 1 });
  const duplicate = workout("back duplicate", 0, ["back"], { time: 2 });
  const finished = trainingCycle([...rows, extra, duplicate], today, settings);
  assert.equal(finished.extraLabel, settings.extraLabel);
  assert.equal(finished.roundComplete, true);
  assert.equal(finished.next, "chest");
});

test("manual reordering preserves progress and skips and resets replay at their own dates and times", () => {
  const rows = [workout("chest", 3, ["chest"]), workout("legs old", 0, ["legs"], { time: 10 }),
    workout("legs after reset", 0, ["legs"], { time: 30 })];
  const settings = { order: ["legs", "chest", "back", "shoulders", "extra"], actions: [
    { kind: "skip", slot: "legs", day: date(2), time: 1 }, { kind: "reset", day: today, time: 20 },
  ] };
  const history = trainingCycle(rows, date(1), settings);
  assert.equal(history.next, "back");
  assert.deepEqual(progress(history, "legs"), { status: "skipped", day: date(2) });
  assert.deepEqual(progress(history, "chest"), { status: "done", day: date(3) });
  const next = trainingCycle(rows, today, settings);
  assert.equal(next.next, "chest");
  assert.equal(progress(next, "chest"), undefined);
  assert.deepEqual(progress(next, "legs"), { status: "done", day: today });
  const skippedExtra = trainingCycle(fourSlots(), today, { actions: [{ kind: "skip", slot: "extra", day: today, time: 10 }] });
  assert.equal(skippedExtra.roundComplete, true);
  assert.equal(skippedExtra.next, "chest");
});

test("a newer amendment or deletion of a workout overrides its earlier revision", () => {
  const record = workout("amended", 0, ["chest"]);
  const edit = { ...record, revision: 1, payload: { ...record.payload, muscles: ["back"] } };
  const edited = trainingCycle([edit, record], today);
  assert.equal(edited.next, "chest");
  assert.ok(progress(edited, "back"));
  const deleted = trainingCycle([edit, record, { ...edit, revision: 2, payload: null }], today);
  assert.equal(progress(deleted, "back"), undefined);
});

test("missing time or readiness produces conditional advice, while high fatigue or zero time suggests rest", () => {
  assert.equal(advice().advice, "conditional");
  assert.equal(advice({}, { fatigue: "low" }).advice, "conditional");
  assert.equal(advice({}, { minutes: 40 }).advice, "conditional");
  assert.equal(advice({}, { fatigue: "low", minutes: 45 }).advice, "strength");
  assert.equal(advice({}, { fatigue: "low", minutes: 10 }).advice, "light");
  assert.equal(advice({}, { fatigue: "high" }).advice, "rest");
  assert.equal(advice({}, { minutes: 0 }).advice, "rest");
  const logged = [workout("done", 0, ["chest"]), workout("ball", 0, [], { kind: "basketball" })];
  const copy = structuredClone(logged);
  const completed = advice({ rows: logged });
  assert.equal(completed.advice, "completed");
  assert.equal(completed.cycle.next, "back");
  assert.deepEqual(completed.completed, { strength: true, muscles: ["chest"], basketball: true, cardio: false });
  assert.deepEqual(logged, copy);
});

function night(back, options = {}) {
  return { day: date(back), start_at: `${date(back)}T07:00:00Z`, end_at: `${date(back)}T15:00:00Z`,
    observed_at: `${date(back)}T17:00:00Z`, asleep_minutes: 480, resting_hr: null, hrv_ms: null, ...options };
}

test("sleep, resting heart rate, and HRV use separate coverage and ignore stale or sample data", () => {
  const prior = Array.from({ length: 6 }, (_, index) => night(index + 1, { resting_hr: 60, hrv_ms: index < 3 ? 50 : null }));
  const nights = [night(0, { asleep_minutes: 410, resting_hr: 65, hrv_ms: 35 }), ...prior];
  const profile = { ...DEFAULT_PROFILE, sleepGoalMinutes: 480, trainingCycle: { checkIns: { [today]: { fatigue: "low", minutes: 40 } } } };
  const reduced = advice({ nights, profile });
  assert.equal(reduced.advice, "rest");
  assert.ok(reduced.reasons.includes("sleep"));
  assert.ok(reduced.reasons.includes("resting-heart-rate"));
  assert.equal(reduced.evidence.sleep.hrv, null);
  const covered = advice({ nights: [...nights, night(7, { hrv_ms: 50 }), night(8, { hrv_ms: 50 })], profile });
  assert.equal(covered.evidence.sleep.hrv.nights, 5);
  assert.ok(covered.reasons.includes("hrv"));
  assert.equal(advice({ nights, profile, sleepCurrent: false }).advice, "strength");
  assert.equal(advice({ nights: [night(0, { asleep_minutes: 380 })], profile }).advice, "rest");
  const personal = workout("own", 2, ["back"]);
  const example = { ...workout("sample", 2, ["chest"]), sample: true };
  const source = advice({ nights, profile, rows: [personal, example], demoSleep: true });
  assert.equal(source.example, false);
  assert.equal(source.evidence.sleep.minutes, null);
  assert.equal(source.cycle.next, "chest");
});

test("muscle dates and hard activity affect advice without changing the rotation", () => {
  const rows = [workout("chest", 10, ["chest"]), workout("back", 5, ["back"]), workout("shoulders", 3, ["shoulders"]),
    workout("ball yesterday", 1, [], { kind: "basketball", minutes: 55 }), workout("walk", 0, [], { kind: "walking", minutes: 60 })];
  const light = advice({ rows }, { fatigue: "low", minutes: 40 });
  assert.equal(light.cycle.next, "legs");
  assert.equal(light.advice, "light");
  assert.deepEqual(light.reasons, ["basketball"]);
  assert.equal(light.evidence.basketball, date(1));
  assert.equal(light.evidence.cardio, today);
  assert.equal(light.completed.cardio, true);
  assert.equal(light.evidence.week, 2);
  assert.equal(light.evidence.month, 3);
  assert.deepEqual(light.evidence.muscleDates.chest, { last: date(10), week: 0, month: 1 });
  assert.equal(advice({ rows }, { fatigue: "moderate", minutes: 40 }).advice, "rest");
  const demanding = advice({ rows: [...rows, workout("run", 0, [], { kind: "running", intensity: "vigorous", minutes: 15 })] },
    { fatigue: "low", minutes: 40 });
  assert.ok(demanding.reasons.includes("cardio"));
});

test("a sustained increase in set count prompts lighter work and limits decline inference", () => {
  const press = (back, id, reps, sets) => workout(id, back, ["chest"], { strengthDetails: [{ exerciseId: "press", name: "Bench press",
    muscle: "chest", mode: "barbell", variant: "flat", sets: Array.from({ length: sets }, () => ({ weight: 60, unit: "kg", reps })) }] });
  const rows = [press(12, "early", 10, 2), press(8, "before", 10, 2), press(4, "last", 9, 5), press(2, "latest", 8, 5)];
  const duplicate = { ...rows[3], id: "exact duplicate" };
  const result = advice({ rows: [...rows, duplicate], profile: { ...DEFAULT_PROFILE, trainingCycle: {
    actions: [{ kind: "reset", day: today, time: 0 }], checkIns: { [today]: { fatigue: "low", minutes: 40 } },
  } } });
  assert.equal(result.cycle.next, "chest");
  assert.equal(result.advice, "light");
  assert.equal(result.evidence.week, 2);
  assert.equal(result.evidence.workload.recent.sets, 10);
  assert.equal(result.evidence.workload.recent.volume, 5100);
  assert.equal(result.evidence.workload.weaker, null);
  assert.deepEqual(result.reasons, ["workload"]);
});

test("only confirmed nutrition with targets can inform effort, and excess intake never increases it", () => {
  const dayTarget = (back) => row("food_day", { day: date(back), complete: true,
    target: { kcal: 2000, protein: 150, carbs: 210, fat: 62 } }, date(back));
  const food = (back, grams) => row("food", { ...parseLocal(`${grams}g 米饭`)[0], day: date(back), meal: "lunch", time: 0 }, `food-${back}`);
  const check = { fatigue: "low", minutes: 40 };
  const rows = [dayTarget(1), dayTarget(2), dayTarget(4), food(1, 50), food(2, 50), food(4, 50)];
  const limited = advice({ rows }, check);
  assert.equal(limited.advice, "light");
  assert.equal(limited.evidence.nutrition.count, 3);
  assert.ok(limited.reasons.includes("nutrition"));
  const unmarked = advice({ rows: [food(1, 50), food(2, 50), food(4, 50)] }, check);
  assert.equal(unmarked.evidence.nutrition.count, 0);
  assert.equal(unmarked.advice, "strength");
  const overTarget = advice({ rows: [dayTarget(0), food(0, 2400)] }, check);
  assert.equal(overTarget.advice, "strength");
  assert.ok(overTarget.evidence.nutrition.selected.intake.kcal > 2000);
});

test("settings retain valid partial entries without accepting unknown slots, dates or values", () => {
  const settings = normalizeTrainingCycleSettings({ extraLabel: "  Core work ", order: ["legs", "legs", "unknown"],
    extraMuscles: ["core", "unknown", "core"], actions: [{ kind: "reset", day: today, time: 5 },
      { kind: "skip", slot: "unknown", day: today, time: 0 }, { kind: "reset", day: "2026-02-29", time: 1 }],
    checkIns: { [today]: { fatigue: "bad", minutes: 0 }, [date(1)]: { fatigue: "high", minutes: -1 }, unknown: { fatigue: "low" } },
  });
  assert.deepEqual(settings.order, ["legs", "chest", "back", "shoulders", "extra"]);
  assert.deepEqual(settings.extraMuscles, ["core"]);
  assert.equal(settings.extraLabel, "Core work");
  assert.deepEqual(settings.actions, [{ kind: "reset", day: today, time: 5 }]);
  assert.deepEqual(settings.checkIns, { [today]: { minutes: 0 }, [date(1)]: { fatigue: "high" } });
});

test("reported physical condition changes advice and can prioritize a pending under-recorded muscle", () => {
  const rows = [workout("chest 1", 26, ["chest"]), workout("back 1", 23, ["back"]), workout("shoulder", 20, ["shoulders"]),
    workout("chest 2", 15, ["chest"]), workout("back 2", 12, ["back"]), workout("legs 1", 10, ["legs"])];
  const profile = { ...DEFAULT_PROFILE, trainingCycle: { actions: [{ kind: "reset", day: date(2), time: 0 }],
    checkIns: { [today]: { fatigue: "low", condition: "normal", minutes: 40 } } } };
  assert.equal(advice({ rows, profile }).alternate, "legs");
  assert.equal(advice({ rows }, { fatigue: "low", condition: "unwell", minutes: 40 }).advice, "rest");
  const finished = [workout("today back", 0, ["back"])];
  assert.equal(advice({ rows: finished }, { fatigue: "low", condition: "normal", minutes: 30 }).optionalCardio, true);
  assert.equal(advice({ rows: finished }, { fatigue: "low", condition: "sore", minutes: 30 }).optionalCardio, false);
});

test("Recovery guidance considers consecutive strength dates and vigorous basketball without advancing rotation", () => {
  const rows = [workout("chest", 2, ["chest"]), workout("back", 1, ["back"]),
    workout("same-date", 1, ["back"]), workout("easy cardio", 0, [], { kind: "walking", minutes: 15 })];
  const two = advice({ rows });
  assert.equal(two.evidence.consecutive, 2);
  assert.equal(two.advice, "conditional");
  const hard = advice({ rows: [...rows, workout("basketball", 0, [], { kind: "basketball", intensity: "vigorous", minutes: 35 })] });
  assert.equal(hard.advice, "light");
  assert.ok(hard.reasons.includes("vigorous-basketball"));
  const three = advice({ rows: [...rows, workout("legs", 3, ["legs"])] });
  assert.equal(three.advice, "rest");
  assert.equal(three.evidence.consecutive, 3);
  assert.equal(three.cycle.next, trainingCycle([...rows, workout("legs", 3, ["legs"])], today).next);
});

// A cloud revision (including a Muse write) takes the same path as a browser save.
test("training status follows cloud additions, amendments, and deletions for the selected date", () => {
  const resting = { fatigue: "high", minutes: 45 };
  const earlierBack = workout("earlier-back", 1, ["back"]);
  const entry = { ...workout("new-strength", 0, ["chest"]), revision: 1, cursor: 2 };
  const initial = mergeRemote(emptySnapshot(), [{ ...earlierBack, revision: 1, cursor: 1 }], true);
  const read = (snapshot, day = today) => advice({ rows: visibleRows(snapshot), day }, resting);
  assert.equal(read(initial).advice, "rest");

  const added = mergeRemote(initial, [entry], true);
  const finished = read(added);
  assert.equal(finished.advice, "completed");
  assert.deepEqual(finished.completed.muscles, ["chest"]);
  assert.deepEqual(read(added, date(1)).completed.muscles, ["back"]);

  const edit = { ...entry, revision: 2, cursor: 3, payload: { ...entry.payload, muscles: ["shoulders"] } };
  const edited = mergeRemote(added, [edit], true);
  assert.deepEqual(read(edited).completed.muscles, ["shoulders"]);
  assert.equal(read(edited).cycle.next, "chest");

  const removed = mergeRemote(edited, [{ ...edit, revision: 3, cursor: 4, payload: null }], true);
  assert.equal(read(removed).advice, "rest");
  assert.deepEqual(read(removed).completed.muscles, []);
});

test("training status shows distinct actual muscles and separates accessory and rotation extra work", () => {
  const core = workout("light-core", 0, ["core"], { minutes: 15, intensity: "light" });
  const back = workout("back", 0, ["back"], { minutes: 40 });
  const chest = workout("chest", 0, [], { strengthDetails: [
    { exerciseId: "bench", name: "Bench press", muscle: "chest", mode: "barbell", variant: "", sets: [] },
  ] });
  const light = advice({ rows: [core] });
  assert.equal(light.completed.strength, false);
  assert.deepEqual(light.accessoryMuscles, ["core"]);
  assert.equal(light.cycle.next, "chest");

  const combined = advice({ rows: [back, chest, { ...back, id: "same-session" }, core] });
  assert.deepEqual(combined.completed.muscles, ["chest", "back"]);
  assert.deepEqual(combined.accessoryMuscles, ["core"]);
  assert.equal(combined.evidence.week, 1);
  assert.equal(combined.cycle.next, "shoulders");
  const unknown = advice({ rows: [workout("unknown-muscle", 0)] });
  assert.equal(unknown.advice, "completed");
  assert.deepEqual(unknown.completed.muscles, []);

  const profile = { ...DEFAULT_PROFILE, trainingCycle: { extraMuscles: ["back", "core"] } };
  const automatic = workout("back-plus-core", 0, ["back", "core"], { minutes: 45 });
  const inferred = advice({ rows: [...fourSlots(), automatic], profile });
  assert.deepEqual(inferred.completed.muscles, ["back"]);
  assert.deepEqual(inferred.accessoryMuscles, ["core"]);
  const extra = workout("dedicated-extra", 0, ["back", "core"], { minutes: 45, note: "Rotation extra" });
  const rows = [...fourSlots(), extra, { ...extra, id: "duplicate-extra" }];
  const actualExtra = advice({ rows, profile });
  assert.equal(actualExtra.advice, "completed");
  assert.equal(actualExtra.extraCompleted, true);
  assert.deepEqual(actualExtra.completed.muscles, ["back", "core"]);
  assert.equal(actualExtra.cycle.next, "chest");
  const extraFollowedByMain = advice({ rows: [...rows, { ...chest, payload: { ...chest.payload, time: 1 } }], profile });
  assert.equal(extraFollowedByMain.extraCompleted, false);
});
