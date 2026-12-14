import assert from "node:assert/strict";
import test from "node:test";
import { basketballSummary } from "../src/lib/basketball-summary.ts";
import { estimateDayEnergy } from "../src/lib/energy.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { classifiedWorkouts, trainingCycle } from "../src/lib/training-cycle.ts";

const day = "2025-03-09";
const game = (id, minutes, time, fields = {}) => ({
  kind: "workout", id, revision: 1, cursor: 1,
  payload: { day, time, kind: "basketball", minutes, exercises: [], note: "", ...fields },
});
const summary = rows => basketballSummary(classifiedWorkouts(rows, day), day);

test("basketball adds distinct games, ignores sync retries and keeps the latest revision", () => {
  const first = game("a", 30, 1);
  const second = game("b", 30, 2);
  assert.deepEqual(summary([first, second, { ...second, id: "retry" }, game("a", 20, 1),
    { ...first, revision: 2 }]), { minutes: 60, partial: false });
  const edit = { ...game("b", 15, 2), revision: 2, cursor: 3 };
  assert.deepEqual(summary([first, edit, second]), { minutes: 45, partial: false });
  assert.deepEqual(summary([first, second, edit, { ...edit, payload: null, cursor: 4 }]),
    { minutes: 30, partial: false });
});

test("basketball uses the saved day, never yesterday's game, the creation time or a sample mixed with real logs", () => {
  const afterMidnight = Date.parse("2025-03-10T10:00:00Z");
  const rows = [game("prior", 15, 1, { day: "2025-03-08" }), game("today", 60, afterMidnight),
    game("later", 30, 3, { day: "2025-03-10" }), { ...game("sample", 70, 4), sample: true }];
  assert.deepEqual(basketballSummary(classifiedWorkouts(rows, "2025-03-10"), day),
    { minutes: 60, partial: false });
  assert.deepEqual(summary([rows[3]]), { minutes: 70, partial: false });
  assert.deepEqual(summary([rows[0]]), { minutes: null, partial: false });
});

test("missing basketball durations stay unknown even with a calorie override, and mixed logs give a lower bound", () => {
  const unknown = game("a", null, 1, { activeCaloriesOverride: 300 });
  for (const invalid of [null, undefined, 0, -1, NaN, Infinity, 1441]) {
    assert.deepEqual(summary([game("empty", invalid, 3), unknown]), { minutes: null, partial: false });
  }
  assert.deepEqual(summary([game("b", 25, 2), unknown, game("c", 20, 4)]), { minutes: 45, partial: true });
  assert.deepEqual(summary([]), { minutes: null, partial: false });
});

test("summary leaves strength rotation, total minutes and energy unchanged", () => {
  const rows = [game("lift", 40, 1, { kind: "strength", muscles: ["legs"] }),
    game("assist", 10, 2, { kind: "strength", muscles: ["back"] }), game("court", 60, 3)];
  const sessions = classifiedWorkouts(rows, day);
  const snapshot = structuredClone(sessions);
  const workouts = sessions.map(s => s.row.payload);
  const profile = { ...DEFAULT_PROFILE, weight: 75 };
  const before = estimateDayEnergy(profile, workouts, day);
  const cycle = trainingCycle(rows, day);
  assert.deepEqual(basketballSummary(sessions, day), { minutes: 60, partial: false });
  assert.deepEqual(sessions, snapshot);
  assert.equal(workouts.reduce((sum, w) => sum + w.minutes, 0), 110);
  assert.deepEqual(estimateDayEnergy(profile, workouts, day), before);
  assert.deepEqual(trainingCycle(rows, day), cycle);
});
