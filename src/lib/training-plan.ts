import { analyticsRows } from "./analytics.ts";
import { shiftDay } from "./dates.ts";
import { hasRecordedReps, linkedExerciseId, progressionTrend, setKg, strengthEntries, strengthHistorySetup, workingSets, workoutStrength } from "./strength.ts";
import { recordedExerciseMuscle, recordsOf, type Profile, type Row, type StrengthFavorite, type StrengthMove } from "./model.ts";
import type { TrainingAdvice } from "./training-cycle.ts";

type PlanMove = { move: StrengthMove & { unit?: StrengthFavorite["unit"] }; previous?: StrengthMove; previousDay?: string;
  trend: ReturnType<typeof progressionTrend>;
  suggestion: "maintain" | "increase-reps" | "increase-option" | "fewer-sets" | "template" | "unrecorded" };

export function trainingPlan(rows: Row[], profile: Profile, day: string, advice: TrainingAdvice) {
  const source = analyticsRows(rows);
  const history = strengthEntries(recordsOf(source, "workout"), day, profile.strengthHistoryLinks);
  const presets = recordsOf(source, "workout_preset");
  const favorites = recordsOf(source, "strength_exercise");
  const muscles = advice.target;
  const recent = history.filter(({ day: date }) => date >= shiftDay(day, -89));
  // Match the journal's muscle classification without changing historical setup keys.
  const matchesTarget = (move: Pick<StrengthMove, "name" | "muscle">) => muscles.includes(recordedExerciseMuscle(move));
  const template = presets.filter(({ payload }) => workoutStrength(payload).some(matchesTarget))
    .sort((a, b) => b.cursor - a.cursor || b.revision - a.revision)[0];
  const templates = template ? workoutStrength(template.payload).filter(matchesTarget) : [];
  const candidates = [...templates, ...favorites.filter(({ payload }) => matchesTarget(payload))
    .map(({ payload }) => ({ ...payload, sets: [] })), ...recent.map(({ move }) => move).filter(matchesTarget)];
  const reduced = advice.advice === "rest" || advice.light;
  const matches = new Set<string>();
  const moves: PlanMove[] = [];
  for (const candidate of candidates) {
    const setup = strengthHistorySetup(candidate);
    const exerciseId = linkedExerciseId(candidate, profile.strengthHistoryLinks);
    const key = setup ?? candidate.name + ":" + candidate.muscle;
    if (matches.has(key) || (!setup && !templates.includes(candidate))) continue;
    matches.add(key);
    const similar = setup ? recent.filter(({ move }) => move.exerciseId === exerciseId && strengthHistorySetup(move) === setup &&
      workingSets(move).some((set) => hasRecordedReps(set) && (move.mode === "bodyweight" || setKg(move, set) !== null))) : [];
    const previous = similar[0];
    const trend = progressionTrend(similar);
    const planned = previous?.move ?? candidate;
    const sets = setup ? workingSets(planned).filter(hasRecordedReps).slice(0, 8) : [];
    const lighter = reduced || trend.status === "declining";
    const remaining = sets.flatMap(({ rir }) => rir === undefined ? [] : [rir]);
    const canIncrease = !lighter && trend.status === "improving" && !["bodyweight", "assisted", "other"].includes(planned.mode)
      && sets.every((set) => setKg(planned, set) !== null) && !remaining.some((rir) => rir <= 1);
    const addReps = !lighter && (trend.status === "improving" || trend.status === "stalled")
      && remaining.length === sets.length && remaining.every((rir) => rir >= 2);
    moves.push({ move: { ...planned, muscle: recordedExerciseMuscle(planned), exerciseId, sets: (lighter ? sets.slice(0, Math.max(1, sets.length - 1)) : sets)
      .map((set) => ({ weight: set.weight, unit: set.unit, reps: set.reps })) }, previous: previous?.move, previousDay: previous?.day, trend,
      suggestion: !sets.length ? "unrecorded" : lighter ? "fewer-sets" : addReps && (!canIncrease || sets.some(({ reps }) => reps < 10)) ? "increase-reps" : canIncrease ? "increase-option" : previous ? "maintain" : "template" });
    if (moves.length === 5) break;
  }
  return { day, muscles, moves, reduced, advice: advice.advice, template: template?.payload.name };
}

export type SuggestedPlan = ReturnType<typeof trainingPlan>;
