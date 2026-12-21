import { WORKOUT_MEASUREMENT_LIMITS, type Profile, type Workout } from "./model.ts";
import { effectiveSteps, validStepCount, type StepDay } from "./steps.ts";

// The daily baseline is resting energy × 1.2, which leaves room for only basal movement.
// Tudor-Locke's step bands call fewer than 2,500 steps a day "basal activity", so steps above it add energy.
export const BASAL_STEPS = 2_500;
// Long hiking or travel days still count. Beyond this, a daily total is more likely a sync or entry error.
export const MAX_COUNTED_STEPS = 40_000;
// ACSM level walking: net VO2 0.1 mL/kg/m, about 5 kcal per litre of oxygen, so 0.5 kcal/kg/km above rest.
const NET_KCAL_PER_KG_KM = 0.5;
// Common pedometer guidance: walking step length ≈ 41.5% of height for men and 41.3% for women.
const STEP_LENGTH_SHARE = { male: 0.415, female: 0.413 } as const;
const FALLBACK_STEP_METRES = 0.7;
// Assumed steps a device records per logged minute. These are product approximations, kept moderate.
const SESSION_STEPS_PER_MINUTE: Record<string, number> = {
  walking: 110, treadmill: 110, incline: 100, running: 160, basketball: 110, strength: 30, cycling: 20, other: 100,
};
// A strength session without a duration still reserves the steps of an hour in the gym.
const UNTIMED_STRENGTH_MINUTES = 60;

export type WalkingDetail = {
  steps: number;
  sessionSteps: number;
  walkingSteps: number;
  countedSteps: number;
  stepMetres: number;
  kcalPer1000: number;
  capped: boolean;
};

export type WalkingEstimate = {
  kcal: number | null;
  reason: "missing" | "partial" | "overlap" | "reserve" | "weight" | "estimated";
  detail?: WalkingDetail;
};

type Body = Partial<Pick<Profile, "height" | "sex">> & { weight: number | null };

const validPositive = (value: unknown, max = Infinity): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && value <= max;

export function stepLength({ height, sex }: Partial<Pick<Profile, "height" | "sex">>) {
  if (!validPositive(height, 250) || height < 100) return FALLBACK_STEP_METRES;
  return height / 100 * (sex === "female" ? STEP_LENGTH_SHARE.female : STEP_LENGTH_SHARE.male);
}

// Net kilocalories per step above rest for this body.
export function netKcalPerStep(weight: number, metres: number) {
  return NET_KCAL_PER_KG_KM * weight * metres / 1000;
}

// Steps the device probably counted during one logged session. Null when the session cannot be separated.
function sessionSteps(workout: Workout, metres: number) {
  const { kind, minutes, distanceKm } = workout;
  const walkingKind = kind === "walking" || kind === "treadmill" || kind === "incline";
  if (walkingKind && validPositive(distanceKm, WORKOUT_MEASUREMENT_LIMITS.distanceKm)) return Math.ceil(distanceKm * 1000 / metres);
  if (!validPositive(minutes, 1440)) return kind === "strength" ? UNTIMED_STRENGTH_MINUTES * SESSION_STEPS_PER_MINUTE.strength : null;
  const rate = Object.hasOwn(SESSION_STEPS_PER_MINUTE, kind) ? SESSION_STEPS_PER_MINUTE[kind] : SESSION_STEPS_PER_MINUTE.other;
  return Math.ceil(minutes * rate);
}

// Steps outside logged sessions and above basal movement add net walking energy.
export function estimateExtraWalking(row: StepDay | undefined, workouts: Workout[], day: string, today: string,
  body: Body | number | null): WalkingEstimate {
  const { weight, height, sex }: Body = typeof body === "object" && body !== null ? body : { weight: body };
  if (!row || row.day !== day || day > today || !validStepCount(effectiveSteps(row))) return { kcal: null, reason: "missing" };
  if (!row.is_final && day < today) return { kcal: null, reason: "partial" };
  const steps = effectiveSteps(row);
  if (steps === 0) return { kcal: 0, reason: "reserve" };
  const metres = stepLength({ height, sex });
  let reserved = 0;
  for (const session of workouts.filter((workout) => workout.day === day)) {
    const count = sessionSteps(session, metres);
    if (count === null) return { kcal: null, reason: "overlap" };
    reserved += count;
  }
  const walkingSteps = Math.max(0, steps - reserved);
  const capped = walkingSteps > MAX_COUNTED_STEPS;
  const countedSteps = Math.max(0, Math.min(MAX_COUNTED_STEPS, walkingSteps) - BASAL_STEPS);
  if (!validPositive(weight)) return countedSteps === 0 ? { kcal: 0, reason: "reserve" } : { kcal: null, reason: "weight" };
  const perStep = netKcalPerStep(weight, metres);
  const detail = { steps, sessionSteps: reserved, walkingSteps, countedSteps, stepMetres: metres,
    kcalPer1000: Math.round(perStep * 1000), capped };
  if (countedSteps === 0) return { kcal: 0, reason: "reserve", detail };
  return { kcal: Math.round(countedSteps * perStep), reason: "estimated", detail };
}
