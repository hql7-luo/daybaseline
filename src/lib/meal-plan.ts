import { CATALOG } from "./catalog.ts";
import { shiftDay } from "./dates.ts";
import { recordsOf, type FoodDraft, type FoodSpec, type Nutrition, type Row } from "./model.ts";
import { foodTotals, fromSpec, normalize, sum, ZERO } from "./nutrition.ts";

type Candidate = { food: FoodDraft; frequency: number };
const usableFoods = (food: FoodSpec) => !["补剂", "其他"].includes(food.category) && food.name !== "生鸡胸肉";
const macros = ["protein", "carbs", "fat"] as const;

// Portions stay close to familiar amounts. Only weighed servings get a rounded smaller/larger option.
export function mealPortions(food: FoodDraft) {
  const actual = foodTotals(food)?.total;
  if (!actual || actual.kcal <= 0 || actual.kcal > 850 || (food.grams ?? 0) > 650) return [];
  if (food.unit !== "g") return [food];
  return [...new Set([.75, 1, 1.25].map((size) => Math.round(food.amount * size / 5) * 5))]
    .filter((grams) => grams >= 25 && grams <= 300).map((grams) => ({ ...food, amount: grams, grams }));
}

export function mealFoodPool(rows: Row[], today: string, days: number, allow = usableFoods) {
  const past = shiftDay(today, -days);
  const source = rows.some((row) => !row.sample && row.payload && (row.kind === "food" || row.kind === "food_preset"))
    ? rows.filter((row) => !row.sample) : rows;
  const pool = new Map<string, Candidate>();
  const add = (food: FoodDraft, frequency: number) => {
    if (!food.spec || !allow(food.spec) || !mealPortions(food).length || typeof food.name !== "string" || !food.name.trim()) return;
    const key = normalize(food.spec.name || food.name);
    const current = pool.get(key);
    pool.set(key, { food: current?.food ?? food, frequency: (current?.frequency ?? 0) + frequency });
  };
  for (const { payload } of recordsOf(source, "food_preset")) {
    add({ ...fromSpec(payload.spec, payload.amount, payload.unit), grams: payload.grams }, 4);
  }
  const recent = recordsOf(source, "food").filter(({ payload }) => payload.day >= past && payload.day <= today)
    .sort((a, b) => b.payload.day.localeCompare(a.payload.day));
  for (const { payload } of recent) add(payload, 1);
  for (const spec of CATALOG) add(spec.category === "蛋白质" && spec.defaultUnit === "个"
    ? fromSpec(spec, 2, spec.defaultUnit) : fromSpec(spec), 0);
  return [...pool.values()].sort((a, b) => b.frequency - a.frequency);
}

export function planNextMeal(rows: Row[], today: string, target: Nutrition | null, intake: Nutrition | null, unknown: number) {
  const remaining = target ? target.kcal - (intake?.kcal ?? 0) : null;
  if (!target || remaining === null || unknown > 0) return { status: "unavailable" as const, remaining, options: [] };
  if (remaining < 250) return { status: "small" as const, remaining, options: [] };
  const ranked = mealFoodPool(rows, today, 45);
  const byCategory = (group: string) => ranked.filter(({ food }) => food.spec?.category === group).slice(0, 5);
  const mains = [...byCategory("蛋白质"), ...byCategory("餐馆")];
  const sides = byCategory("主食");
  const vegetables = byCategory("蔬果");
  const desired = Math.min(remaining, 600);
  const needs = Object.fromEntries(macros.map((key) => [key, Math.max(0, target[key] - (intake ?? ZERO)[key])]));
  const choices: { foods: FoodDraft[]; total: Nutrition; rank: number; key: string }[] = [];
  for (const main of mains) for (const side of [null, ...sides]) for (const veg of vegetables) {
    for (const one of mealPortions(main.food)) for (const two of side ? mealPortions(side.food) : [null]) for (const three of mealPortions(veg.food)) {
      const foods = [one, ...(two ? [two] : []), three];
      const total = sum(foods.map((food) => foodTotals(food)!.total));
      if (total.kcal < Math.min(290, remaining * .82) || total.kcal > Math.min(remaining, 850)) continue;
      const fit = macros.reduce((score, key) => score + Math.min(1, total[key] / Math.max(needs[key], 1)) * (needs[key] ? key === "protein" ? 1.7 : .6 : 0), 0);
      const excess = macros.reduce((score, key) => score + Math.max(0, total[key] - needs[key]) * (key === "fat" ? .012 : .004), 0);
      const familiar = Math.log1p(main.frequency + (side?.frequency ?? 0) + veg.frequency);
      const rank = fit - excess + familiar * .24 - Math.abs(total.kcal - desired) / 400;
      choices.push({ foods, total, rank, key: foods.map((food) => food.spec?.name).join("/") });
    }
  }
  choices.sort((a, b) => b.rank - a.rank);
  const options = [...new Map(choices.map((choice) => [choice.key, choice] as const).reverse()).values()].sort((a, b) => b.rank - a.rank).slice(0, 3);
  return { status: options.length ? "ready" as const : "no-fit" as const, remaining, options };
}
