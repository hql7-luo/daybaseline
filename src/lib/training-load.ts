import { shiftDay } from "./dates.ts";
import { isRir, workoutMuscles, type Workout } from "./model.ts";
import { workingSets } from "./strength.ts";

// The private edition uses a personal duration preference for auto-classified sessions.
export const MAIN_STRENGTH_MINUTES: number | null = null;

// A generic note about extra activity can still describe a short accessory session.
export function explicitRotationExtra(workout: Workout) {
  return workout.kind === "strength" && workout.strengthRole !== "accessory"
    && /^\s*(?:正式加练|轮转(?:中的)?加项|加项(?:训练)?|rotation extra|dedicated extra)(?=$|[\s()（）:：]|已完成)/i.test(workout.note ?? "");
}

function recordedWorkingSets(workout: Workout) {
  const details = (workout.strengthDetails ?? []).filter((move) => Array.isArray(move.sets));
  const legacy = (workout.exercises ?? []).filter(({ sets }) => Number.isFinite(sets) && sets > 0);
  const sets = details.length ? details.reduce((total, move) => total + workingSets(move).length, 0)
    : legacy.reduce((total, move) => total + move.sets, 0);
  return { details, legacy, sets };
}

// An explicit purpose takes precedence over the default and over missing duration.
export function trainingRole(workout: Workout): "main" | "accessory" | "cardio" {
  if (workout.kind !== "strength") return "cardio";
  if (workout.strengthRole === "main" || workout.strengthRole === "accessory") return workout.strengthRole;
  if (explicitRotationExtra(workout)) return "main";
  if (MAIN_STRENGTH_MINUTES !== null && workout.minutes !== null && Number.isFinite(workout.minutes) && workout.minutes > 0) {
    return workout.minutes >= MAIN_STRENGTH_MINUTES ? "main" : "accessory";
  }
  const muscles = workoutMuscles(workout);
  if (muscles.length === 1 && muscles[0] === "core") return "accessory";
  if (MAIN_STRENGTH_MINUTES !== null && muscles.length <= 1) {
    const { sets } = recordedWorkingSets(workout);
    if (sets > 0 && sets < 5) return "accessory";
  }
  return "main";
}

// Combine timed auto sessions only when the day has no already designated main session.
export function trainingRoles(workouts: Workout[]) {
  const roles = new Map(workouts.map((workout) => [workout, trainingRole(workout)]));
  if (MAIN_STRENGTH_MINUTES === null) return roles;

  const days = new Map<string, Workout[]>();
  for (const workout of workouts) {
    if (workout.kind !== "strength") continue;
    const entries = days.get(workout.day) ?? [];
    entries.push(workout);
    days.set(workout.day, entries);
  }
  for (const day of days.values()) {
    if (day.some((workout) => roles.get(workout) === "main")) continue;
    const automatic = day.filter((workout) => workout.strengthRole !== "accessory"
      && workout.minutes !== null && Number.isFinite(workout.minutes) && workout.minutes > 0);
    const minutes = automatic.reduce((total, workout) => total + (workout.minutes ?? 0), 0);
    if (minutes < MAIN_STRENGTH_MINUTES) continue;
    const primary = automatic.filter((workout) => {
      const muscles = workoutMuscles(workout);
      return muscles.length !== 1 || muscles[0] !== "core";
    });
    for (const workout of primary.length ? primary : automatic) roles.set(workout, "main");
  }
  return roles;
}

// A day with missing durations cannot be confirmed as under the personal threshold.
export function isLightTrainingDay(workouts: Pick<Workout, "kind" | "minutes">[], hasMain: boolean) {
  const strength = workouts.filter(({ kind }) => kind === "strength");
  return !hasMain && strength.length > 0 && (MAIN_STRENGTH_MINUTES === null ||
    (strength.every(({ minutes }) => minutes !== null && Number.isFinite(minutes) && minutes > 0)
      && strength.reduce((total, { minutes }) => total + (minutes ?? 0), 0) < MAIN_STRENGTH_MINUTES));
}

// Use recorded working sets (or legacy set totals), duration, intensity and muscle coverage.
export function strengthRecoveryLoad(workout: Workout, role: "main" | "accessory") {
  const muscles = workoutMuscles(workout);
  const { details, legacy, sets } = recordedWorkingSets(workout);
  const hardSets = details.reduce((total, move) => total + workingSets(move)
    .filter(({ rir }) => isRir(rir) && rir <= 1).length, 0);
  const minutes = workout.minutes ?? 0;
  const substantial = workout.intensity === "vigorous" || minutes >= 30 || sets >= 8 || hardSets >= 4 || (hardSets >= 2 && minutes >= 20)
    || (muscles.length > 1 && (minutes >= 25 || sets >= 6));
  if (substantial || role === "accessory") return substantial;
  const noLoadDetails = !minutes && !details.length && !legacy.length;
  return workout.intensity !== "light" && (minutes >= 20 || sets >= 5 || noLoadDetails);
}

export function hasRecoveryLoad(workout: Workout, role = trainingRole(workout)) {
  if (role !== "cardio") {
    const muscleGroups = workoutMuscles(workout);
    const lightCore = muscleGroups.length === 1 && muscleGroups[0] === "core";
    const recoveryRole = MAIN_STRENGTH_MINUTES !== null && role === "accessory"
      && workout.strengthRole !== "accessory" && !lightCore ? "main" : role;
    return strengthRecoveryLoad(workout, recoveryRole);
  }
  return workout.intensity === "vigorous" || (workout.intensity !== "light"
    && workout.kind !== "walking" && (workout.minutes ?? 0) >= 40);
}

// Count the same distinct training dates in recommendations, reviews and reports.
export function trainingSessions(workouts: Workout[]) {
  const main: Workout[] = [], accessory: Workout[] = [], recovery: Workout[] = [];
  const mainDays = new Set<string>(), recoveryDays = new Set<string>();
  for (const [workout, role] of trainingRoles(workouts)) {
    if (role === "main") {
      main.push(workout);
      mainDays.add(workout.day);
    }
    if (role === "accessory") accessory.push(workout);
    if (hasRecoveryLoad(workout, role)) {
      recovery.push(workout);
      recoveryDays.add(workout.day);
    }
  }
  return { logged: workouts.length, main, accessory, recovery, mainDays, recoveryDays };
}

export function precedingMainStreak(days: ReadonlySet<string>, day: string) {
  let streak = 0;
  while (days.has(shiftDay(day, -1 - streak))) streak++;
  return streak;
}
