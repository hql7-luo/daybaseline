import assert from "node:assert/strict";
import test from "node:test";
import { calendarWorkoutSummary } from "../src/lib/calendar-training.ts";
import { workoutMuscles } from "../src/lib/model.ts";
import { classifiedWorkouts, trainingCycle } from "../src/lib/training-cycle.ts";
import { workoutAnalytics } from "../src/lib/workout-analytics.ts";
import { weeklyWorkouts } from "../src/lib/trends.ts";

const day = "2026-11-29";
const workout = (id, kind, minutes, fields = {}) => ({ id, kind: "workout", revision: 1, cursor: 1,
  payload: { day, time: 0, kind, minutes, exercises: [], note: "", ...fields } });

test("calendar and chart preserve full group names, durations, and workout categories", () => {
  const rows = [
    workout("lift", "strength", 50, { muscles: ["back", "chest"] }),
    workout("aux", "strength", 15, { muscles: ["core"], strengthRole: "accessory" }),
    workout("ball1", "basketball", 15), workout("ball2", "basketball", 45), workout("incline", "incline", null),
    workout("swim", "other", 15, { activityName: "Swimming" }),
  ];
  const classified = classifiedWorkouts(rows, day);
  const result = calendarWorkoutSummary(classified, "zh");
  assert.deepEqual(result.tags.map(({ type }) => type), ["main", "supplement", "basketball", "cardio"]);
  assert.deepEqual(result.tags.map(({ label }) => label), ["胸＋背", "核心", "篮球", "有氧"]);
  assert.equal(result.minutes, 140);
  assert.equal(result.incomplete, true);
  assert.equal(weeklyWorkouts(rows.map(({ payload }) => payload), day).strength, 1);
  const chart = workoutAnalytics(rows, day, "week").days.at(-1);
  assert.deepEqual(chart.minutes, [50, 15, 0, 60, 15]);
});

test("formal extra and pull-up labels are derived without changing the workout payload", () => {
  const extra = workout("extra", "strength", 25, { muscles: ["back", "core"], note: "轮转加项：背、核心" });
  const copy = structuredClone(extra);
  const rows = classifiedWorkouts([extra], day, { extraMuscles: ["back", "core"] });
  assert.deepEqual(rows.map(({ type }) => type), ["extra"]);
  assert.equal(calendarWorkoutSummary(rows, "zh").full, "加练背、核心");
  assert.deepEqual(extra, copy);

  const oldPullUps = workout("pull-ups", "strength", 10, { muscles: ["arms", "back"], note: "引体向上 4 组，每组约 10 次" });
  assert.deepEqual(workoutMuscles(oldPullUps.payload), ["back"]);
  const mixed = { ...oldPullUps.payload, exercises: [{ name: "Pull-up", muscle: "arms" }, { name: "Curl", muscle: "arms" }] };
  assert.deepEqual(workoutMuscles(mixed), ["back", "arms"]);
});

test("the public demo keeps a short, unqualified lift outside the rotation", () => {
  const shortBack = workout("short-back", "strength", 10, { muscles: ["back"] });
  assert.equal(classifiedWorkouts([shortBack], day)[0].type, "small");
  assert.equal(trainingCycle([shortBack], day).slots.find(({ slot }) => slot === "back").progress, undefined);
});

test("calendar names the primary muscle and groups cardio without inventing missing muscles", () => {
  const rows = [
    workout("unknown", "strength", 50),
    workout("bike", "cycling", 12),
    workout("walk", "incline", 29),
  ];
  assert.deepEqual(calendarWorkoutSummary(classifiedWorkouts(rows, day), "zh").tags, [
    { type: "main", label: "部位未记" }, { type: "cardio", label: "有氧" },
  ]);
});
