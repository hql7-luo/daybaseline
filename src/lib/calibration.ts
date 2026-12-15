import { calendarStats } from "./calendar.ts";
import { dayIndex, shiftDay } from "./dates.ts";
import { activeCalibration, KCAL_PER_KG } from "./energy.ts";
import { eventsInRange } from "./health-events.ts";
import { type CalibrationWindow, type Profile, type Row } from "./model.ts";
import { effectiveSteps, validStepCount, type StepIndex } from "./steps.ts";
import { datedWeighIns } from "./trends.ts";
import { currentWeightTrend } from "./weight-trend.ts";

export type CalibrationReason = "food-coverage" | "weight-coverage" | "workout-coverage" | "invalid-estimate"
  | "cross-check" | "window-disagreement" | "food-representativeness" | "weight-variation" | "health-context" | "activity-shift";

const average = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;

// Estimate the window's average TDEE and the baseline that can receive separate workout calories.
export function calibrateTdee(rows: Row[], profile: Profile, today: string, days: CalibrationWindow, sample = false, steps?: StepIndex) {
  const end = shiftDay(today, -1);
  const start = shiftDay(today, -days);
  const selected = rows.filter((row) => Boolean(row.sample) === sample);
  const calendar = calendarStats(selected, profile, start, end, today, undefined, steps);
  // Preserve the calibration evidence standard. Smart days are available for review only.
  const complete = calendar.days.filter(({ foodCompletion }) => foodCompletion === "manual");
  const smartDays = calendar.days.filter(({ foodCompletion }) => foodCompletion === "smart").map(({ day }) => day);
  const smartFoodDays = smartDays.length;
  const weights = datedWeighIns(selected).filter(({ day }) => day >= start && day <= end);
  const requiredFoodDays = Math.ceil(days * 0.8);
  const requiredWeightDays = days === 14 ? 6 : 10;
  const averageIntake = complete.length ? average(complete.map(({ kcal }) => kcal!)) : null;
  const uncertainFoodDays = complete.filter(({ kcal, uncertainKcal }) => kcal && uncertainKcal >= kcal / 2).length;
  const intakeRangeOffsets = complete.length ? {
    low: average(complete.map(({ kcalLowOffset }) => kcalLowOffset)),
    high: average(complete.map(({ kcalHighOffset }) => kcalHighOffset)),
  } : null;
  const weightTrend = currentWeightTrend(weights, end, days);
  const foodRepresentative = [0, 1].every((half) => {
    const slice = calendar.days.slice(half * days / 2, (half + 1) * days / 2);
    return slice.filter(({ foodCompletion }) => foodCompletion === "manual").length >= Math.ceil(slice.length * .7);
  });
  const weekend = calendar.days.filter(({ day }) => [0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay()));
  const hasWeekendCoverage = weekend.filter(({ foodCompletion }) => foodCompletion === "manual").length >= Math.ceil(weekend.length * .65);
  const weightChangeKgPerWeek = weightTrend.kgPerWeek;
  const anomaly = weightChangeKgPerWeek === null ? null : { elevated: weightTrend.confidence === "limited",
    outlying: weightTrend.outlying, recent: weightTrend.recentOutlier };
  const missingTrainingDays = calendar.days.filter(({ energy }) => (energy?.unestimatedWorkouts ?? 0) > 0).length;
  const averageTraining = average(calendar.days.map(({ energy }) => energy!.loggedTraining));

  // Only separate walking when the entire window has final observations, including recorded zeros.
  const completeStepDays = calendar.days.filter(({ day }) => {
    const step = steps?.get(day);
    return step?.is_final && validStepCount(effectiveSteps(step));
  }).length;
  const unseparatedStepDays = calendar.days.filter(({ energy }) => energy?.walkingEstimate.kcal == null).length;
  const walkingAdjustment = completeStepDays === days && unseparatedStepDays === 0 ? Math.round(average(
    calendar.days.map(({ energy }) => energy!.walkingEstimate.kcal!))) : undefined;

  const result = { days, start, end, completeFoodDays: complete.length, smartFoodDays, smartDays, requiredFoodDays, averageIntake, uncertainFoodDays, intakeRangeOffsets,
    weightDays: weights.length, requiredWeightDays, weightChangeKgPerWeek, weightTrend, averageTraining, missingTrainingDays, completeStepDays, unseparatedStepDays, walkingAdjustment,
    foodRepresentative: foodRepresentative && hasWeekendCoverage, anomaly,
    estimatedTdee: null as number | null, suggestion: null as { tdee: number; baseline: number; walkingAdjustment?: number } | null,
    reason: null as CalibrationReason | null };
  if (averageIntake === null || complete.length < requiredFoodDays) return { ...result, reason: "food-coverage" as const };
  if (weightChangeKgPerWeek === null) return { ...result, reason: "weight-coverage" as const };
  const tdee = Math.round(averageIntake - weightChangeKgPerWeek / 7 * KCAL_PER_KG);
  if (!Number.isFinite(tdee) || tdee <= 0) return { ...result, reason: "invalid-estimate" as const };
  if (missingTrainingDays > 0) return { ...result, estimatedTdee: tdee, reason: "workout-coverage" as const };
  const baseline = Math.round(tdee - averageTraining - (walkingAdjustment ?? 0));
  if (baseline <= 0) return { ...result, estimatedTdee: tdee, reason: "invalid-estimate" as const };
  return { ...result, estimatedTdee: tdee, suggestion: walkingAdjustment === undefined ? { tdee, baseline } : { tdee, baseline, walkingAdjustment } };
}

function contextDays(rows: Row[], start: string, end: string) {
  const events = eventsInRange(rows, start, end).filter(({ payload }) => ["illness", "travel", "schedule"].includes(payload.category));
  const eventDays = new Set<string>();
  for (const { payload } of events) {
    for (let day = payload.start > start ? payload.start : start; day <= payload.end && day <= end; day = shiftDay(day, 1)) eventDays.add(day);
  }
  return { days: eventDays.size, types: [...new Set(events.map(({ payload }) => payload.category))] };
}

// Compare the first completed window after a prior confirmation with the trend actually recorded.
function previousPrediction(rows: Row[], profile: Profile, today: string, steps?: StepIndex) {
  const history = profile.energyCalibrations ?? [];
  const earliestEnd = shiftDay(today, -14);
  const entry = [...history].reverse().find(({ fromDay, formula }) => !formula && fromDay <= earliestEnd);
  if (!entry || activeCalibration(profile, entry.fromDay) !== entry) return null;
  const end = shiftDay(entry.fromDay, 13);
  if (history.some(({ fromDay }) => fromDay > entry.fromDay && fromDay <= end)) return null;
  const observed = datedWeighIns(rows).filter(({ day }) => day >= entry.fromDay && day <= end);
  const weeklyChange = currentWeightTrend(observed, end, 14).kgPerWeek;
  if (weeklyChange === null) return null;
  const days = calendarStats(rows, profile, entry.fromDay, end, today, undefined, steps).days;
  const reliable = days.flatMap(({ shortfall, energy }) => shortfall === null || energy?.unestimatedWorkouts ? [] : [shortfall]);
  if (reliable.length < 12) return null;
  const predicted = -average(reliable) * 7 / KCAL_PER_KG;
  return { from: entry.fromDay, days: reliable.length, predicted, observed: weeklyChange, error: predicted - weeklyChange };
}

export function reviewTdeeCalibrations(rows: Row[], profile: Profile, today: string, sample = false, steps?: StepIndex) {
  const selected = rows.filter((row) => Boolean(row.sample) === sample);
  const raw = ([14, 30] as const).map((days) => calibrateTdee(selected, profile, today, days, sample, steps));
  const [short, long] = raw;
  const gap = short.estimatedTdee === null || long.estimatedTdee === null ? null : Math.abs(short.estimatedTdee - long.estimatedTdee);
  const baselineGap = short.suggestion && long.suggestion
    ? Math.abs(short.suggestion.tdee - short.averageTraining - long.suggestion.tdee + long.averageTraining) : null;
  const priorTraining = (long.averageTraining * 30 - short.averageTraining * 14) / 16;
  const trainingChange = Math.round(short.averageTraining - priorTraining);
  const stepsBetween = (start: string, end: string) => {
    const values: number[] = [];
    for (let day = start; day <= end; day = shiftDay(day, 1)) {
      const row = steps?.get(day);
      if (row?.is_final && validStepCount(effectiveSteps(row))) values.push(effectiveSteps(row));
    }
    const expected = dayIndex(end) - dayIndex(start) + 1;
    return values.length >= Math.ceil(expected * .7) ? average(values) : null;
  };
  const earlierSteps = stepsBetween(long.start, shiftDay(short.start, -1));
  const recentSteps = stepsBetween(short.start, short.end);
  const stepChange = earlierSteps === null || recentSteps === null ? null : Math.round(recentSteps - earlierSteps);
  const activityShift = Math.abs(trainingChange) >= 120 || (stepChange !== null && Math.abs(stepChange) >= 2500
    && Math.abs(stepChange) >= earlierSteps! * .35);
  const events = contextDays(selected, long.start, long.end);
  const active = activeCalibration(profile, today);
  const historyCheck = previousPrediction(selected, profile, today, steps);
  const disagreement = gap !== null && gap > 200 || baselineGap !== null && baselineGap > 200;
  return raw.map((result): CalibrationResult => {
    const other = result.days === 14 ? long : short;
    const reason: CalibrationReason | null = result.reason ?? (
      result.anomaly?.elevated || other.anomaly?.elevated ? "weight-variation"
        : !result.foodRepresentative || (other.suggestion && !other.foodRepresentative) ? "food-representativeness"
          : events.days >= 4 ? "health-context" : !other.suggestion ? "cross-check"
            : disagreement ? "window-disagreement" : activityShift ? "activity-shift" : null);
    const sameWalkingBasis = result.walkingAdjustment !== undefined && other.walkingAdjustment !== undefined;
    const proposed = result.suggestion;
    let suggestion = null;
    let limited = false;
    if (!reason && proposed) {
      const walkingAdjustment = sameWalkingBasis ? result.walkingAdjustment : undefined;
      const baseline = Math.round(proposed.tdee - result.averageTraining - (walkingAdjustment ?? 0));
      const priorOnSameBasis = active ? active.baseline + (active.walkingAdjustment ?? 0) - (walkingAdjustment ?? 0) : null;
      const move = priorOnSameBasis === null ? 0 : baseline - priorOnSameBasis;
      const limit = priorOnSameBasis === null ? 0 : Math.min(200, Math.round(priorOnSameBasis * .08));
      const correction = priorOnSameBasis === null ? 0 : move - Math.max(-limit, Math.min(limit, move));
      limited = correction !== 0;
      suggestion = { baseline: baseline - correction, tdee: proposed.tdee - correction,
        ...(walkingAdjustment === undefined ? {} : { walkingAdjustment }) };
    }
    const confidence = reason ? "low" : events.days || result.completeFoodDays < result.days * .9
      || result.anomaly?.outlying || result.uncertainFoodDays >= result.completeFoodDays / 2 ||
      (result.intakeRangeOffsets ? result.intakeRangeOffsets.high - result.intakeRangeOffsets.low >= 150 : false) || (gap ?? 0) > 100 || Math.abs(historyCheck?.error ?? 0) > .25 ? "moderate" : "supported";
    return { ...result, walkingAdjustment: sameWalkingBasis ? result.walkingAdjustment : undefined,
      reason, suggestion, review: { confidence, gap, trainingChange, stepChange, events, historyCheck, limited } };
  });
}

export type CalibrationResult = Omit<ReturnType<typeof calibrateTdee>, "reason" | "suggestion"> & {
  reason: CalibrationReason | null;
  suggestion: { baseline: number; tdee: number; walkingAdjustment?: number } | null;
  review?: { confidence: "low" | "moderate" | "supported"; gap: number | null; trainingChange: number; stepChange: number | null;
    events: ReturnType<typeof contextDays>; historyCheck: ReturnType<typeof previousPrediction>; limited: boolean };
};
