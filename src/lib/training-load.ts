import { dayIndex, shiftDay } from "./dates.ts";
import { isRir, recordedExerciseMuscle, workoutMuscles, type Muscle, type Workout } from "./model.ts";
import { hasRecordedReps, workingSets } from "./strength.ts";

// This duration is a journal preference for automatic day classification.
export const MAIN_STRENGTH_MINUTES = 40;

// A generic note about extra activity can still describe a short accessory session.
export function explicitRotationExtra(workout: Workout) {
  return workout.kind === "strength" && workout.strengthRole !== "accessory"
    && /^\s*(?:正式加练|轮转(?:中的)?加项|加项(?:训练)?|rotation extra|dedicated extra)(?=$|[\s()（）:：]|已完成)/i.test(workout.note ?? "");
}

export function recordedWorkingSets(workout: Workout) {
  const details = (workout.strengthDetails ?? []).filter((move) => Array.isArray(move.sets));
  const legacy = (workout.exercises ?? []).filter(({ sets }) => Number.isFinite(sets) && sets > 0);
  const sets = details.length ? details.reduce((total, move) => total + workingSets(move).length, 0)
    : legacy.reduce((total, move) => total + move.sets, 0);
  return { details, legacy, sets };
}

type SessionRole = "main" | "accessory" | "cardio";
type Evidence = {
  minutes: number; sets: number; hard: number; moves: Set<string>; vigorous: boolean;
  focused: boolean; supported: boolean; contributors: Set<Workout>;
};

function evidence(): Evidence {
  return { minutes: 0, sets: 0, hard: 0, moves: new Set(), vigorous: false,
    focused: false, supported: false, contributors: new Set() };
}

const duration = ({ minutes }: Workout) =>
  minutes !== null && Number.isFinite(minutes) && minutes > 0 ? minutes : 0;

function specified(workout: Workout) {
  const groups = workoutMuscles(workout);
  // An explicitly named primary group takes precedence over incidental exercise tags.
  const named = groups.filter((group) => workout.muscles?.includes(group));
  return named.length ? named : groups;
}

// A timed row with multiple groups does not supply per-group times. Only actual work
// sets carry evidence across those groups, and the legacy and detailed forms overlap.
function collect(workout: Workout, groups: Map<Muscle, Evidence>) {
  const muscles = workoutMuscles(workout);
  const observed = new Map<Muscle, Evidence>();
  for (const group of muscles) observed.set(group, evidence());
  const { details, legacy } = recordedWorkingSets(workout);
  function add(move: { name: string; muscle: Muscle }, sets: number, hard: number) {
    const count = observed.get(recordedExerciseMuscle(move));
    if (!count || !sets) return;
    count.sets += sets;
    count.hard += hard;
    const name = move.name?.trim().toLowerCase();
    if (name) count.moves.add(name);
  }
  for (const move of details) {
    const sets = workingSets(move).filter(hasRecordedReps);
    add(move, sets.length, sets.filter(({ rir }) => isRir(rir) && rir <= 2).length);
  }
  if (!details.length) for (const move of legacy) {
    if (Number.isInteger(move.sets) && move.reps > 0) add(move, move.sets, 0);
  }
  const total = [...observed.values()].reduce((n, item) => n + item.sets, 0);
  const primary = muscles.filter((m) => m !== "arms" && m !== "core");
  for (const [muscle, part] of observed) {
    const single = muscles.length === 1;
    const focus = !details.length && !legacy.length && primary.length === 1 && primary[0] === muscle &&
      duration(workout) >= MAIN_STRENGTH_MINUTES;
    if (!part.sets && !single && !focus) continue;
    const data = groups.get(muscle) ?? evidence();
    groups.set(muscle, data);
    data.contributors.add(workout);
    if (single) data.minutes += duration(workout);
    data.focused ||= focus;
    data.supported ||= duration(workout) >= MAIN_STRENGTH_MINUTES && part.sets >= 5 && part.sets * 3 >= total * 2;
    data.sets += part.sets;
    data.hard += part.hard;
    data.vigorous ||= workout.intensity === "vigorous" && part.sets > 0;
    for (const name of part.moves) data.moves.add(name);
  }
}

// Once all four main slots are finished, a session covering the configured
// combination can be a full extra without any one group carrying it by itself.
export function matchesFullExtra(workout: Workout, extra: Muscle[]) {
  if (workout.strengthRole === "accessory" || duration(workout) < MAIN_STRENGTH_MINUTES) return false;
  const groups = workoutMuscles(workout);
  if (!groups.length || groups.length !== extra.length || groups.some(group => !extra.includes(group))) return false;
  const direct = new Map<Muscle, Evidence>();
  collect(workout, direct);
  return groups.every(group => (direct.get(group)?.sets ?? 0) > 0);
}

type Sample = { day: string; sets: number };
function typicalSets(history: Sample[], day: string) {
  const recent = history.filter(sample => dayIndex(day) - dayIndex(sample.day) <= 90)
    .map(sample => sample.sets).sort((a, b) => a - b);
  if (recent.length < 3) return null;
  return (recent[Math.floor((recent.length - 1) / 2)] + recent[Math.floor(recent.length / 2)]) / 2;
}

// Conservative diary rules, not a physiological measure. A short session needs direct
// evidence of substantial work, not just intensity or the presence of a muscle name.
function substantial(data: Evidence, minutes: number, typical: number | null) {
  if (data.minutes >= MAIN_STRENGTH_MINUTES || data.focused) return true;
  if (data.minutes >= 25 && data.minutes >= minutes * .6) return true;
  if (data.sets < 5) return false;
  if (typical !== null && data.sets < typical * 2 / 3) return false;
  if (data.supported || data.sets >= 8) return true;
  if (data.moves.size >= 2 && (data.sets >= 6 || data.hard >= 4 || data.vigorous)) return true;
  return typical !== null && data.sets >= typical * .75 && (data.minutes >= 15 || data.moves.size >= 2);
}

// Count eligible strength days separately from the groups that earn a rotation slot.
// Replay by local date so later workouts can never affect an earlier classification.
export function trainingClassification(workouts: Workout[]) {
  const roles = new Map<Workout, SessionRole>();
  const mainMuscles = new Map<Workout, Set<Muscle>>();
  const mainDays = new Set<string>();
  const days = new Map<string, Workout[]>();
  const history = new Map<Muscle, Sample[]>();
  for (const workout of workouts) {
    if (workout.kind !== "strength") {
      roles.set(workout, "cardio");
      continue;
    }
    roles.set(workout, "accessory");
    mainMuscles.set(workout, new Set());
    if (workout.strengthRole === "accessory") continue;
    const group = days.get(workout.day) ?? [];
    group.push(workout);
    days.set(workout.day, group);
  }

  for (const day of [...days.keys()].sort()) {
    const sessions = days.get(day)!;
    const minutes = sessions.reduce((n, workout) => n + duration(workout), 0);
    const manual = new Set(sessions.filter(w => w.strengthRole === "main" || explicitRotationExtra(w)));
    // A session logged without a duration can still be a full day; let the recorded
    // sets decide instead of skipping it as if it were under the time threshold.
    const untimed = sessions.some(workout => duration(workout) === 0);
    const provisional = minutes < MAIN_STRENGTH_MINUTES && !manual.size;
    if (provisional && !untimed) continue;
    if (!provisional) mainDays.add(day);
    const groups = new Map<Muscle, Evidence>();
    const observed = new Map<Muscle, Evidence>();
    for (const workout of sessions) {
      if (manual.has(workout)) {
        roles.set(workout, "main");
        mainMuscles.set(workout, new Set(specified(workout)));
        if (!explicitRotationExtra(workout)) collect(workout, observed);
      } else {
        collect(workout, groups);
        // A long mixed log can establish a main day without naming a primary group.
        if (duration(workout) >= MAIN_STRENGTH_MINUTES) roles.set(workout, "main");
      }
    }
    for (const [muscle, data] of groups) {
      if (muscle === "core") continue;
      const typical = typicalSets(history.get(muscle) ?? [], day);
      if (!substantial(data, minutes, typical)) continue;
      // If a full session already earned this slot, do not upgrade a brief add-on
      // just because it targeted the same muscle on the same date.
      const standAlone = [...data.contributors].filter(workout => {
        if (data.contributors.size === 1) return true;
        const own = new Map<Muscle, Evidence>();
        collect(workout, own);
        const part = own.get(muscle);
        return part && substantial(part, minutes, typical);
      });
      for (const workout of standAlone.length ? standAlone : data.contributors) {
        mainMuscles.get(workout)!.add(muscle);
        roles.set(workout, "main");
      }
    }
    const earned = new Set(sessions.flatMap(workout => [...mainMuscles.get(workout)!]));
    if (provisional && earned.size) mainDays.add(day);
    for (const muscle of earned) {
      const sets = (groups.get(muscle)?.sets ?? 0) + (observed.get(muscle)?.sets ?? 0);
      if (sets < 5) continue;
      const samples = history.get(muscle) ?? [];
      history.set(muscle, [...samples.slice(-5), { day, sets }]);
    }
  }
  return { roles, mainMuscles, mainDays };
}

export function trainingRoles(workouts: Workout[]) {
  return trainingClassification(workouts).roles;
}

export function trainingRole(workout: Workout) {
  return trainingRoles([workout]).get(workout)!;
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
export function trainingSessions(workouts: Workout[], history: Workout[] = workouts, classification = trainingClassification(history)) {
  const main: Workout[] = [], accessory: Workout[] = [], recovery: Workout[] = [];
  const mainDays = new Set<string>(), recoveryDays = new Set<string>();
  for (const workout of workouts) {
    const role = classification.roles.get(workout) ?? trainingRole(workout);
    if (workout.kind === "strength" && classification.mainDays.has(workout.day)) mainDays.add(workout.day);
    if (role === "main") {
      main.push(workout);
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
