import { estimateExtraWalking } from "./walking-energy.ts";
import type { StepDay } from "./steps.ts";
import { isDay, shiftDay, todayLA, TZ } from "./dates.ts";
import { DEFAULT_DEFICIT, energyEstimate, WORKOUT_MEASUREMENT_LIMITS, type Profile, type TdeeCalibration,
  type Workout, type WorkoutIntensity, type WorkoutKind } from "./model.ts";

// Keep a user-selected deficit range valid without applying a new calorie target.
export function validDeficit(min: unknown, max: unknown): min is number {
  return typeof min === "number" && typeof max === "number" && Number.isSafeInteger(min) && Number.isSafeInteger(max)
    && min >= 0 && max >= min;
}

export function deficitGoal(profile: Profile) {
  const { deficitLower: min, deficitUpper: max } = profile;
  return max !== undefined && validDeficit(min, max) ? { min, max } : DEFAULT_DEFICIT;
}

// Compare the displayed whole-kcal average once the full window has estimates.
export function deficitAverageStatus(value: number | null, estimatedDays: number, window: number, goal: { min: number; max: number }) {
  if (value === null) return "insufficient";
  if (estimatedDays < window) return "provisional";
  const displayedDeficit = Math.sign(value) * Math.round(Math.abs(value));
  if (displayedDeficit < goal.min) return "below";
  if (displayedDeficit > goal.max) return "above";
  return "met";
}

// Only compare completed calendar dates against the deficit goal.
export function dailyDeficitStatus(value: number | null, comparable: boolean, day: string, today: string, goal: { min: number; max: number }) {
  if (day === today) return "in-progress";
  if (day > today) return "insufficient";
  return deficitAverageStatus(value, comparable ? 1 : 0, 1, goal);
}

// One approximate conversion for displaying the goal and interpreting changes over time.
export const KCAL_PER_KG = 7700;

export function weeklyLossGoal(goal: { min: number; max: number }) {
  return { min: goal.min * 7 / KCAL_PER_KG, max: goal.max * 7 / KCAL_PER_KG };
}

// An advisory floor for automatically generated adult intake suggestions.
export function intakeSafetyFloor(profile: Profile) {
  const macroCalories = profile.protein * 4 + profile.fat * 9;
  return Math.ceil(Math.max(macroCalories, profile.sex === "female" ? 1200 : 1500));
}

export function suggestedIntake(profile: Profile, burn: number | null, goal = deficitGoal(profile)) {
  if (burn === null || !Number.isFinite(burn) || (profile.age !== null && profile.age < 18)) return null;
  const min = Math.ceil(Math.max(intakeSafetyFloor(profile), burn - goal.max));
  const max = Math.floor(burn - goal.min);
  return min <= max ? { min, max } : null;
}

type Reference = { met: number; referenceCode: string };
const ref = (met: number, referenceCode: string): Reference => ({ met, referenceCode });
const effortOrder: WorkoutIntensity[] = ["light", "moderate", "vigorous"];

// Reference intensities from the 2024 Adult Compendium. Default to a lower or moderate effort.
const efforts: Record<WorkoutKind, [Reference, Reference, Reference]> = {
  strength: [ref(3, "02056"), ref(3.5, "02054"), ref(6, "02050")],
  basketball: [ref(5, "15070"), ref(6, "15050"), ref(8, "15040")],
  running: [ref(6.5, "12028"), ref(7.5, "12020"), ref(9.3, "12050")],
  incline: [ref(5, "17032"), ref(5.3, "17034"), ref(7, "17035")],
  cycling: [ref(4, "01010"), ref(6.8, "01020"), ref(8, "01030")],
  walking: [ref(2.8, "17152"), ref(3.8, "17190"), ref(4.8, "17200")],
  treadmill: [ref(3, "17349"), ref(3.8, "17355"), ref(4.8, "17358")],
  other: [ref(2.5, "02140"), ref(4, "02143"), ref(6, "02145")],
};

const validPositive = (value: unknown, max = Infinity): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && value <= max;

// Prefer a recorded speed. Distance and elapsed activity time can also establish the mean pace.
function workoutSpeed(workout: Workout, minutes: number) {
  const { speedKph, distanceKm } = workout;
  if (validPositive(speedKph, WORKOUT_MEASUREMENT_LIMITS.speedKph)) return speedKph;
  const derived = validPositive(distanceKm, WORKOUT_MEASUREMENT_LIMITS.distanceKm) ? distanceKm * 60 / minutes : null;
  return validPositive(derived, WORKOUT_MEASUREMENT_LIMITS.speedKph) ? derived : null;
}

// Apply the ACSM steady treadmill equations only in their usable speed bands.
function treadmillReference(workout: Workout, speed: number) {
  const grade = workout.gradePercent ?? (workout.kind === "treadmill" ? 0 : undefined);
  if (grade === undefined || !Number.isFinite(grade) || grade < 0 || grade > 20) return null;
  const metres = speed * 1000 / 60;
  if (metres >= 50 && metres <= 100 && workout.kind !== "running") {
    return ref((3.5 + metres * (0.1 + 1.8 * grade / 100)) / 3.5, "ACSM walk");
  }
  if (metres >= 134 && speed <= 20 && grade <= 10 && workout.kind !== "incline") {
    return ref((3.5 + metres * (0.2 + 0.9 * grade / 100)) / 3.5, "ACSM run");
  }
  return null;
}

// Choose conservative lower-end bands for changing outdoor conditions.
function paceReference(kind: WorkoutKind, speed: number): Reference | null {
  if (kind === "cycling") {
    if (speed >= 25.8) return ref(12, "01050");
    if (speed >= 22.5) return ref(10, "01040");
    if (speed >= 19.3) return ref(8, "01030");
    if (speed >= 16.1) return ref(6.8, "01020");
    return ref(4, "01010");
  }
  if (kind === "running") {
    if (speed >= 11.3) return ref(11, "12070");
    if (speed >= 9.7) return ref(9.3, "12050");
    if (speed >= 8.1) return ref(8.5, "12030");
    if (speed >= 6.9) return ref(7.8, "12029");
    if (speed >= 6.4) return ref(6.5, "12028");
    return ref(3.3, "12026");
  }
  if (kind !== "walking" && kind !== "treadmill") return null;
  if (speed >= 6.4) return ref(5.5, "17220");
  if (speed >= 5.6) return ref(4.8, "17200");
  if (speed >= 4.5) return ref(3.8, "17190");
  if (speed >= 3.2) return ref(2.8, "17152");
  return ref(2.3, "17151");
}

export type WorkoutEnergy = {
  kind: WorkoutKind;
  minutes: number | null;
  weightKg: number | null;
  met: number | null;
  grossKcal: number | null;
  extraKcal: number | null;
  basis: "override" | "pace" | "treadmill" | "grade" | "intensity" | "default" | null;
  referenceCode: string | null;
  missing: "duration" | "weight" | "activity" | null;
};

// Device readings are observations. A separate, explicit active-calorie correction can replace the estimate.
export function estimateWorkoutEnergy(workout: Workout, weight: number | null): WorkoutEnergy {
  const { kind, intensity, activeCaloriesOverride: override } = workout;
  const minutes = validPositive(workout.minutes, 1440) ? workout.minutes : null;
  const weightKg = validPositive(weight) ? weight : null;
  const unitCalories = minutes !== null && weightKg !== null ? 3.5 * weightKg * minutes / 200 : null;
  const empty = { kind, minutes, weightKg, met: null, grossKcal: null, extraKcal: null, basis: null, referenceCode: null };
  if (typeof override === "number" && Number.isFinite(override) && override >= 0 && override <= WORKOUT_MEASUREMENT_LIMITS.kcal) {
    return { ...empty, extraKcal: override, grossKcal: unitCalories === null ? null : override + unitCalories,
      basis: "override", missing: null };
  }
  if (minutes === null || unitCalories === null) return { ...empty, missing: minutes === null ? "duration" : "weight" };
  if (!Object.hasOwn(efforts, kind)) return { ...empty, missing: "activity" };

  const speed = workoutSpeed(workout, minutes);
  const treadmillKind = kind === "incline" || kind === "treadmill" || (kind === "running" && workout.gradePercent !== undefined);
  const treadmill = speed !== null && treadmillKind ? treadmillReference(workout, speed) : null;
  const pace = speed !== null ? paceReference(kind, speed) : null;
  const incline = treadmillKind || kind === "walking" ? workout.gradePercent : undefined;
  const grade = validPositive(incline, 20)
    ? incline <= 5 ? ref(5.3, "17034") : incline <= 10 ? ref(7, "17035") : ref(8.8, "17036")
    : null;
  const effort = intensity === undefined ? -1 : effortOrder.indexOf(intensity);
  const fallback = kind === "running" || kind === "cycling" || kind === "other" || kind === "walking" ? 0 : 1;
  const { met, referenceCode } = treadmill ?? grade ?? pace ?? efforts[kind][effort < 0 ? fallback : effort];
  const basis = treadmill ? "treadmill" : grade ? "grade" : pace ? "pace" : effort < 0 ? "default" : "intensity";
  return { ...empty, met, referenceCode, basis, missing: null,
    grossKcal: met * unitCalories, extraKcal: (met - 1) * unitCalories };
}

// Earlier dates retain the most recent confirmed calibration effective on that date.
export function activeCalibration(profile: Profile, day: string) {
  let active: TdeeCalibration | undefined;
  for (const accepted of profile.energyCalibrations ?? []) {
    if (!isDay(accepted.fromDay) || day < accepted.fromDay || (!accepted.formula && (!Number.isFinite(accepted.baseline)
      || !Number.isFinite(accepted.tdee) || accepted.baseline <= 0 || accepted.baseline > accepted.tdee))) continue;
    if (!active || accepted.fromDay >= active.fromDay) active = accepted;
  }
  return active?.formula ? undefined : active;
}

function baselineEstimate(profile: Profile, day: string) {
  const accepted = activeCalibration(profile, day);
  if (accepted) return { baseline: accepted.baseline, source: "calibrated" as const, accepted };
  const validProfile = (profile.sex === "male" || profile.sex === "female")
    && [profile.age, profile.height, profile.weight].every((value) => validPositive(value));
  const estimate = validProfile ? energyEstimate({ ...profile, level: "low" })?.tdee ?? null : null;
  return estimate !== null && Number.isFinite(estimate) && estimate > 0
    ? { baseline: estimate, source: "formula" as const }
    : { baseline: null, source: null };
}

// Each completed workout adds its net energy once to a baseline that already includes resting energy.
export function estimateDayEnergy(profile: Profile, workouts: Workout[], day: string, step?: StepDay, today = day) {
  const { baseline, source, accepted } = baselineEstimate(profile, day);
  const workoutDetails = workouts.filter((workout) => workout.day === day)
    .map((workout) => estimateWorkoutEnergy(workout, profile.weight));
  const training = Math.round(workoutDetails.reduce((total, { extraKcal }) => total + (extraKcal ?? 0), 0));
  const unestimatedWorkouts = workoutDetails.filter(({ extraKcal }) => extraKcal === null).length;
  const estimate = estimateExtraWalking(step, workouts, day, today, { weight: profile.weight, height: profile.height, sex: profile.sex });
  // A measured baseline already contains walking unless the user confirmed a separate deduction.
  const adjustment = accepted?.walkingAdjustment;
  const walkingSeparated = !accepted || (typeof adjustment === "number" && Number.isFinite(adjustment)
    && adjustment >= 0 && adjustment <= accepted.tdee - accepted.baseline);
  const walking = estimate.kcal === null || estimate.kcal === 0 ? estimate
    : !walkingSeparated ? { kcal: null, reason: "calibration" as const }
      : baseline === null ? { kcal: null, reason: "baseline" as const } : estimate;
  return { baseline, source, training, walking, walkingEstimate: estimate, loggedTraining: training, workoutDetails, unestimatedWorkouts,
    total: baseline === null ? null : baseline + training + (walking.kcal ?? 0) };
}

// Pacific offsets change after midnight. UTC midnight is on the local prior afternoon.
const offsetFormat = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" });
function localMidnight(day: string) {
  const offset = offsetFormat.formatToParts(new Date(`${day}T00:00:00Z`)).find(({ type }) => type === "timeZoneName")?.value.slice(3);
  return Date.parse(`${day}T00:00:00${offset || "Z"}`);
}

// Spread ordinary daily burn over elapsed local time and add completed sessions in full.
export function accumulatedEnergy(energy: ReturnType<typeof estimateDayEnergy> | null, day: string, now?: Date) {
  if (energy?.baseline == null || !now || !Number.isFinite(+now) || todayLA(now) !== day) return null;
  const start = localMidnight(day);
  const end = localMidnight(shiftDay(day, 1));
  const fraction = Math.max(0, Math.min(1, (+now - start) / (end - start)));
  return Math.round(energy.baseline * fraction + energy.loggedTraining + (energy.walking.kcal ?? 0));
}
