import { shiftDay } from "./dates.ts";
import { isRir, MUSCLES, recordedExerciseMuscle, workoutMuscles, type LogRow, type StrengthHistoryLink } from "./model.ts";
import { progressionTrend, strengthEntries, strengthHistorySetup, workingSets, workoutStrength, type StrengthEntry } from "./strength.ts";
import { trainingClassification } from "./training-load.ts";

function comparableMidpoint(values: number[]) {
  if (values.length < 2) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const center = (sorted.length - 1) / 2;
  return (sorted[Math.floor(center)] + sorted[Math.ceil(center)]) / 2;
}

export function muscleVolume(rows: LogRow<"workout">[], today: string, days: 7 | 30, links?: StrengthHistoryLink[]) {
  const strength = rows.filter(({ payload }) => payload.kind === "strength" && payload.day <= today);
  const { mainMuscles } = trainingClassification(strength.map(({ payload }) => payload));
  const start = shiftDay(today, 1 - days);
  const current = strength.filter(({ payload }) => payload.day >= start);
  const preceding = [1, 2, 3].map((index) => {
    const end = shiftDay(today, -index * days);
    const start = shiftDay(end, 1 - days);
    return strength.filter(({ payload }) => payload.day >= start && payload.day <= end);
  }).filter((group) => new Set(group.map(({ payload }) => payload.day)).size >= 2);

  const entries = strengthEntries(strength, today, links);
  const setups = new Map<string, StrengthEntry[]>();
  for (const entry of entries) {
    if (entry.day < shiftDay(today, -89)) break;
    const setup = strengthHistorySetup(entry.move);
    if (!setup) continue;
    const key = JSON.stringify([entry.move.exerciseId, setup]);
    const group = setups.get(key) ?? [];
    group.push(entry);
    setups.set(key, group);
  }
  const declining = [...setups.values()].filter((group) => group[0].day >= start && progressionTrend(group).status === "declining");
  return MUSCLES.map((muscle) => {
    function summarize(logs: LogRow<"workout">[]) {
      let work = 0, main = 0, accessory = 0, knownRir = 0, nearFailure = 0, missing = 0;
      const trainingDates = new Set<string>();
      for (const { payload } of logs) {
        const moves = workoutStrength(payload);
        const direct = moves.filter((move) => recordedExerciseMuscle(move) === muscle);
        const sets = direct.flatMap((move) => workingSets(move));
        const sessionOnly = !moves.length && workoutMuscles(payload).includes(muscle);
        if (sets.length || sessionOnly) trainingDates.add(payload.day);
        if (sessionOnly) missing++;
        for (const set of sets) {
          if (set.reps === null || !Number.isFinite(set.reps) || set.reps <= 0) { missing++; continue; }
          work++;
          if (mainMuscles.get(payload)?.has(muscle)) main++;
          else accessory++;
          if (isRir(set.rir)) {
            knownRir++;
            if (set.rir <= 3) nearFailure++;
          }
        }
      }
      return { work, main, accessory, knownRir, nearFailure, missing, frequency: trainingDates.size };
    }
    const recent = summarize(current);
    const history = preceding.map(summarize).filter(({ missing }) => missing === 0);
    const baseline = comparableMidpoint(history.map(({ work }) => work));
    const priorFrequency = comparableMidpoint(history.map(({ frequency }) => frequency));
    const increased = recent.missing === 0 && baseline !== null && baseline > 0 &&
      recent.work >= baseline * 1.5 && recent.work - baseline >= 3;
    const stayedLower = days === 30 && recent.missing === 0 && baseline !== null && baseline > 0 &&
      priorFrequency !== null && recent.frequency < priorFrequency && recent.work <= baseline * .6 &&
      summarize(current.filter(({ payload }) => payload.day < shiftDay(today, -14))).work <= baseline * .3 &&
      summarize(current.filter(({ payload }) => payload.day >= shiftDay(today, -14))).work <= baseline * .3;
    return { muscle, ...recent, baseline, priorFrequency, increased, stayedLower,
      declining: declining.filter((group) => recordedExerciseMuscle(group[0].move) === muscle).map((group) => group[0].move.name) };
  });
}
