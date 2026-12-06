import { calendarStats, type CalendarDayStats } from "./calendar.ts";
import { hourLA, shiftDay } from "./dates.ts";
import { healthSummary, focusHealth, type HealthSummary } from "./health.ts";
import { mealFoodPool, mealPortions } from "./meal-plan.ts";
import { MEAL_LABELS, WORKOUT_LABELS, recordsOf, type FoodDraft, type Meal, type Nutrition, type Profile, type Row } from "./model.ts";
import { foodTotals, MACROS, portionText, sum, whole, type Macro } from "./nutrition.ts";
import { sleepGuidance, sleepQuality } from "./sleep-quality.ts";
import { hasRecoveryLoad } from "./training-load.ts";
import { translate } from "./locale.ts";
import type { Night } from "./sleep.ts";
import type { StepIndex } from "./steps.ts";

export type Hunger = "hungry" | "satisfied";
type AdviceLine = { code: string; score: number; finding_zh: string; finding_en: string;
  action_zh: string; action_en: string; emphasis_zh?: string; emphasis_en?: string };
const mainMeals = ["breakfast", "lunch", "dinner"] as const;
const titles = { protein: ["蛋白质", "protein"], carbs: ["碳水", "carbs"], fat: ["脂肪", "fat"] } as const;
const thresholds = { protein: 15, carbs: 28, fat: 12 };
const standardBasis: Record<string, FoodDraft["weightBasis"]> = {
  "白米饭": "cooked", "面条（熟）": "cooked", "鸡胸肉（熟）": "cooked", "熟虾仁": "cooked",
  "鸡蛋": "cooked", "熟西兰花": "cooked", "熟包菜": "cooked", "燕麦片（干）": "dry",
  "方便面（干重）": "dry", "乳清蛋白粉": "dry", "生鸡胸肉": "raw", "生虾仁": "raw",
};

function chooseMeal(hour: number, recorded: Set<Meal>, training: boolean, hunger?: Hunger): Meal | null {
  if (hour < 5) return hunger === "hungry" ? "snack" : null;
  if (mainMeals.every((meal) => recorded.has(meal))) return "snack";
  if (hour < 10) return !recorded.has("breakfast") ? "breakfast" : "lunch";
  if (hour < 16) {
    if (hour >= 14 && (hunger === "hungry" || training) && recorded.has("lunch")) return "snack";
    return recorded.has("lunch") ? "dinner" : "lunch";
  }
  return !recorded.has("dinner") ? "dinner" : "snack";
}

// Rank modest actual portions and pairs. Budget is a fit signal, never an instruction to skip food.
function foodChoice(rows: Row[], day: string, meal: Meal, needs: Macro[], gap: Nutrition, remaining: number,
  loaded: boolean, highFat: boolean) {
  const snack = meal === "snack";
  const cap = snack ? (loaded ? 380 : 300) : 700;
  const foods = mealFoodPool(rows, day, 30, (spec) =>
    spec.category !== "补剂" || spec.name === "乳清蛋白粉" || /whey|protein powder|蛋白粉/i.test(spec.name ?? ""))
    .flatMap(({ food, frequency }) => {
      const basis = food.weightBasis ?? standardBasis[food.spec?.name ?? ""];
      if ((basis === "raw" && food.spec?.category === "蛋白质") ||
        (snack && food.spec?.category === "餐馆") || /^(食用油|油|oil|cooking oil)$/i.test(food.name)) return [];
      return mealPortions(food).map((entry) => ({ entry: { ...entry, weightBasis: basis }, frequency, total: foodTotals(entry)!.total }));
    }).filter(({ total }) => total.kcal >= 45 && total.kcal <= cap)
    .map((option) => ({ ...option, merit: needs.reduce((score, macro) =>
      score + Math.min(1, option.total[macro] / gap[macro]) * (macro === "protein" ? 1.25 : 1), 0)
      + Math.log1p(option.frequency) * .11 - (highFat ? option.total.fat * .024 : 0) }))
    .sort((a, b) => b.merit - a.merit).slice(0, 24);
  const combinations = foods.map((option) => [option]);
  for (let a = 0; a < foods.length; a++) for (let b = a + 1; b < foods.length; b++) {
    if (foods[a].entry.name !== foods[b].entry.name) combinations.push([foods[a], foods[b]]);
  }
  const ideal = snack ? Math.min(cap, Math.max(140, remaining)) : Math.min(cap, Math.max(330, remaining));
  let best: { foods: FoodDraft[]; total: Nutrition; score: number; from_history: boolean } | null = null;
  for (const parts of combinations) {
    const total = sum(parts.map((part) => part.total));
    if (total.kcal > cap || (!snack && total.kcal < 170)) continue;
    const useful = needs.filter((macro) => total[macro] >= Math.min(gap[macro], thresholds[macro]) * .55);
    if (!useful.length) continue;
    const hit = needs.reduce((score, macro) => score + Math.min(1, total[macro] / gap[macro]) * (macro === "protein" ? 1.35 : 1), 0);
    const familiar = parts.reduce((score, part) => score + Math.log1p(part.frequency), 0) / parts.length;
    const budgetPenalty = remaining > 0 ? Math.max(0, total.kcal - remaining) / (snack ? 130 : 375) : total.kcal / (snack ? 420 : 900);
    const score = hit + useful.length * .24 + familiar * .23 - Math.abs(total.kcal - ideal) / 650
      - budgetPenalty - (highFat ? total.fat * .035 : 0) - Math.max(0, parts.length - 1) * .12;
    if (!best || score > best.score) best = { foods: parts.map(({ entry }) => entry), total, score,
      from_history: parts.some(({ frequency }) => frequency > 0) };
  }
  return best;
}

export function nutritionAdvice(rows: Row[], days: CalendarDayStats[], day: string, now: Date, hunger?: Hunger) {
  const current = days.find((entry) => entry.day === day);
  const recorded = new Set(recordsOf(rows, "food").filter(({ payload }) => payload.day === day).map(({ payload }) => payload.meal));
  const workouts = recordsOf(rows, "workout").map(({ payload }) => payload).filter((workout) => workout.day === day);
  const loaded = workouts.some((entry) => hasRecoveryLoad({ ...entry, exercises: entry.exercises ?? [] }));
  const comparable = days.filter((entry) => entry.day < day && entry.foodComplete && entry.nutritionTarget && entry.nutritionIntake);
  const lowDays = Object.fromEntries(MACROS.map((macro) => [macro, comparable.filter((entry) =>
    entry.nutritionTarget![macro] - entry.nutritionIntake![macro] >= thresholds[macro]).length]));
  const evidence = { logged_meals: [...recorded], prior_complete_days: comparable.length, below_target_days: lowDays,
    loaded_training: loaded, workouts: workouts.map(({ kind, minutes }) => ({ kind, minutes: minutes ?? null })), hunger: hunger ?? null };
  const target = current?.nutritionTarget;
  const intake = current?.nutritionIntake;
  if (!intake || !target || current.uncomputedFood > 0) return { evidence, state: "insufficient" as const, line: null, choice: null };
  const remaining = target.kcal - intake.kcal;
  const gap = { kcal: remaining, protein: target.protein - intake.protein, carbs: target.carbs - intake.carbs, fat: target.fat - intake.fat };
  const hour = hourLA(now);
  const meal = chooseMeal(hour, recorded, loaded, hunger);
  const allMain = mainMeals.every((item) => recorded.has(item));
  const likelyFinal = allMain || (hour >= 17 && recorded.has("dinner"));
  const early = hour < 12 && recorded.size === 1 && !loaded && hunger !== "hungry";
  const deficit = current.projectedBalance;
  const goalHigh = current.deficitGoal?.max;
  const largeDeficit = deficit != null && goalHigh != null && deficit > goalHigh + 150;
  const sustainedCardio = workouts.some(({ kind, minutes, intensity }) =>
    ["basketball", "running", "cycling", "incline", "treadmill", "other"].includes(kind)
    && (minutes ?? 0) >= (intensity === "vigorous" ? 60 : 75));
  const proteinNearGoal = intake.protein >= target.protein * .95;
  const carbGap = gap.carbs >= Math.max(35, target.carbs * .25);
  const fatGap = gap.fat >= Math.max(15, target.fat * .25);
  const regularMeal = meal !== null && meal !== "snack";
  const needs: Macro[] = [];
  if (!proteinNearGoal && (likelyFinal || gap.protein >= thresholds.protein)) needs.push("protein");
  if (carbGap && (regularMeal || sustainedCardio || hunger === "hungry" || (loaded && largeDeficit))) needs.push("carbs");
  if (fatGap && (regularMeal || hunger === "hungry" || largeDeficit)) needs.push("fat");
  const state = { ...evidence, meal, remaining_kcal: remaining, projected_deficit_kcal: deficit ?? null,
    protein_near_goal: proteinNearGoal, sustained_cardio: sustainedCardio,
    macro_gaps: { protein: gap.protein, carbs: gap.carbs, fat: gap.fat } };
  if (likelyFinal && proteinNearGoal && !needs.length && !largeDeficit) {
    const line: AdviceLine = { code: "nutrition-covered", score: 12, finding_zh: "今日营养基本达标。",
      finding_en: "Today’s logged nutrition is close to your targets.",
      action_zh: hunger === "hungry" ? "如果还饿，可以正常加餐，按饥饿程度选份量。" : "无需特意安排加餐。如果之后饿了，可以正常加餐。",
      action_en: hunger === "hungry" ? "A normal snack is reasonable if you’re still hungry." : "An extra snack is optional if you feel hungry later." };
    return { evidence: state, state: "covered" as const, line, choice: null };
  }
  if (!meal || early || !needs.length || (meal === "snack" && hunger === "satisfied")) {
    return { evidence: state, state: "monitor" as const, line: null, choice: null };
  }
  const highFat = gap.fat < -5;
  const choice = foodChoice(rows, day, meal, needs, gap, remaining, loaded, highFat);
  const localeFinding = (en: boolean) => {
    const index = en ? 1 : 0;
    const amounts = needs.map((macro) => titles[macro][index] + " " + whole.format(gap[macro]) + " g").join(en ? ", " : "、");
    const deficit = en ? `Today's log is about ${amounts} short of your targets.` : `按今日已记摄入，还差约 ${amounts}。`;
    const longest = workouts.filter((workout) => hasRecoveryLoad({ ...workout, exercises: workout.exercises ?? [] }))
      .sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0))[0];
    const activity = longest && longest.minutes && needs.includes("carbs") ? (en ?
      ` After ${longest.minutes} min of ${translate("en", WORKOUT_LABELS[longest.kind])}, carbs are useful for recovery.` :
      `今天记录了 ${longest.minutes} 分钟${WORKOUT_LABELS[longest.kind]}，恢复时可优先补碳水。`) : "";
    return deficit + activity;
  };
  const localeAction = (en: boolean) => {
    const lang = en ? "en" : "zh";
    const label = translate(lang, MEAL_LABELS[meal]);
    const amount = remaining > 0 ? (en ? `Estimate: ${whole.format(remaining)} kcal left.` : `估算预算还余 ${whole.format(remaining)} kcal。`)
      : (en ? "The estimated budget is used. If you’re hungry or recovering from training, you can still eat a normal portion." :
        "估算预算已用完。要是还饿，或训练后需要恢复，可以按需要进食。");
    const overEstimate = remaining > 0 && choice && choice.total.kcal > remaining;
    const fit = overEstimate
      ? (en ? "This portion is above the remaining estimate. If you’re still hungry, adjust the portion to what you need."
        : "这份参考量超过剩余预算，仍饿的话可以按需要调整份量。")
      : "";
    const selection = choice?.foods.map((food) => `${translate(lang, food.name)} ${portionText(food, lang)}`).join(" + ");
    if (!choice || !selection) return { text: amount, highlight: "" };
    const contributions = needs.map((macro) => titles[macro][en ? 1 : 0] + " " + whole.format(choice.total[macro]) + " g").join(en ? ", " : "、");
    const option = en ? `For ${label.toLowerCase()}, try ${selection} (about ${whole.format(choice.total.kcal)} kcal, ${contributions}).`
      : `${label}可选 ${selection}（约 ${whole.format(choice.total.kcal)} kcal，含${contributions}）。`;
    return { text: [option, amount, fit].filter(Boolean).join(en ? " " : ""), highlight: selection };
  };
  const zh = localeAction(false), en = localeAction(true);
  const line: AdviceLine = { code: "nutrition", score: loaded && (needs.includes("carbs") || needs.includes("protein")) ? 94 :
    needs.includes("protein") && (gap.protein >= 25 || lowDays.protein >= 3) ? 88 :
      needs.some((macro) => lowDays[macro] >= 3) ? 78 : 73,
    finding_zh: localeFinding(false), finding_en: localeFinding(true),
    action_zh: zh.text, action_en: en.text, emphasis_zh: zh.highlight, emphasis_en: en.highlight };
  return { evidence: state, state: "suggested" as const, line, choice: choice && {
    portions: choice.foods.map((food) => ({ name: food.name, portion_zh: portionText(food, "zh"), portion_en: portionText(food, "en"),
      weight_basis: food.weightBasis ?? null, nutrition: foodTotals(food)!.total, bounds: foodTotals(food)!.bounds ?? null })),
    total: choice.total, from_history: choice.from_history }, };
}

const otherAdvice: Partial<Record<HealthSummary["priority"], AdviceLine>> = {
  "intake-review": { code: "intake-review", score: 91, finding_zh: "均重下降快于计划，同动作的可比工作组也多次回落。",
    finding_en: "Weight fell faster than planned and comparable sets repeatedly declined.",
    action_zh: "先核对近一周饮食和估算缺口，再决定是否调整目标。",
    action_en: "Check the past week's meal logs and estimated deficit before revisiting your target.",
    emphasis_zh: "核对近一周饮食和估算缺口", emphasis_en: "Check the past week's meal logs and estimated deficit" },
  "strength-down": { code: "strength-down", score: 67, finding_zh: "同一动作的可比工作组多次回落。",
    finding_en: "Comparable working sets declined more than once.",
    action_zh: "下一次沿用同一器械，记下负重和次数。", action_en: "Next time, use the same setup and record the load and reps.",
    emphasis_zh: "记下负重和次数", emphasis_en: "record the load and reps" },
  "weight-fast": { code: "weight-fast", score: 72, finding_zh: "近两段均重下降都快于你的目标。",
    finding_en: "Average weight fell faster than your goal in two comparisons.",
    action_zh: "核对饮食记录，并在相近条件下称重后再判断。", action_en: "Check the food logs and weigh under similar conditions before assessing the trend." },
  "confirm-food": { code: "confirm-food", score: 56, finding_zh: "有食物的份量或营养值待核对。",
    finding_en: "Some portions or nutrition values still need a check.",
    action_zh: "补上已有的包装数值或已知份量，便于更新建议。", action_en: "Add the available label values or known portions so the advice can update." },
};

const sleepScore: Partial<Record<ReturnType<typeof sleepQuality>["findings"][number], number>> =
  { "short-night": 92, "short-week": 90, vitals: 80, continuity: 87, "night-continuity": 84 };

// Homepage and Connector share this ranking. Historical views keep dated evidence without guessing a past next meal.
export function dailyHealthAdvice({ rows, profile, nights, day, today, now, steps, summary, quality, hunger, nutritionAvailable = true }: {
  rows: Row[]; profile: Profile; nights: Night[] | null; day: string; today: string; now: Date; steps?: StepIndex;
  summary?: HealthSummary; quality?: ReturnType<typeof sleepQuality> | null; hunger?: Hunger; nutritionAvailable?: boolean;
}) {
  const sleep = quality === undefined ? (nights ? sleepQuality(nights, profile, rows, day) : null) : quality;
  const filtered = rows.some((row) => !row.sample && row.payload && (row.kind === "food" || row.kind === "workout"))
    ? rows.filter((row) => !row.sample) : rows;
  const nutrition = nutritionAvailable && day === today
    ? nutritionAdvice(filtered, calendarStats(filtered, profile, shiftDay(day, -7), day, today, now, steps).days, day, now, hunger) : null;
  const loaded = recordsOf(filtered, "workout").some(({ payload }) =>
    payload.day === day && hasRecoveryLoad({ ...payload, exercises: payload.exercises ?? [] }));
  const sleepLines = sleep ? sleepGuidance(sleep, loaded, now) : [];
  const important: AdviceLine[] = sleepLines.filter((item) => item.actionable)
    .map((item) => ({ ...item, score: sleepScore[item.code] ?? 50 }));
  const priority = summary?.priority ?? (() => {
    const evidence = (window: 1 | 7 | 30) => healthSummary({ rows, profile, nights: nights ?? [], day, today, window, steps,
      sleepCurrent: Boolean(nights) });
    return focusHealth(evidence(1), evidence(7), evidence(30)).priority;
  })();
  const other = otherAdvice[priority];
  if (other) important.push(other);
  if (nutrition?.line) important.push(nutrition.line);
  const priorities = important.sort((a, b) => b.score - a.score).slice(0, 3);
  return { date: day, priorities, nutrition, sleep_evidence: sleepLines.filter((item) => !item.actionable),
    sleep_guidance: sleepLines };
}
