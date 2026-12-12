import { CATALOG } from "./catalog.ts";
import { shiftDay, weekStart } from "./dates.ts";
import { DEFAULT_PROFILE, targetFromCalories, type Change, type Meal, type Profile, type Row, type StrengthMove, type Workout } from "./model.ts";
import { fromSpec, withNutritionTotals } from "./nutrition.ts";

const sampleProfile = (today: string): Profile => ({
  ...DEFAULT_PROFILE, age: 29, height: 175, weight: 75, goalWeight: 70, goalDay: shiftDay(today, 120),
  calories: { rest: 1900, strength: 2050, basketball: 2200, both: 2350 }, protein: 140, fat: 60, sleepGoalMinutes: 450,
});

// Use fictional sessions with enough dates and comparable sets to exercise the charts.
export function sampleStrengthRows(today: string): Row[] {
  const rows: Row[] = [];
  for (let week = 11; week >= 0; week--) {
    for (const pair of [false, true]) {
      const day = shiftDay(today, -week * 7 - (pair ? 3 : 1));
      const press: StrengthMove = {
        exerciseId: "demo-db-press", name: "哑铃卧推", muscle: "chest", mode: "dumbbell", variant: "平板", dumbbells: 2,
        sets: [{ weight: 15, unit: "kg", reps: 10, warmup: true }, {
          weight: week > 7 ? 45 : week > 2 ? 50 : 55, unit: "lb", reps: 6 + (11 - week) % 4,
        }, { weight: week > 4 ? 20 : 22.7, unit: "kg", reps: 8 + week % 3 }],
      };
      const pull: StrengthMove = {
        exerciseId: "demo-lat-pulldown", name: "高位下拉", muscle: "back", mode: "machine", variant: "宽握",
        sets: [{ weight: week > 7 ? 35 : week > 3 ? 40 : 45, unit: "kg", reps: 8 + (11 - week) % 3 },
          { weight: week > 7 ? 35 : 40, unit: "kg", reps: 9 + week % 4 }],
      };
      const lower: StrengthMove = {
        exerciseId: "demo-leg-press", name: "倒蹬机", muscle: "legs", mode: "machine", variant: "45°",
        sets: [{ weight: week > 5 ? 130 : 145, unit: "lb", reps: 8 + week % 4 },
          { weight: week > 6 ? 55 : 60, unit: "kg", reps: 10 + week % 3 }],
      };
      rows.push({ kind: "workout", id: `example-strength-${day}`, revision: 0, cursor: 0, sample: true, payload: {
        kind: "strength", day, time: 0, minutes: pair ? 42 : 48, note: "", exercises: [],
        strengthDetails: pair ? [pull, lower] : [press, pull],
      } });
    }
  }
  return rows;
}

// Pick sample portions from the same food catalog as the logging form.
export function sampleFoodPresets(): Row[] {
  const portions = [
    { id: "oats", name: "燕麦片（干）", amount: 55, unit: "g" },
    { id: "chicken", name: "鸡胸肉（熟）", amount: 150, unit: "g" },
    { id: "rice", name: "白米饭", amount: 150, unit: "g" },
    { id: "banana", name: "香蕉", amount: 1, unit: "根" },
  ];
  const rows: Row[] = [];
  for (const { id, name, amount, unit } of portions) {
    const spec = CATALOG.find((food) => food.name === name);
    if (!spec) continue;
    const { grams } = fromSpec(spec, amount, unit);
    rows.push({ kind: "food_preset", id: `example-preset-${id}`, revision: 0, cursor: 0, sample: true,
      payload: { spec, amount, unit, grams } });
  }
  return rows;
}

// Example rows are visibly marked and stay separate from synced personal records.
export function sampleRows(today: string): Row[] {
  const rows: Row[] = [];
  const add = (row: Change) => rows.push({ ...row, revision: 0, cursor: 0, sample: true });
  const eat = (day: string, meal: Meal, name: string, amount: number, unit: string) => {
    const food = CATALOG.find((spec) => spec.name === name);
    if (food) add({ kind: "food", id: `example-${rows.length}`, payload: { ...fromSpec(food, amount, unit), day, meal, time: rows.length } });
  };
  eat(today, "breakfast", "燕麦片（干）", 55, "g");
  eat(today, "breakfast", "香蕉", 1, "根");
  eat(today, "breakfast", "鸡蛋", 2, "个");
  eat(today, "lunch", "白米饭", 2, "碗");
  eat(today, "lunch", "鸡胸肉（熟）", 180, "g");
  eat(today, "lunch", "熟西兰花", 150, "g");
  eat(today, "snack", "乳清蛋白粉", 1, "勺");
  add({ kind: "meal_combo", id: "example-breakfast-combo", payload: {
    name: "Oats and banana", meal: "breakfast", items: [fromSpec(CATALOG.find(({ name }) => name === "燕麦片（干）")!, 55, "g"),
      fromSpec(CATALOG.find(({ name }) => name === "香蕉")!, 1, "根")],
  } });

  const back: Workout["exercises"] = [
    { name: "高位下拉", muscle: "back", weight: 100, unit: "lb", sets: 4, reps: 10 },
    { name: "坐姿划船", muscle: "back", weight: 95, unit: "lb", sets: 3, reps: 12 },
    { name: "弯举", muscle: "arms", weight: 25, unit: "lb", sets: 3, reps: 10 },
  ];
  const monday = weekStart(today);
  const lift = (day: string, exercises: Workout["exercises"], minutes: number) =>
    add({ kind: "workout", id: `example-${rows.length}`, payload: { day, kind: "strength", exercises, minutes, note: "", time: rows.length } });
  lift(today, back, 47);
  lift(shiftDay(today, -5), back.map((move) => ({ ...move, weight: move.weight - 5 })), 43);
  if (today > monday) lift(monday, [
    { name: "倒蹬机", muscle: "legs", weight: 180, unit: "lb", sets: 4, reps: 10 },
    { name: "腿弯举", muscle: "legs", weight: 70, unit: "lb", sets: 3, reps: 12 },
  ], 42);
  if (today >= shiftDay(monday, 2)) add({ kind: "workout", id: "example-basketball", payload: {
    day: shiftDay(monday, 2), kind: "basketball", exercises: [], minutes: 65, note: "", time: 0,
  } });

  // Rotate familiar activities through the fictional history, with full rest days between them.
  for (let week = 1; week <= 12; week++) {
    for (const [offset, kind, minutes] of [[2, "basketball", 45 + (week * 11) % 42],
      [4, week % 3 === 0 ? "running" : "cycling", 22 + (week * 7) % 23]] as const) {
      const day = shiftDay(monday, offset - 7 * week);
      if (day >= shiftDay(today, -89)) add({ kind: "workout", id: `example-activity-${day}`, payload: {
        day, kind, minutes, exercises: [], note: "", time: 0,
      } });
    }
  }
  const coreDay = shiftDay(today, -1);
  add({ kind: "workout", id: "example-light-core", payload: {
    day: coreDay, kind: "strength", strengthRole: "accessory", muscles: ["core"], minutes: 14, note: "", time: 0, exercises: [],
  } });
  add({ kind: "workout_preset", id: "example-shoulder-plan", payload: {
    name: "Shoulder session", kind: "strength", minutes: null, note: "", exercises: [], muscles: ["shoulders"],
    strengthDetails: [{ exerciseId: "demo-shoulder-press", name: "肩推", muscle: "shoulders", mode: "dumbbell",
      variant: "", dumbbells: 2, sets: [{ weight: 20, unit: "lb", reps: 10 }, { weight: 20, unit: "lb", reps: 10 }] }],
  } });
  add({ kind: "health_event", id: "example-weekend-trip", payload: {
    category: "travel", start: shiftDay(today, -2), end: shiftDay(today, -1), title: "Weekend trip", note: "Example event",
  } });
  const profile = sampleProfile(today);
  add({ kind: "profile", id: "personal", payload: profile });
  // Build varied meals from the catalog and leave explicit examples of partial and missing days.
  for (let offset = 1; offset < 90; offset++) {
    if (offset % 13 === 6 || offset === 17 || offset === 46) continue;
    const day = shiftDay(today, -offset);
    const menu = offset % 4;
    const complete = offset % 9 !== 4;
    const flexible = offset === 1 || offset % 19 === 12;
    const active = offset % 7 === 1 || offset % 7 === 3 || offset % 7 === 5;
    const variation = (offset * 17) % 45;
    eat(day, "breakfast", menu === 3 ? "可颂" : "燕麦片（干）", menu === 3 ? 1 : 52 + variation / 2, menu === 3 ? "个" : "g");
    eat(day, "breakfast", "鸡蛋", 2 + offset % 2, "个");
    eat(day, "breakfast", menu === 1 ? "苹果" : "香蕉", 1, "个");
    if (flexible) {
      const first = rows.length;
      eat(day, "lunch", "牛肉拉面", 1, "碗");
      eat(day, "lunch", "炸鸡", offset % 2 === 0 ? 1 : 1.5, "份");
      add({ kind: "flexible_meal", id: `${day}-lunch`, payload: {
        day, meal: "lunch", foodIds: rows.slice(first).map(({ id }) => id),
        source: offset % 2 === 0 ? "automatic" : "manual", note: "",
      } });
    } else {
      eat(day, "lunch", menu === 2 ? "面条（熟）" : "白米饭", 205 + variation, "g");
      eat(day, "lunch", menu === 3 ? "熟虾仁" : "鸡胸肉（熟）", 135 + variation + (active ? 35 : 0), "g");
      eat(day, "lunch", menu === 1 ? "熟包菜" : "熟西兰花", 120 + variation, "g");
    }
    if (complete) {
      eat(day, "dinner", menu === 0 ? "炒饭" : "白米饭", menu === 0 ? 1 : 175 + variation, menu === 0 ? "份" : "g");
      eat(day, "dinner", menu === 0 ? "鸡胸肉（熟）" : "炒牛肉", menu === 0 ? 95 + variation : 1 + offset % 3 * .25, menu === 0 ? "g" : "份");
      eat(day, "dinner", "熟西兰花", 120, "g");
    }
    if (active || offset % 3 === 0) eat(day, "snack", "乳清蛋白粉", 1, "勺");
    add({ kind: "food_day", id: day, payload: {
      day, complete,
      target: targetFromCalories(profile, active ? 2290 + offset % 3 * 45 : 1960 + offset % 4 * 40),
    } });
  }

  // Keep recent fictional weigh-ins on one gradual trend across both calibration windows.
  for (let offset = 89; offset >= 0; offset--) {
    if (offset % 7 === 2 || offset % 7 === 6 || offset === 1) continue;
    const day = shiftDay(today, -offset);
    const older = Math.max(0, offset - 30);
    const drift = Math.min(offset, 30) * (.13 / 7) + older * .041;
    const variation = Math.sin(offset * 1.37) * (.01 + Math.min(1, older / 7) * .26);
    const kg = Math.round((74.6 + drift + variation) * 100) / 100;
    add({ kind: "weight", id: day, payload: { day, kg } });
  }

  return [...rows, ...sampleStrengthRows(today), ...sampleFoodPresets()];
}

// Reuse the visible fictional weigh-ins and workouts, then add complete example food days.
export function sampleCalibrationRows(today: string, visible = sampleRows(today)): Row[] {
  const rows = visible.filter(({ kind, sample }) => sample && (kind === "weight" || kind === "workout"));
  const food = CATALOG.find(({ name }) => name === "鸡胸肉（熟）")!;
  for (let offset = 1; offset <= 30; offset++) {
    const day = shiftDay(today, -offset);
    const kcal = 1950 + (offset % 5) * 55;
    const entry = withNutritionTotals({ ...fromSpec(food, 1, "份"), name: "Example daily meals", grams: null },
      { kcal, protein: 142, fat: 65, carbs: (kcal - 142 * 4 - 65 * 9) / 4 });
    rows.push(
      { kind: "food", id: `calibration-food-${day}`, revision: 0, cursor: 0, sample: true,
        payload: { ...entry, day, meal: "lunch", time: 0 } },
      { kind: "food_day", id: day, revision: 0, cursor: 0, sample: true, payload: { day, complete: true } },
    );
  }
  return rows;
}
