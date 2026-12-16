import { analyticsRows } from "./analytics.ts";
import { calorieBalance, calendarStats } from "./calendar.ts";
import { dayIndex, shiftDay, weekStart } from "./dates.ts";
import { deficitGoal } from "./energy.ts";
import { recordsOf, type Change, type FlexibleMealScene, type FlexibleMealSource, type Meal, type Profile, type Row } from "./model.ts";
import { foodTotals, nutritionEvidence } from "./nutrition.ts";
import type { Night } from "./sleep.ts";
import type { StepIndex } from "./steps.ts";
import { datedWeighIns } from "./trends.ts";
import { analyzeWeight } from "./weight-analysis.ts";

export const flexibleMealId = (day: string, meal: Meal) => day + "-" + meal;

// Food records stay the source of truth even when a tagged meal is edited or moved.
export function flexibleMeals(rows: Row[], through: string) {
  const groups = new Map<string, ReturnType<typeof recordsOf<"food">>>();
  for (const food of recordsOf(rows, "food")) {
    const id = flexibleMealId(food.payload.day, food.payload.meal);
    const group = groups.get(id) ?? [];
    group.push(food);
    groups.set(id, group);
  }
  return recordsOf(rows, "flexible_meal").flatMap((tag) => {
    const { day, meal, foodIds, marked } = tag.payload;
    const foods = groups.get(tag.id);
    if (marked === false || day > through || tag.id !== flexibleMealId(day, meal) || !foods?.some(({ id }) => foodIds.includes(id))) return [];
    const totals = foods.map(({ payload }) => foodTotals(payload));
    const known = totals.filter((total) => total !== null);
    return [{
      ...tag.payload, source: tag.payload.source ?? "manual", id: tag.id, revision: tag.revision,
      foods: foods.map(({ payload }) => payload.name).filter(Boolean),
      kcal: known.length ? known.reduce((total, item) => total + item.total.kcal, 0) : null,
      estimated: foods.some(({ payload }) => nutritionEvidence(payload).uncertain),
      incomplete: known.length !== foods.length,
    }];
  }).sort((a, b) => b.day.localeCompare(a.day) || b.id.localeCompare(a.id));
}

// A tag can be saved only against an existing date and meal slot.
export function flexibleMealChange(rows: Row[], day: string, meal: Meal, marked: boolean, note?: string, scene?: FlexibleMealScene, source?: FlexibleMealSource): Change<"flexible_meal">[] {
  const id = flexibleMealId(day, meal);
  const previous = recordsOf(rows, "flexible_meal").find((row) => row.id === id);
  if (!marked) {
    if (!previous || previous.payload.marked === false) return [];
    return [{ kind: "flexible_meal", id, sample: previous.sample, payload: { ...previous.payload, marked: false, note: "" } }];
  }
  const foods = recordsOf(rows, "food").filter(({ payload }) => payload.day === day && payload.meal === meal);
  if (!foods.length) return [];
  const foodIds = foods.map((food) => food.id).sort();
  const active = previous?.payload.marked === false ? undefined : previous?.payload;
  const nextNote = note?.trim().slice(0, 500) ?? active?.note ?? "";
  const savedSource = source ?? active?.source ?? "manual";
  const savedScene = scene ?? previous?.payload.scene;
  if (active && active.note === nextNote && active.scene === savedScene && (active.source ?? "manual") === savedSource && JSON.stringify(active.foodIds) === JSON.stringify(foodIds)) return [];
  return [{ kind: "flexible_meal", id, payload: { day, meal, foodIds, note: nextNote, ...(savedSource === "automatic" ? { source: savedSource, ...(active?.evidence ? { evidence: active.evidence } : {}) } : {}), ...(savedScene ? { scene: savedScene } : {}) }, sample: foods.every(({ sample }) => sample) }];
}

// Use the same primary marker and label on every view of a meal date.
export function flexibleMarker(meals: ReturnType<typeof flexibleMeals>) {
  return meals.some(({ source }) => source === "manual") ? "manual" as const : meals.length ? "automatic" as const : undefined;
}

export const mealSceneCopy: Record<FlexibleMealScene, readonly [string, string]> = {
  occasion: ["庆祝或特殊场合", "occasion or celebration"],
  social_meal: ["聚餐或外出用餐", "social meal or eating out"],
  planned_treat: ["计划享受的一餐", "planned treat"],
  post_strength: ["力量训练后", "after strength training"],
  post_basketball: ["篮球后", "after basketball"],
};

export function flexibleMarkerReason(meal: ReturnType<typeof flexibleMeals>[number], en: boolean) {
  if (meal.source === "manual") return en ? "Manually confirmed" : "人工确认";
  const scene = meal.scene && mealSceneCopy[meal.scene][en ? 1 : 0];
  const evidence = meal.evidence;
  if (evidence) {
    const difference = evidence.mealKcal - evidence.usualKcal;
    const labels: Record<string, [string, string]> = {
      estimated_nutrition: ["部分热量为估算", "some nutrition values are estimated"],
      more_dishes: ["餐食种类较多", "more dishes than usual"],
      composition: ["餐食组成偏离平时", "meal composition differs from usual"],
      above_target: ["全天摄入超过目标", "logged intake above target"],
      large_daily_share: ["占当天摄入较多", "large share of logged intake"],
      personal_reference: ["达到个人参考值", "reached personal meal reference"],
      similar_confirmed: ["与曾确认的餐食相似", "similar to a previously confirmed meal"],
    };
    const reasons = [
      en ? `${difference} kcal above usual` : `比平时同餐次高 ${difference} kcal`,
      evidence.exerciseAllowanceKcal > 0 ? en ? `allows ${evidence.exerciseAllowanceKcal} kcal for activity` :
        `已考虑 ${evidence.exerciseAllowanceKcal} kcal 运动补给` : null,
      evidence.balanceKcal === null ? null : en ? `full-day estimated balance ${Math.round(evidence.balanceKcal)} kcal` :
        evidence.balanceKcal > 0 ? `全天估算盈余 ${evidence.balanceKcal} kcal`
        : evidence.balanceKcal < 0 ? `全天估算缺口 ${-evidence.balanceKcal} kcal` : "全天估算收支持平",
      scene,
      // The full-day balance already says whether intake ran over, so skip the matching signal.
      ...evidence.signals.flatMap((signal) => labels[signal] && !(signal === "above_target" && evidence.balanceKcal !== null)
        ? [labels[signal][en ? 1 : 0]] : []),
    ];
    return [en ? "Automatically suggested" : "自动识别", ...reasons.filter(Boolean)].join(" · ");
  }
  return en ? `Automatically suggested · ${scene ? scene + " · " : ""}meal size and logged dietary context` :
    `自动识别 · ${scene ? scene + " · " : ""}份量及已记录饮食有明显变化`;
}

export function flexibleMealOverview(rows: Row[], today: string, meals = flexibleMeals(rows, today)) {
  const latest = meals[0] ?? null;
  return { latest, daysSince: latest ? dayIndex(today) - dayIndex(latest.day) : null, recent: meals.slice(0, 5),
    tagDays: [...new Set(meals.map(({ day }) => day))].map((day) => ({ day })),
    thisWeek: meals.filter(({ day }) => day >= weekStart(today)).length,
    last30: meals.filter(({ day }) => day >= shiftDay(today, -29)).length };
}

export const flexiblePlanCopy = {
  reference_only: ["记录还不足，先按设定频率作参考。", "Use your selected frequency while more data are recorded."],
  flexible: ["近期记录足够，按自己的用餐安排选择日期即可。", "Recent records support planning around your own schedule."],
  recovery: ["近期恢复偏弱，优先保证正常饮食与休息，按方便的日期安排。", "Keep meals and rest regular while recovery is limited. Choose a date that works for you."],
  review: ["近期趋势或放纵餐频率有变化，可以先回顾饮食记录，再按自己的安排决定。", "Review recent logs and meal frequency, then plan around your schedule."],
} as const;

// The optional schedule is independent of the recorded meal tags.
export function flexibleMealPlan(overview: ReturnType<typeof flexibleMealOverview>, day: string,
  weeklyFrequency: Profile["flexibleMealsPerWeek"], advice?: ReturnType<typeof flexibleAdvice>) {
  const enabled = typeof weeklyFrequency === "number" && Number.isInteger(weeklyFrequency) && weeklyFrequency >= 1 && weeklyFrequency <= 7;
  const intervalDays = enabled ? Math.round(7 / weeklyFrequency) : null;
  const referenceDate = overview.latest && intervalDays !== null ? shiftDay(overview.latest.day, intervalDays) : null;
  const context = enabled ? advice?.planning : null;
  let code: keyof typeof flexiblePlanCopy = "reference_only";
  if (context && enabled) {
    code = context.recovery ? "recovery" : context.weight === "slow" || context.weight === "plateau" ||
      context.short >= 0 || context.long >= 0 || overview.last30 > Math.ceil(30 * weeklyFrequency / 7) ? "review" : "flexible";
  }
  return { referenceDate, intervalDays, referenceReached: referenceDate ? day >= referenceDate : null,
    code, basis: context ? "logged_context" as const : "interval_only" as const };
}

export type BalanceRange = "week" | "7" | "30";
export function balanceDates(range: BalanceRange, today: string, focus = today) {
  if (range !== "week") return { start: shiftDay(today, 1 - Number(range)), end: today };
  const start = weekStart(focus);
  return { start, end: shiftDay(start, 6) };
}

function signed(value: number | null) {
  return value === null ? null : value === 0 ? 0 : -value;
}

// One sign convention for the chart and Connector. Today is visible without entering historical totals.
export function flexibleBalance(rows: Row[], profile: Profile, start: string, end: string, today: string, steps?: StepIndex,
  tags: readonly { day: string }[] = flexibleMeals(rows, today)) {
  const stats = calendarStats(rows, profile, start, end, today, undefined, steps);
  const tagDays = new Set(tags.map(({ day }) => day));
  const days = stats.days.map((day) => {
    const balance = calorieBalance(day);
    const kcal = balance.plotted;
    const status = day.day > today ? "future" : day.day === today ? "live" :
      day.shortfall !== null ? "confirmed_log" : kcal === null ? "missing" : "estimate";
    return { day: day.day, status, kcal, intake: day.kcal, burn: balance.fullDayBurn, liveBalance: balance.live,
      flexible: tagDays.has(day.day), foodComplete: day.foodComplete, foodCompletion: day.foodCompletion, workoutGaps: day.energy?.unestimatedWorkouts ?? 0 } as const;
  });
  const total = signed(stats.estimatedShortfall);
  const confirmed = signed(stats.shortfall);
  const goal = deficitGoal(profile);
  const target = (count: number) => ({ min: -goal.max * count, max: -goal.min * count });
  const comparableTarget = target(stats.comparable);
  // Positive distance means less deficit than planned. A negative value means more deficit.
  const targetDifference = confirmed === null ? null : confirmed > comparableTarget.max ? confirmed - comparableTarget.max :
    confirmed < comparableTarget.min ? confirmed - comparableTarget.min : 0;
  return { start, end, days, total, average: total === null ? null : total / stats.estimated,
    confirmed, targetDifference, target: target(days.length), comparableTarget: stats.comparable ? comparableTarget : null,
    recorded: stats.recorded, elapsed: stats.elapsed, past: stats.historicalElapsed, estimated: stats.estimated,
    confirmedDays: stats.comparable,
    manualDays: stats.days.filter(({ shortfall, foodCompletion }) => shortfall !== null && foodCompletion === "manual").length,
    smartDays: stats.days.filter(({ shortfall, foodCompletion }) => shortfall !== null && foodCompletion === "smart").length,
    partial: stats.estimated - stats.comparable };
}

export const flexibleAdviceCopy = {
  insufficient: ["饮食或消耗记录还不足，暂时无法判断整体热量平衡。下一餐按平常安排即可。",
    "There is too little food or burn data to assess the overall balance. Keep your next meal on your usual routine."],
  maintain: ["已有足够记录的最近 7 天整体仍为热量缺口。下一餐恢复平常饮食即可。",
    "The recorded past week still shows a calorie deficit. Return to your usual routine at the next meal."],
  reset_routine: ["近期热量盈余偏多，体重下降也慢于计划。检查份量和记录，恢复平常饮食即可。",
    "Recent surpluses and a slower weight trend suggest reviewing portions and logs, then returning to your usual routine."],
  recovery: ["近期缺口大于你设定的范围，训练表现或睡眠也提示恢复不足。优先保证营养和休息。",
    "The recent deficit exceeds your target range and training or sleep suggests limited recovery. Prioritize food and rest."],
  fluctuation: ["放纵餐后的短期体重变化可能与水分、糖原、钠摄入和胃肠内容物有关。继续观察体重趋势。",
    "A short-term change after a flexible meal can reflect water, glycogen, sodium or digestive contents. Follow the weight trend."],
  usual: ["接下来按平常的饮食和训练安排，继续看多周趋势。",
    "Keep your usual eating and training routine and follow the trend over several weeks."],
} as const;

// Advice is read-only and requires adequately covered completed days.
export function flexibleAdvice(rows: Row[], profile: Profile, today: string, nights: Night[], sleepCurrent: boolean, steps?: StepIndex,
  lastTaggedMeal?: { day: string } | null) {
  const source = analyticsRows(rows);
  const end = shiftDay(today, -1);
  const recent = flexibleBalance(source, profile, shiftDay(end, -6), end, today, steps, []);
  const longer = flexibleBalance(source, profile, shiftDay(end, -29), end, today, steps, []);
  const latest = lastTaggedMeal === undefined ? flexibleMealOverview(source, today).latest : lastTaggedMeal;
  const weights = datedWeighIns(source).filter(({ day }) => day <= today);
  const after = weights.at(-1);
  const before = latest && weights.findLast(({ day }) => day < latest.day && day >= shiftDay(latest.day, -7));
  const fluctuation = Boolean(latest && latest.day >= shiftDay(today, -3) && before && after && after.day > latest.day && after.kg > before.kg);
  const evidence = { confirmed_7_days: recent.confirmedDays, confirmed_30_days: longer.confirmedDays };
  type Planning = { short: number; long: number; weight: ReturnType<typeof analyzeWeight>["status"]; recovery: boolean };
  const result = (code: keyof typeof flexibleAdviceCopy, planning: Planning | null = null) => ({ code, fluctuation, evidence, planning });
  if (recent.confirmedDays < 5 || recent.confirmed === null) return result("insufficient");
  const trend = analyzeWeight(source, profile, today, nights, false, sleepCurrent, steps);
  const hasRecoveryContext = sleepCurrent && nights.some(({ day }) => day >= shiftDay(today, -6) && day <= today) ||
    recordsOf(source, "workout").some(({ payload }) => payload.day >= shiftDay(today, -6) && payload.day <= today);
  const planning = hasRecoveryContext && longer.confirmedDays >= 20 && longer.confirmed !== null && trend.loss !== null
    ? { short: recent.confirmed, long: longer.confirmed, weight: trend.status,
      recovery: trend.evidence.weaker || trend.evidence.poorSleep } : null;
  const goal = deficitGoal(profile);
  const largerDeficit = recent.confirmed / recent.confirmedDays < -goal.max ||
    (longer.confirmedDays >= 20 && longer.confirmed !== null && longer.confirmed / longer.confirmedDays < -goal.max);
  if (largerDeficit && (trend.evidence.weaker || trend.evidence.poorSleep)) return result("recovery", planning);
  const consistentSurplus = recent.confirmed > 0 && recent.days.filter(({ kcal, status }) => status === "confirmed_log" && (kcal ?? 0) > 0).length >= 2;
  if (consistentSurplus && longer.confirmedDays >= 20 && (trend.status === "slow" || trend.status === "plateau")) return result("reset_routine", planning);
  if (latest && latest.day >= shiftDay(today, -7) && recent.confirmed < 0) return result("maintain", planning);
  return result("usual", planning);
}
