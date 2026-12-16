import { calendarStats, type CalendarDayStats } from "./calendar.ts";
import { hourLA, shiftDay } from "./dates.ts";
import { flexibleMeals } from "./flexible-meals.ts";
import { healthSummary, focusHealth, type HealthSummary } from "./health.ts";
import { mealFoodPool, mealPortions } from "./meal-plan.ts";
import { MEAL_LABELS, recordsOf, type FoodDraft, type Meal, type Nutrition, type Profile, type Row } from "./model.ts";
import { foodTotals, MACROS, number, portionText, proteinAdviceFloor, sum, whole, type Macro } from "./nutrition.ts";
import { sleepGuidance, sleepQuality } from "./sleep-quality.ts";
import { precedingMainStreak, trainingSessions } from "./training-load.ts";
import { translate } from "./locale.ts";
import type { Night } from "./sleep.ts";
import type { StepIndex } from "./steps.ts";

export type Hunger = "hungry" | "satisfied";
type AdviceCategory = "sleep" | "nutrition" | "recovery";
type AdviceLine = { category: AdviceCategory; code: string; score: number; finding_zh: string; finding_en: string;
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

// Chinese tips use grams; imperial labels from a package are converted for the suggestion only.
const IMPERIAL_GRAMS: Record<string, number> = { oz: 28.35, ounce: 28.35, ounces: 28.35, lb: 453.6, lbs: 453.6, pound: 453.6, pounds: 453.6 };
export function advicePortion(food: FoodDraft, lang: "zh" | "en") {
  const perUnit = IMPERIAL_GRAMS[food.unit.trim().toLowerCase()];
  if (lang === "zh" && perUnit) {
    const basis = portionText({ ...food, amount: 1, unit: "g", grams: null }, "zh").split(" · ").slice(1);
    return [`约 ${whole.format(food.grams ?? food.amount * perUnit)} g`, ...basis].join(" · ");
  }
  return portionText(food, lang);
}

// A protein tip should point to protein-dense food, not a pastry that happens to contain some.
function proteinShare(total: Nutrition) {
  return total.kcal > 0 ? total.protein * 4 / total.kcal : 0;
}

// Rank modest actual portions and pairs. Budget is a fit signal, never an instruction to skip food.
function foodChoice(rows: Row[], day: string, meal: Meal, needs: Macro[], gap: Nutrition, remaining: number,
  loaded: boolean, highFat: boolean) {
  const snack = meal === "snack";
  const cap = Math.min(remaining, snack ? (loaded ? 380 : 300) : 700);
  const foods = mealFoodPool(rows, day, 30, (spec) =>
    spec.category !== "补剂" || spec.name === "乳清蛋白粉" || /whey|protein powder|蛋白粉/i.test(spec.name ?? ""))
    .flatMap(({ food, frequency }) => {
      const basis = food.weightBasis ?? standardBasis[food.spec?.name ?? ""];
      if ((basis === "raw" && food.spec?.category === "蛋白质") ||
        (snack && food.spec?.category === "餐馆") || /^(食用油|油|oil|cooking oil)$/i.test(food.name)) return [];
      return mealPortions(food).map((entry) => ({ entry: { ...entry, weightBasis: basis }, frequency, total: foodTotals(entry)!.total }));
    }).filter(({ total }) => total.kcal >= 45 && total.kcal <= cap)
    .filter(({ total }) => !needs.includes("protein") || (needs.length === 1 ? proteinShare(total) >= .25
      : !(proteinShare(total) < .15 && total.fat * 9 > total.kcal * .4)))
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
    const score = hit + useful.length * .24 + familiar * .23 - Math.abs(total.kcal - ideal) / 650
      - (highFat ? total.fat * .035 : 0) - Math.max(0, parts.length - 1) * .12;
    if (!best || score > best.score) best = { foods: parts.map(({ entry }) => entry), total, score,
      from_history: parts.some(({ frequency }) => frequency > 0) };
  }
  return best;
}

// Use the same tolerance for current advice and completed-day summaries.
function nutritionReferences(intake: Nutrition, target: Nutrition) {
  const gap = { kcal: target.kcal - intake.kcal, protein: target.protein - intake.protein,
    carbs: target.carbs - intake.carbs, fat: target.fat - intake.fat };
  return { gap, proteinNearGoal: intake.protein >= proteinAdviceFloor(target.protein),
    carbGap: gap.carbs >= Math.max(35, target.carbs * .25), fatGap: gap.fat >= Math.max(15, target.fat * .25) };
}

function trainingThrough(rows: Row[], day: string) {
  return trainingSessions(recordsOf(rows, "workout").map(({ payload }) => payload).filter((workout) => workout.day <= day));
}

export function nutritionAdvice(rows: Row[], days: CalendarDayStats[], day: string, now: Date, hunger?: Hunger,
  sessions = trainingThrough(rows, day)) {
  const current = days.find((entry) => entry.day === day);
  const recorded = new Set(recordsOf(rows, "food").filter(({ payload }) => payload.day === day).map(({ payload }) => payload.meal));
  const workouts = recordsOf(rows, "workout").map(({ payload }) => payload).filter((workout) => workout.day === day);
  const loaded = sessions.recoveryDays.has(day);
  const comparable = days.filter((entry) => entry.day < day && entry.foodComplete && entry.nutritionTarget && entry.nutritionIntake);
  const lowDays = Object.fromEntries(MACROS.map((macro) => [macro, comparable.filter((entry) =>
    entry.nutritionTarget![macro] - entry.nutritionIntake![macro] >= thresholds[macro]).length]));
  const flexibleToday = flexibleMeals(rows, day).some((meal) => meal.day === day);
  const evidence = { flexible_today: flexibleToday, logged_meals: [...recorded], prior_complete_days: comparable.length, below_target_days: lowDays,
    loaded_training: loaded, workouts: workouts.map(({ kind, minutes }) => ({ kind, minutes: minutes ?? null })), hunger: hunger ?? null };
  const target = current?.nutritionTarget;
  const intake = current?.nutritionIntake;
  if (!intake || !target || current.uncomputedFood > 0) return { evidence, state: "insufficient" as const, line: null, choice: null };
  const { gap, proteinNearGoal, carbGap, fatGap } = nutritionReferences(intake, target);
  const remaining = gap.kcal;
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
  const finishedStrength = sessions.recovery.some(workout => workout.kind === "strength" && workout.day === day);
  const strengthCarbGap = finishedStrength && gap.carbs >= Math.max(50, target.carbs * .3);
  const regularMeal = meal !== null && meal !== "snack";
  const needs: Macro[] = [];
  if (!proteinNearGoal && gap.protein >= thresholds.protein) needs.push("protein");
  if (carbGap && (regularMeal || sustainedCardio || strengthCarbGap || hunger === "hungry" || (loaded && largeDeficit))) needs.push("carbs");
  if (fatGap && (regularMeal || hunger === "hungry" || largeDeficit)) needs.push("fat");
  const state = { ...evidence, meal, remaining_kcal: remaining, projected_deficit_kcal: deficit ?? null,
    protein_near_goal: proteinNearGoal, sustained_cardio: sustainedCardio,
    macro_gaps: { protein: gap.protein, carbs: gap.carbs, fat: gap.fat } };
  if (flexibleToday || remaining <= -150 || (meal === "snack" && remaining <= 0)) {
    const line: AdviceLine = { category: "nutrition", code: "nutrition-routine", score: 56,
      finding_zh: flexibleToday ? "今天记有放纵餐。" : "今天的估算预算已经用完。",
      finding_en: flexibleToday ? "You logged a flexible meal today." : "Today's estimated calorie budget is used.",
      action_zh: "接下来照常吃正餐，无需刻意补救。",
      action_en: "Keep your next regular meal as usual. No need to compensate." };
    return { evidence: state, state: "routine" as const, line, choice: null };
  }
  if ((likelyFinal || remaining <= 150) && proteinNearGoal && !carbGap && (!fatGap || (meal === "snack" && hunger !== "hungry")) && !largeDeficit) {
    const line: AdviceLine = { category: "nutrition", code: "nutrition-covered", score: 12, finding_zh: "今日营养基本达标。",
      finding_en: "Today’s nutrition is broadly on target.",
      action_zh: hunger === "hungry" ? "如果还饿，可以正常少量加餐。" : "无需特意安排加餐。如果之后饿了，可以少量加餐。",
      action_en: hunger === "hungry" ? "If you're still hungry, have a small snack." : "Skip the planned snack. Have a small one if you get hungry." };
    return { evidence: state, state: "covered" as const, line, choice: null };
  }
  if (!meal || early || !needs.length || (meal === "snack" && hunger === "satisfied")) {
    return { evidence: state, state: "monitor" as const, line: null, choice: null };
  }
  const highFat = gap.fat < -5;
  const choice = foodChoice(rows, day, meal, needs, gap, remaining, loaded, highFat);
  if (!choice) return { evidence: state, state: "monitor" as const, line: null, choice: null };
  const priorityMacro = needs[0];
  const forRecovery = priorityMacro === "carbs" && (finishedStrength || sustainedCardio);
  const localeFinding = (en: boolean) => {
    const index = en ? 1 : 0;
    const amount = whole.format(gap[priorityMacro]);
    const label = titles[priorityMacro][index];
    if (forRecovery) return en ? `About ${amount} g below your carb reference after training.` : `训练后，今日碳水距参考量约差 ${amount} g。`;
    return en ? `About ${amount} g below your ${label} ${priorityMacro === "protein" ? "goal" : "reference"}.`
      : `今日${label}距${priorityMacro === "protein" ? "目标" : "参考量"}约差 ${amount} g。`;
  };
  const localeAction = (en: boolean) => {
    const lang = en ? "en" : "zh";
    const label = translate(lang, MEAL_LABELS[meal]);
    const selection = choice.foods.map((food) => `${translate(lang, food.name)} ${advicePortion(food, lang)}`).join(" + ");
    const kcal = whole.format(choice.total.kcal);
    const grams = whole.format(choice.total[priorityMacro]);
    const macro = titles[priorityMacro][en ? 1 : 0];
    const text = en ? `For ${label.toLowerCase()}, try ${selection} (~${grams} g ${macro}, ${kcal} kcal).`
      : `${label}可选 ${selection}（约 ${grams} g ${macro}、${kcal} kcal）。`;
    return { text, highlight: selection };
  };
  const zh = localeAction(false), en = localeAction(true);
  const line: AdviceLine = { category: "nutrition", code: "nutrition", score: loaded && (needs.includes("carbs") || needs.includes("protein")) ? 94 :
    needs.includes("protein") && (gap.protein >= 25 || lowDays.protein >= 3) ? 88 :
      needs.some((macro) => lowDays[macro] >= 3) ? 78 : 73,
    finding_zh: localeFinding(false), finding_en: localeFinding(true),
    action_zh: zh.text, action_en: en.text, emphasis_zh: zh.highlight, emphasis_en: en.highlight };
  return { evidence: state, state: "suggested" as const, line, choice: {
    portions: choice.foods.map((food) => ({ name: food.name, portion_zh: advicePortion(food, "zh"), portion_en: advicePortion(food, "en"),
      weight_basis: food.weightBasis ?? null, nutrition: foodTotals(food)!.total, bounds: foodTotals(food)!.bounds ?? null })),
    total: choice.total, from_history: choice.from_history }, };
}

// Summarize an ended day from its own records, without creating a next-meal plan.
function historicalNutritionLine(stats: CalendarDayStats | undefined): AdviceLine | null {
  if (!stats?.nutritionIntake) return null;
  const { nutritionIntake: intake, nutritionTarget: target } = stats;
  if (!stats.foodComplete) return { category: "nutrition", code: "nutrition-history", score: 12,
    finding_zh: "当天饮食记录待核对。", finding_en: "This day’s food log is pending review.",
    action_zh: `已记录约 ${whole.format(intake.kcal)} kcal。`, action_en: `About ${whole.format(intake.kcal)} kcal logged.` };

  const gaps = target && nutritionReferences(intake, target);
  const deficit = stats.shortfall;
  const withinReferences = gaps && gaps.proteinNearGoal && !gaps.carbGap && !gaps.fatGap
    && gaps.gap.kcal > -150 && (deficit === null || deficit <= stats.deficitGoal.max + 150);
  const protein = target ? `${number.format(intake.protein)} / ${number.format(target.protein)} g` : `${number.format(intake.protein)} g`;
  const balance = deficit === null ? null : `${whole.format(Math.abs(deficit))} kcal`;
  const balanceZh = deficit === null ? "" : deficit === 0 ? "，估算热量收支持平" : `，估算热量${deficit > 0 ? "缺口" : "盈余"} ${balance}`;
  const balanceEn = deficit === null ? "" : deficit === 0 ? ", estimated calorie balance was even"
    : `, estimated ${balance} ${deficit > 0 ? "deficit" : "surplus"}`;
  return { category: "nutrition", code: "nutrition-history", score: 12,
    finding_zh: withinReferences ? "当天营养基本达标。" : "当天饮食概况",
    finding_en: withinReferences ? "Nutrition was broadly on target that day." : "Nutrition for this day",
    action_zh: `蛋白质 ${protein}${balanceZh}。`,
    action_en: `Protein ${protein}${balanceEn}.` };
}

const otherAdvice: Partial<Record<HealthSummary["priority"], AdviceLine>> = {
  "intake-review": { category: "nutrition", code: "intake-review", score: 91, finding_zh: "均重下降快于计划，同动作的可比工作组也多次回落。",
    finding_en: "Weight fell faster than planned and comparable sets repeatedly declined.",
    action_zh: "先核对近一周饮食和估算缺口，再决定是否调整目标。",
    action_en: "Check the past week's meal logs and estimated deficit before revisiting your target.",
    emphasis_zh: "核对近一周饮食和估算缺口", emphasis_en: "Check the past week's meal logs and estimated deficit" },
  "strength-down": { category: "recovery", code: "strength-down", score: 67, finding_zh: "同一动作的可比工作组多次回落。",
    finding_en: "Comparable working sets declined more than once.",
    action_zh: "下一次沿用同一器械，记下负重和次数。", action_en: "Next time, use the same setup and record the load and reps.",
    emphasis_zh: "记下负重和次数", emphasis_en: "record the load and reps" },
  "weight-fast": { category: "nutrition", code: "weight-fast", score: 72, finding_zh: "近两段均重下降都快于你的目标。",
    finding_en: "Average weight fell faster than your goal in two comparisons.",
    action_zh: "核对饮食记录，并在相近条件下称重后再判断。", action_en: "Check the food logs and weigh under similar conditions before assessing the trend." },
  "confirm-food": { category: "nutrition", code: "confirm-food", score: 56, finding_zh: "有食物的份量或营养值待核对。",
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
  const currentDay = day === today;
  const pastDay = day < today;
  const nutritionDays = nutritionAvailable && day <= today
    ? calendarStats(filtered, profile, currentDay ? shiftDay(day, -7) : day, day, today, now, steps).days : [];
  const sessions = trainingThrough(filtered, day);
  const nutrition = currentDay && nutritionDays.length ? nutritionAdvice(filtered, nutritionDays, day, now, hunger, sessions) : null;
  const nutritionLine = pastDay ? historicalNutritionLine(nutritionDays[0]) : nutrition?.line;
  const loaded = sessions.recoveryDays.has(day);
  const sleepLines = sleep ? sleepGuidance(sleep, loaded, now) : [];
  const important: AdviceLine[] = sleepLines.filter((item) => item.actionable)
    .map((item) => ({ ...item, category: item.code === "vitals" ? "recovery" : "sleep", score: sleepScore[item.code] ?? 50 }));
  const priority = summary?.priority ?? (() => {
    const evidence = (window: 1 | 7 | 30) => healthSummary({ rows, profile, nights: nights ?? [], day, today, window, steps,
      sleepCurrent: Boolean(nights) });
    return focusHealth(evidence(1), evidence(7), evidence(30)).priority;
  })();
  const other = otherAdvice[priority];
  if (other) important.push(other);
  if (nutritionLine) important.push(nutritionLine);
  if (currentDay || (pastDay && loaded)) {
    const mainDays = new Set([...sessions.mainDays].filter(date => sessions.recoveryDays.has(date)));
    const streak = precedingMainStreak(mainDays, mainDays.has(day) ? shiftDay(day, 1) : day);
    if (streak >= 3) {
      important.push({ category: "recovery", code: "strength-recovery", score: 83,
        finding_zh: `已连续 ${streak} 天完成主要力量训练。`, finding_en: `Main strength sessions on ${streak} consecutive days.`,
        action_zh: "下次训练可以减一组，或安排轻松活动。", action_en: "Try one fewer set next session, or take an easy recovery day." });
    } else if (currentDay && loaded && !sleep?.findings.includes("short-night")) {
      important.push({ category: "recovery", code: "post-workout", score: 10,
        finding_zh: "今天已记录训练。", finding_en: "You logged a workout today.",
        action_zh: "训练后先喝点水，下一餐按平时吃。", action_en: "Have some water after training and eat your next meal as usual." });
    }
  }
  const categories = new Set<AdviceCategory>();
  const priorities = important.sort((a, b) => b.score - a.score).filter(({ category }) => {
    if (categories.has(category)) return false;
    categories.add(category);
    return true;
  });
  return { date: day, priorities, nutrition, sleep_evidence: sleepLines.filter((item) => !item.actionable),
    sleep_guidance: sleepLines };
}
