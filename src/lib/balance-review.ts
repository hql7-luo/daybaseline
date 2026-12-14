import type { CalendarDayStats } from "./calendar.ts";
import { shiftDay } from "./dates.ts";
import { deficitAverageStatus } from "./energy.ts";
import { median, type FoodReviewReason } from "./food-completeness.ts";

// These are display screening thresholds. The user's target and TDEE calibration
// continue to use the journal's original calculations and confirmation fields.
const LARGE_DEFICIT = 1_000;
const MATERIAL_INCREASE = 350;
export const BALANCE_LOOKBACK_DAYS = 7;

type Reason = FoodReviewReason | "no-food" | "missing-burn" | "missing-workout" | "incomplete" | "sparse-meals" | "uncertain" | "deficit-jump";
export type BalanceReview =
  | { status: "manual" | "smart"; reason: null; comparable: true }
  | { status: "provisional" | "insufficient"; reason: Reason; comparable: false }
  | { status: "ongoing"; reason: null; comparable: false };

function flag(reason: Reason, available = true): BalanceReview {
  return { status: available ? "provisional" : "insufficient", reason, comparable: false };
}

// calendarStats has already assessed habitual meals, portion ranges and coverage.
// Use its full balance (including eligible walking), even on manually marked days.
function screen(day: CalendarDayStats): BalanceReview {
  const { kcal, estimatedBalance: deficit, energy, foodAssessment, kcalLowOffset, kcalHighOffset } = day;
  if (day.uncomputedFood || foodAssessment.reason === "missing-nutrition") {
    return flag("missing-nutrition", deficit !== null && Number.isFinite(deficit));
  }
  if (day.foodCompletion === "unrecorded" || kcal === null || !Number.isFinite(kcal)) return flag("no-food", false);
  if (!energy || deficit === null || !Number.isFinite(deficit)) return flag("missing-burn", false);
  if (energy.unestimatedWorkouts) return flag("missing-workout");
  if (energy.walkingEstimate.reason === "partial") return flag("missing-burn");
  if (foodAssessment.reason) return flag(foodAssessment.reason);
  if (kcal <= 0) return flag("low-intake");
  if (deficit > LARGE_DEFICIT) return flag("large-deficit");
  if (day.foodManualReview) return flag("incomplete");
  // Match the meal coverage used to build a normal day in assessFoodDay.
  // A single large meal or a snack alone cannot establish complete coverage.
  if (!day.foodMarked && foodAssessment.mealKcal.filter(value => value >= 150).length < 2) return flag("sparse-meals");
  // Apply the same evidence checks as historicalEnergyStats at the day level.
  const unbounded = day.uncertainKcal >= kcal / 2 && !kcalLowOffset && !kcalHighOffset;
  const verdict = (offset: number) => deficitAverageStatus(deficit - offset, 1, 1, day.deficitGoal);
  if (unbounded || verdict(kcalHighOffset) !== verdict(kcalLowOffset)) return flag("uncertain");
  // This independent label never marks food complete or grants calibration credit.
  return { status: day.foodCompletion === "manual" ? "manual" : "smart", reason: null, comparable: true };
}

export function reviewBalance(record: CalendarDayStats | undefined, today: string,
  history: readonly CalendarDayStats[] = []): BalanceReview {
  if (!record || record.day > today) return flag("no-food", false);
  if (record.day === today) return { status: "ongoing", reason: null, comparable: false };
  const review = screen(record);
  const deficit = record.estimatedBalance;
  if (!review.comparable || deficit === null || deficit < MATERIAL_INCREASE) return review;

  // Compare only to earlier usable dates, irrespective of the order of the input.
  // A previous surplus does not increase the apparent size of a new deficit.
  const since = shiftDay(record.day, -BALANCE_LOOKBACK_DAYS);
  const previous = history.flatMap(prior =>
    prior.day >= since && prior.day < record.day && prior.estimatedBalance !== null && screen(prior).comparable
      ? [Math.max(0, prior.estimatedBalance)] : []);
  if (previous.length >= 3 && deficit - median(previous) >= MATERIAL_INCREASE) return flag("deficit-jump");
  return review;
}

// Filter display confidence only. Never reclassify a food log or feed a
// dashboard review back into calibration, burn estimates or historical targets.
export function reviewPeriod<T extends {start:string; end:string; window:number; goalStatus:string}>(
  period:T, reviews:ReadonlyMap<string, BalanceReview>,
) {
  let checkedDays = 0, autoChecked = 0;
  for (const [day, review] of reviews) {
    if (day < period.start || day > period.end || !review.comparable) continue;
    checkedDays++;
    if (review.status === "smart") autoChecked++;
  }
  const provisional = checkedDays < period.window && period.goalStatus !== "insufficient";
  return { ...period, checkedDays, autoChecked, goalStatus: provisional ? "provisional" as const : period.goalStatus };
}
