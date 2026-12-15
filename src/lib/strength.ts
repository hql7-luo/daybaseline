import { isRir, recordsOf, type LoadMode, type LogRow, type Row, type StrengthDefinition, type StrengthFavorite,
  type StrengthMove, type StrengthHistoryLink, type StrengthSet, type WeightUnit, type Workout } from "./model.ts";
import { normalize } from "./nutrition.ts";

export const LB_IN_KG = 0.45359237;
export const LOAD_TOLERANCE_KG = 0.075;
const prettyWeight = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export const loadNames: Record<LoadMode, [string, string]> = {
  dumbbell: ["哑铃 · 单只重量", "Dumbbell · per hand"],
  barbell: ["杠铃 · 含杆总重", "Barbell · total"],
  plates: ["杠铃 · 仅片重", "Barbell · plates only"],
  machine: ["器械", "Machine"],
  bodyweight: ["自重", "Bodyweight"],
  assisted: ["辅助重量", "Assistance"],
  other: ["其他负重", "Other loaded"],
  unknown: ["旧记录 · 口径未知", "Legacy · setup unknown"],
};

export function toKg(weight: number, unit: WeightUnit) {
  return unit === "lb" ? weight * LB_IN_KG : weight;
}

export function dualWeight(weight: number | null, unit: WeightUnit | null) {
  if (weight === null) return "—";
  if (unit === null) return String(weight);
  const pounds = unit === "lb" ? weight : prettyWeight.format(weight / LB_IN_KG);
  const kilos = unit === "kg" ? weight : prettyWeight.format(toKg(weight, unit));
  return `${pounds} lb (${kilos} kg)`;
}

// Fold back-to-back sets with the same load, reps and effort into one line, as "5 sets × 9 reps · 140 lb".
export function groupSets(sets: StrengthSet[]) {
  const groups: { set: StrengthSet; count: number; index: number }[] = [];
  sets.forEach((set, index) => {
    const last = groups.at(-1);
    const same = last !== undefined && !set.note && !last.set.note && set.reps !== null && last.set.reps === set.reps
      && last.set.weight === set.weight && last.set.unit === set.unit && Boolean(last.set.warmup) === Boolean(set.warmup)
      && (last.set.rir ?? null) === (set.rir ?? null);
    if (same) last.count += 1;
    else groups.push({ set, count: 1, index });
  });
  return groups;
}

// Normalize comparing values without altering any historical input.
export function setKg(move: StrengthDefinition, set: StrengthSet): number | null {
  if (set.weight === null || set.unit === null || !Number.isFinite(set.weight) || set.weight < 0
    || move.mode === "bodyweight" || move.mode === "unknown") return null;
  const kg = toKg(set.weight, set.unit);
  if (move.mode !== "plates") return kg;
  return move.bar ? kg + toKg(move.bar.weight, move.bar.unit) : null;
}

export function sameLoad(a: number, b: number) {
  return Math.abs(a - b) <= LOAD_TOLERANCE_KG;
}

// Names, implements and setups can differ even when they train the same muscle.
export function definitionKey(move: Omit<StrengthDefinition, "exerciseId">) {
  const mode = move.mode === "plates" ? "barbell" : move.mode;
  return JSON.stringify([normalize(move.name), move.muscle, mode, normalize(move.variant),
    mode === "dumbbell" ? move.dumbbells ?? 2 : 0]);
}

// History linking requires the same equipment and original loading convention.
export function strengthHistorySetup(move: Omit<StrengthDefinition, "exerciseId">) {
  if (move.mode === "unknown") return null;
  const barKg = move.bar ? toKg(move.bar.weight, move.bar.unit) : null;
  if (move.mode === "plates" && (barKg === null || !Number.isFinite(barKg))) return null;
  return JSON.stringify([definitionKey(move), move.mode, move.mode === "plates" ? barKg : null]);
}

export function linkedExerciseId(move: StrengthDefinition, links?: StrengthHistoryLink[]) {
  const setup = strengthHistorySetup(move);
  if (!setup) return move.exerciseId;
  return links?.find((link) => link.setup === setup && link.ids.includes(move.exerciseId))?.ids[0] ?? move.exerciseId;
}

// Only offer identifiers already observed in recorded workouts for this exact setup.
export function matchingStrengthHistories(entries: StrengthEntry[], definition: StrengthDefinition) {
  const setup = strengthHistorySetup(definition);
  const matches = new Map<string, { id: string; first: string; last: string; sessions: Set<string> }>();
  if (!setup) return [];
  for (const { move, day, workoutId } of entries) {
    if (strengthHistorySetup(move) !== setup || !/^[A-Za-z0-9_-]+$/.test(move.exerciseId)) continue;
    const history = matches.get(move.exerciseId) ?? { id: move.exerciseId, first: day, last: day, sessions: new Set<string>() };
    if (day < history.first) history.first = day;
    if (day > history.last) history.last = day;
    history.sessions.add(workoutId);
    matches.set(move.exerciseId, history);
  }
  return [...matches.values()].map(({ sessions, ...history }) => ({ ...history, sessions: sessions.size }));
}

export function workoutStrength(workout: Pick<Workout, "kind" | "exercises" | "strengthDetails">): StrengthMove[] {
  if (workout.kind !== "strength") return [];
  if (Array.isArray(workout.strengthDetails)) return workout.strengthDetails;
  return (workout.exercises ?? []).flatMap((move) => {
    if (!move.name || !Number.isInteger(move.sets) || move.sets < 1 || move.sets > 100
      || !Number.isInteger(move.reps) || move.reps < 1 || move.reps > 300) return [];
    const definition = { name: move.name, muscle: move.muscle, mode: "unknown", variant: "" } as const;
    const weight = Number.isFinite(move.weight) && move.weight > 0 ? move.weight : null;
    return [{ ...definition, exerciseId: "legacy:" + definitionKey(definition),
      sets: Array.from({ length: move.sets }, () => ({ weight, unit: move.unit, reps: move.reps })) }];
  });
}

export type StrengthEntry = { id: string; workoutId: string; day: string; time: number; move: StrengthMove };

export function strengthEntries(workouts: LogRow<"workout">[], through?: string, links?: StrengthHistoryLink[]): StrengthEntry[] {
  return workouts.filter(({ payload }) => through === undefined || payload.day <= through).flatMap(({ id, payload }) => {
    // Count an exercise once per workout, even if a returning set was noted separately.
    const byExercise = new Map<string, StrengthEntry>();
    for (const recorded of workoutStrength(payload)) {
      const exerciseId = linkedExerciseId(recorded, links);
      const move = exerciseId === recorded.exerciseId ? recorded : { ...recorded, exerciseId };
      const key = JSON.stringify([exerciseId, definitionKey(move), move.mode, move.bar ?? null]);
      const earlier = byExercise.get(key);
      if (earlier) {
        earlier.move = { ...earlier.move, sets: [...earlier.move.sets, ...move.sets] };
      } else {
        byExercise.set(key, { id: id + ":" + key, workoutId: id, day: payload.day, time: payload.time, move });
      }
    }
    return [...byExercise.values()];
  }).sort((a, b) => b.day.localeCompare(a.day) || b.time - a.time || a.id.localeCompare(b.id));
}

export function strengthCatalog(history: StrengthEntry[], favorites: LogRow<"strength_exercise">[]) {
  const choices = new Map<string, StrengthFavorite>();
  for (const { move } of history) {
    if (!choices.has(move.exerciseId)) {
      const { sets, ...definition } = move;
      choices.set(move.exerciseId, { ...definition, unit: sets.at(-1)?.unit ?? "lb" });
    }
  }
  for (const { payload } of favorites) choices.set(payload.exerciseId, payload);
  return [...choices.values()];
}

export function previousStrength(history: StrengthEntry[], move: StrengthDefinition,
  day: string, editing?: { id: string; time: number }) {
  return history.find((entry) => entry.move.exerciseId === move.exerciseId
    && entry.workoutId !== editing?.id
    && (entry.day < day || (entry.day === day && (!editing || entry.time < editing.time))));
}

export function workingSets(move: StrengthMove) {
  return move.sets.filter((set) => !set.warmup);
}

export function sessionVolume(move: StrengthMove): number | null {
  if (move.mode === "assisted" || move.mode === "bodyweight" || move.mode === "unknown") return null;
  const sets = workingSets(move);
  const multiplier = move.mode === "dumbbell" ? move.dumbbells ?? 2 : 1;
  let volume = 0;
  for (const set of sets) {
    const kg = setKg(move, set);
    if (kg === null || set.reps === null) return null;
    volume += kg * multiplier * set.reps;
  }
  return sets.length ? volume : null;
}

export type ObservedRepSet = StrengthSet & { reps: number };
export const hasRecordedReps = (set: StrengthSet): set is ObservedRepSet =>
  typeof set.reps === "number" && Number.isInteger(set.reps) && set.reps > 0;

export type PerformanceSet = { set: ObservedRepSet; kg: number | null };

export function topSet(move: StrengthMove): PerformanceSet | null {
  const sets = workingSets(move).filter(hasRecordedReps).map((set) => ({ set, kg: setKg(move, set) }));
  if (move.mode === "bodyweight") return sets.sort((a, b) => b.set.reps - a.set.reps)[0] ?? null;
  const sign = move.mode === "assisted" ? -1 : 1;
  return sets.filter((entry) => entry.kg !== null)
    .sort((a, b) => sign * (b.kg! - a.kg!) || b.set.reps - a.set.reps)[0] ?? null;
}

export type StrengthDifference = {
  direction: "up" | "down" | "steady" | "unknown";
  metric: "reps" | "load" | "working-reps" | "rir-reps" | null;
  delta: number | null;
};
const difference = (delta: number, metric: NonNullable<StrengthDifference["metric"]>): StrengthDifference => ({
  direction: delta === 0 ? "steady" : delta > 0 ? "up" : "down", metric, delta,
});
const incomparable: StrengthDifference = { direction: "unknown", metric: null, delta: null };

// Compare like for like. Different rep targets and load with no common anchor are separate observations.
export function compareStrength(now: StrengthMove, before: StrengthMove): StrengthDifference {
  if (now.exerciseId !== before.exerciseId || definitionKey(now) !== definitionKey(before)) return incomparable;
  if (now.mode === "bodyweight") {
    const a = topSet(now);
    const b = topSet(before);
    return a && b ? difference(a.set.reps - b.set.reps, "reps") : incomparable;
  }
  const a = workingSets(now).filter(hasRecordedReps).flatMap((set) => {
    const kg = setKg(now, set);
    return kg === null ? [] : [{ kg, reps: set.reps }];
  });
  const b = workingSets(before).filter(hasRecordedReps).flatMap((set) => {
    const kg = setKg(before, set);
    return kg === null ? [] : [{ kg, reps: set.reps }];
  });
  const sign = now.mode === "assisted" ? -1 : 1;
  const anchors = a.filter((set) => b.some(({ kg }) => sameLoad(kg, set.kg)))
    .sort((x, y) => sign * (y.kg - x.kg));
  if (anchors.length) {
    const anchor = anchors[0].kg;
    const repsAt = (sets: typeof a) => Math.max(...sets.filter(({ kg }) => sameLoad(kg, anchor)).map(({ reps }) => reps));
    return difference(repsAt(a) - repsAt(b), "reps");
  }
  const matched = a.filter(({ reps }) => b.some((set) => reps === set.reps)).sort((x, y) => y.reps - x.reps);
  if (!matched.length) return incomparable;
  const bestAt = (sets: typeof a) => Math.max(...sets.filter(({ reps }) => reps === matched[0].reps).map(({ kg }) => sign * kg));
  const delta = bestAt(a) - bestAt(b);
  return difference(Math.abs(delta) <= LOAD_TOLERANCE_KG ? 0 : delta, "load");
}

export function strengthDirection(entries: StrengthEntry[]) {
  const days = new Map<string, StrengthEntry>();
  for (const entry of entries) if (!days.has(entry.day)) days.set(entry.day, entry);
  const recent = [...days.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 4);
  const changes = recent.slice(0, -1).map(({ move }, index) => compareStrength(move, recent[index + 1].move).direction);
  if (changes.length < 2 || changes.includes("unknown")) return "unknown";
  const up = changes.filter((change) => change === "up").length;
  const down = changes.filter((change) => change === "down").length;
  if (up >= 2 && down === 0) return "up";
  if (down >= 2 && up === 0) return "down";
  return changes.every((change) => change === "steady") ? "steady" : "unknown";
}

export function documentedStrength(rows: Row[], through: string, links?: StrengthHistoryLink[]) {
  return strengthEntries(recordsOf(rows, "workout"), through, links);
}

// Compare the same working sets before attributing a change to performance.
export function compareWorkingPerformance(move: StrengthMove, previous: StrengthMove): StrengthDifference {
  const setup = strengthHistorySetup(move);
  if (!setup || setup !== strengthHistorySetup(previous)) return incomparable;
  const comparison = compareStrength(move, previous);
  if (comparison.direction === "unknown") return incomparable;
  const currentSets = workingSets(move);
  const priorSets = workingSets(previous);
  if (!currentSets.length || currentSets.length !== priorSets.length
    || !currentSets.every(hasRecordedReps) || !priorSets.every(hasRecordedReps)) return incomparable;
  const matchingLoads = currentSets.every((set, index) => {
    if (move.mode === "bodyweight") return true;
    const current = setKg(move, set);
    const prior = setKg(previous, priorSets[index]);
    return current !== null && prior !== null && sameLoad(current, prior);
  });
  const currentRir = topSet(move)?.set.rir;
  const priorRir = topSet(previous)?.set.rir;
  if (!matchingLoads) {
    if (isRir(currentRir) && isRir(priorRir) && (Math.abs(currentRir - priorRir) > 1
      || ((currentRir === 4 || priorRir === 4) && currentRir !== priorRir))) return incomparable;
    return comparison;
  }

  let reps = 0;
  let effort = 0;
  let allEffortsKnown = true;
  for (const [index, set] of currentSets.entries()) {
    const before = priorSets[index];
    if (!hasRecordedReps(set) || !hasRecordedReps(before)) return incomparable;
    reps += set.reps - before.reps;
    if (!isRir(set.rir) || !isRir(before.rir)) {
      allEffortsKnown = false;
      continue;
    }
    if ((set.rir === 4 || before.rir === 4) && set.rir !== before.rir) return incomparable;
    effort += set.rir - before.rir;
  }
  if (!allEffortsKnown && effort !== 0) return incomparable;
  return allEffortsKnown && effort !== 0 ? difference(reps + effort, "rir-reps")
    : difference(reps, currentSets.length === 1 ? "reps" : "working-reps");
}

// Count repeated changes on distinct dates and comparable working sets.
export function progressionTrend(entries: StrengthEntry[]) {
  const distinct = new Map<string, StrengthEntry>();
  for (const entry of entries) if (!distinct.has(entry.day)) distinct.set(entry.day, entry);
  const recent = [...distinct.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 4);
  const changes = recent.slice(0, -1).map(({ move }, index) => compareWorkingPerformance(move, recent[index + 1].move).direction);
  const up = changes.filter((change) => change === "up").length;
  const down = changes.filter((change) => change === "down").length;
  if (changes.length < 2 || changes.includes("unknown")) return { status: "insufficient" as const, dates: recent.length };
  const status: "improving" | "declining" | "stalled" | "variable" = up >= 2 && !down ? "improving" : down >= 2 && !up ? "declining"
    : changes.length >= 3 && changes.every((change) => change === "steady") ? "stalled" : "variable";
  return { status, dates: recent.length };
}
