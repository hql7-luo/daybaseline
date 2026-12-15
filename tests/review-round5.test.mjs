import assert from "node:assert/strict";
import test from "node:test";
import { weightJumps } from "../src/lib/weight-jumps.ts";
import { sleepShortStamp } from "../src/lib/sleep.ts";

test("weight jumps flag a one-off spike once and a lasting step once", () => {
  const spike = weightJumps([{ day: "2026-11-20", kg: 78 }, { day: "2026-11-21", kg: 81 }, { day: "2026-11-22", kg: 78.2 }]);
  assert.deepEqual([...spike.keys()], ["2026-11-21"]);
  const step = weightJumps([{ day: "2026-11-20", kg: 78 }, { day: "2026-11-21", kg: 80.5 }, { day: "2026-11-22", kg: 80.4 }]);
  assert.deepEqual([...step.keys()], ["2026-11-21"]);
  assert.equal(weightJumps([{ day: "2026-11-01", kg: 78 }, { day: "2026-11-10", kg: 81 }]).size, 0);
});

test("sleep sync time is short and in Pacific time", () => {
  assert.equal(sleepShortStamp("2026-12-14T18:57:00Z", false), "12月14日 10:57");
  assert.equal(sleepShortStamp("2026-12-14T18:57:00Z", true), "Dec 14, 10:57");
});
