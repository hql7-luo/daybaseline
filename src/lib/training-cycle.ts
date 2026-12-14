import { sleepQuality } from "./sleep-quality.ts";
import type { StepIndex } from "./steps.ts";
import { calendarStats } from "./calendar.ts";
import { proteinAdviceFloor } from "./nutrition.ts";
import { dayIndex, isDay, shiftDay } from "./dates.ts";
import { deficitGoal } from "./energy.ts";
import { MUSCLES, recordsOf, workoutMuscles, type LogRow, type Muscle, type Profile, type Row, type Workout } from "./model.ts";
import type { Night } from "./sleep.ts";
import { progressionTrend, sessionVolume, strengthEntries, strengthHistorySetup, workingSets, type StrengthEntry } from "./strength.ts";
import { explicitRotationExtra, matchesFullExtra, hasRecoveryLoad, isLightTrainingDay, precedingMainStreak, trainingClassification, trainingSessions } from "./training-load.ts";

export const TRAINING_CYCLE_ORDER = ["chest", "back", "shoulders", "legs", "extra"] as const;
export const DEFAULT_EXTRA_MUSCLES: Muscle[] = ["arms", "core"];
export const MAX_CHECK_IN_MINUTES = 600;
export type TrainingCycleSlot = typeof TRAINING_CYCLE_ORDER[number];
export type TrainingCheckIn = { fatigue?: "low" | "moderate" | "high"; minutes?: number; condition?: "normal" | "sore" | "unwell" };
export type TrainingCycleAction = { day: string; time: number } & (
  { kind: "reset" } | { kind: "skip"; slot: TrainingCycleSlot }
  | { kind: "reorder"; before: TrainingCycleSlot[]; order: TrainingCycleSlot[] }
);
export type TrainingCycleSettings = {
  order?: TrainingCycleSlot[];
  extraMuscles?: Muscle[];
  extraLabel?: string;
  actions?: TrainingCycleAction[];
  checkIns?: Record<string, TrainingCheckIn>;
};
export type SaveTrainingCycle = (update: (current: TrainingCycleSettings | undefined) => TrainingCycleSettings) => Promise<void>;

const coreSlots = TRAINING_CYCLE_ORDER.filter((slot) => slot !== "extra");
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const slotOf = (value: unknown) => TRAINING_CYCLE_ORDER.find((slot) => slot === value);
const muscleOf = (value: unknown) => MUSCLES.find((muscle) => muscle === value);
const timeOf = (value: number) => Number.isFinite(value) ? value : 0;

function normalizedOrder(value: unknown): TrainingCycleSlot[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return [...new Set([...value.map(slotOf).filter((slot) => slot !== undefined), ...TRAINING_CYCLE_ORDER])];
}

// Keep the profile payload bounded and make older or partial settings safe to read.
export function normalizeTrainingCycleSettings(value: unknown): TrainingCycleSettings | undefined {
  if (!isObject(value)) return undefined;
  const settings: TrainingCycleSettings = {};
  const order = normalizedOrder(value.order);
  if (order) settings.order = order;
  if (Array.isArray(value.extraMuscles)) {
    const muscles = [...new Set(value.extraMuscles.map(muscleOf).filter((muscle) => muscle !== undefined))];
    if (muscles.length) settings.extraMuscles = muscles;
  }
  if (typeof value.extraLabel === "string" && value.extraLabel.trim()) settings.extraLabel = value.extraLabel.trim().slice(0, 48);
  if (Array.isArray(value.actions)) {
    const actions = new Map<string, TrainingCycleAction>();
    for (const entry of value.actions) {
      if (!isObject(entry) || typeof entry.day !== "string" || !isDay(entry.day)
        || typeof entry.time !== "number" || !Number.isSafeInteger(entry.time) || entry.time < 0) continue;
      const { day, time, kind } = entry;
      const slot = slotOf(entry.slot);
      if (kind === "reset") actions.set(`${day}:${time}:reset`, { kind, day, time });
      if (kind === "skip" && slot) actions.set(`${day}:${time}:skip:${slot}`, { kind, slot, day, time });
      if (kind === "reorder") {
        const before = normalizedOrder(entry.before);
        const order = normalizedOrder(entry.order);
        if (before && order) actions.set(`${day}:${time}:reorder`, { kind, before, order, day, time });
      }
    }
    settings.actions = [...actions.values()].sort((a, b) => a.day.localeCompare(b.day) || a.time - b.time).slice(-160);
  }
  if (isObject(value.checkIns)) {
    const checkIns: [string, TrainingCheckIn][] = [];
    for (const [day, entry] of Object.entries(value.checkIns)) {
      if (!isDay(day) || !isObject(entry)) continue;
      const checkIn: TrainingCheckIn = {};
      if (entry.fatigue === "low" || entry.fatigue === "moderate" || entry.fatigue === "high") checkIn.fatigue = entry.fatigue;
      if (entry.condition === "normal" || entry.condition === "sore" || entry.condition === "unwell") checkIn.condition = entry.condition;
      if (typeof entry.minutes === "number" && Number.isInteger(entry.minutes) && entry.minutes >= 0 && entry.minutes <= MAX_CHECK_IN_MINUTES) {
        checkIn.minutes = entry.minutes;
      }
      if (Object.keys(checkIn).length) checkIns.push([day, checkIn]);
    }
    settings.checkIns = Object.fromEntries(checkIns.sort(([a], [b]) => a.localeCompare(b)).slice(-60));
  }
  return settings;
}

// Example logs and personal observations always produce separate recommendations.
function trainingSource(rows: Row[]) {
  const hasObservation = (row: Row) => row.payload !== null &&
    (row.kind === "workout" || row.kind === "food" || row.kind === "food_day" || row.kind === "weight");
  const personal = rows.some((row) => !row.sample && hasObservation(row));
  const example = !personal && rows.some((row) => row.sample && hasObservation(row));
  return { personal, example, rows: rows.filter((row) => Boolean(row.sample) === example) };
}

// Use the workout's LA date before its timestamp so edited and backdated records replay on the right day.
function datedWorkouts(rows: Row[], through: string) {
  const latest = new Map<string, Row>();
  for (const row of rows) {
    if (row.kind !== "workout") continue;
    const current = latest.get(row.id);
    if (!current || row.revision > current.revision || (row.revision === current.revision && row.cursor >= current.cursor)) {
      latest.set(row.id, row);
    }
  }
  const seen = new Set<string>();
  return recordsOf([...latest.values()], "workout").filter(({ payload }) => isDay(payload.day) && payload.day <= through)
    .sort((a, b) => a.payload.day.localeCompare(b.payload.day) || timeOf(a.payload.time) - timeOf(b.payload.time) || a.id.localeCompare(b.id))
    .filter(({ payload: workout }) => {
      const key = JSON.stringify([workout.day, timeOf(workout.time), workout.kind, workout.minutes, workout.note,
        workout.intensity, workout.strengthRole ?? "auto", workout.activityName, workout.speedKph, workout.gradePercent, workout.distanceKm,
        [...(workout.muscles ?? [])].sort(), workout.exercises, workout.strengthDetails]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

type SlotProgress = { status: "done" | "skipped"; day: string };

// Replay dated strength sessions and manual changes. The round has its own opening muscle.
function replayCycle(workouts: LogRow<"workout">[], day: string, settings: TrainingCycleSettings,
  classification = trainingClassification(workouts.map(({payload}) => payload))) {
  const firstReorder = settings.actions?.find((action) => action.kind === "reorder");
  let order = firstReorder?.before ?? settings.order ?? [...TRAINING_CYCLE_ORDER];
  const openingSlot = () => order.find((slot) => slot !== "extra");
  let roundOpening = openingSlot();
  let previousOpening: string | undefined;
  const extraMuscles = settings.extraMuscles ?? DEFAULT_EXTRA_MUSCLES;
  const progress = new Map<TrainingCycleSlot, SlotProgress>();
  const countedToday = new Set<TrainingCycleSlot>();
  const extraWorkoutIds = new Set<string>();
  const coreComplete = () => coreSlots.every(slot => progress.get(slot)?.status === "done");
  const pendingSlot = () => order.find(slot => slot !== "extra" && !progress.has(slot))
    ?? (coreComplete() && !progress.has("extra") ? "extra" : undefined);
  const { roles, mainMuscles } = classification;
  const exercises = workouts.filter(({ payload }) => roles.get(payload) === "main").map(({ id, payload }) => ({
    day: payload.day, time: timeOf(payload.time), kind: "workout" as const, id, payload,
  }));
  const actions = (settings.actions ?? []).filter((action) => action.day <= day);
  const events = [...exercises, ...actions].sort((a, b) => a.day.localeCompare(b.day) || a.time - b.time);
  let countedDay = "";
  let extraCompletedOnDay = false;
  let mainCompletedOnDay = false;
  function startRound() {
    progress.clear();
    previousOpening = undefined;
    roundOpening = openingSlot();
  }
  for (const event of events) {
    if (event.day !== countedDay) {
      countedToday.clear();
      countedDay = event.day;
    }
    if (event.kind === "reorder") {
      order = event.order;
      if (!coreSlots.some((slot) => progress.get(slot)?.status === "done")) roundOpening = openingSlot();
      continue;
    }
    if (event.kind === "reset") {
      startRound();
      countedToday.clear();
      continue;
    }
    if (event.kind === "skip") {
      if (!pendingSlot()) startRound();
      if (!progress.has(event.slot)) progress.set(event.slot, { status: "skipped", day: event.day });
      continue;
    }
    const pending = pendingSlot();
    const dueExtra = pending === "extra";
    const fullExtra = dueExtra && matchesFullExtra(event.payload, extraMuscles);
    if (fullExtra) mainMuscles.set(event.payload, new Set(workoutMuscles(event.payload)));
    const muscles = [...(mainMuscles.get(event.payload) ?? [])];
    // Unallocated mixed work never clears an unfinished round. After a finished
    // round it can mark the next boundary, without awarding a primary slot.
    if (!muscles.length && coreComplete() && roundOpening && workoutMuscles(event.payload).includes(roundOpening)
        && coreSlots.every(slot => progress.get(slot)!.day < event.day)) {
      startRound();
      previousOpening = event.day;
      continue;
    }
    const main = coreSlots.filter((slot) => muscles.includes(slot));
    const freshMain = main.filter((slot) => !countedToday.has(slot));
    const matchesExtra = extraMuscles.some((muscle) => muscles.includes(muscle));
    const hasExtra = matchesExtra && !countedToday.has("extra");
    // When the extra is due, a dedicated workout for it takes that slot only.
    const explicitExtra = explicitRotationExtra(event.payload);
    if (explicitExtra && !hasExtra) {
      if (matchesExtra) extraWorkoutIds.add(event.id);
      continue;
    }
    const dedicatedExtra = hasExtra && (explicitExtra || (main.length === 0 && (dueExtra || event.payload.strengthRole === "main")) ||
      (dueExtra && main.every((slot) => extraMuscles.includes(slot) && progress.has(slot))));
    if (!freshMain.length && !dedicatedExtra) continue;
    if (dedicatedExtra) extraWorkoutIds.add(event.id);
    // A first completion out of order preserves the other muscles in this round.
    // A repeat of its opener on another day still starts a new round.
    const nextOpening = coreComplete() ? openingSlot() : roundOpening;
    const earlier = nextOpening && (progress.get(nextOpening)?.day ?? previousOpening);
    if (!pending || (!dedicatedExtra && nextOpening && freshMain.includes(nextOpening)
      && earlier && earlier < event.day)) startRound();
    // Keep the selected day's actual extra work even if a later event changes the round.
    if (event.day === day) {
      if (dedicatedExtra) extraCompletedOnDay = true;
      else mainCompletedOnDay = true;
    }
    const completed = dedicatedExtra ? ["extra" as const] : freshMain;
    for (const slot of completed) {
      progress.set(slot, { status: "done", day: event.day });
      countedToday.add(slot);
    }
    if (dedicatedExtra) for (const slot of main) countedToday.add(slot);
  }
  return {
    order, extraMuscles, extraLabel: settings.extraLabel,
    slots: order.map((slot) => ({ slot, progress: progress.get(slot) })),
    next: pendingSlot() ?? openingSlot() ?? "chest", roundComplete: pendingSlot() === undefined,
    extraOnlyOnDay: extraCompletedOnDay && !mainCompletedOnDay, extraWorkoutIds,
  };
}

export type TrainingCycle = ReturnType<typeof trainingCycle>;

export function trainingCycle(rows: Row[], day: string, settings?: TrainingCycleSettings) {
  const source = trainingSource(rows);
  return { ...replayCycle(datedWorkouts(source.rows, day), day, normalizeTrainingCycleSettings(settings) ?? {}), example: source.example };
}

export type TrainingType = "main" | "small" | "extra" | "basketball" | "cardio";
export type ClassifiedWorkout = { row: LogRow<"workout">; type: TrainingType; mainMuscles?: Muscle[] };

// Use the same replay for the calendar and chart, including extras in earlier rounds.
export function classifiedWorkouts(rows: Row[], through: string, settings?: TrainingCycleSettings): ClassifiedWorkout[] {
  const source = trainingSource(rows);
  const workouts = datedWorkouts(source.rows, through);
  const classification = trainingClassification(workouts.map(({ payload }) => payload));
  const { extraWorkoutIds } = replayCycle(workouts, through, normalizeTrainingCycleSettings(settings) ?? {}, classification);
  const { roles, mainMuscles } = classification;
  return workouts.map((row) => {
    const { payload } = row;
    const type = payload.kind === "basketball" ? "basketball" : payload.kind !== "strength" ? "cardio"
      : extraWorkoutIds.has(row.id) ? "extra" : roles.get(payload) === "accessory" ? "small" : "main";
    return { row, type, mainMuscles: [...(mainMuscles.get(payload) ?? [])] };
  });
}

// Compare only the same exercise and setup, using separate training dates.
function strengthEvidence(workouts: LogRow<"workout">[], day: string, target: Muscle[], links: Profile["strengthHistoryLinks"]) {
  const weekStart = shiftDay(day, -6);
  const previousStart = shiftDay(day, -13);
  const entries = strengthEntries(workouts, day, links).filter(({ day: date }) => date >= shiftDay(day, -29));
  const workload = (selected: StrengthEntry[]) => {
    const detailed = selected.filter(({ move }) => workingSets(move).length > 0);
    const loaded = detailed.flatMap(({ move }) => {
      const volume = sessionVolume(move);
      return volume === null ? [] : [volume];
    });
    return { days: new Set(detailed.map(({ day }) => day)).size,
      sets: detailed.length ? detailed.reduce((total, { move }) => total + workingSets(move).length, 0) : null,
      volume: loaded.length ? loaded.reduce((total, value) => total + value, 0) : null };
  };
  const recent = workload(entries.filter(({ day }) => day >= weekStart));
  const previous = workload(entries.filter(({ day }) => day >= previousStart && day < weekStart));
  const volumeUp = recent.days >= 2 && previous.days >= 2 && recent.sets! >= previous.sets! * 1.4 && recent.sets! - previous.sets! >= 4;
  const bySetup = new Map<string, StrengthEntry[]>();
  for (const entry of entries) {
    const setup = strengthHistorySetup(entry.move);
    if (!setup) continue;
    const key = JSON.stringify([entry.move.exerciseId, setup]);
    const same = bySetup.get(key) ?? [];
    same.push(entry);
    bySetup.set(key, same);
  }
  const declining = [...bySetup.values()].find((series) => series[0].day >= weekStart && target.includes(series[0].move.muscle)
    && progressionTrend(series).status === "declining");
  return { recent, previous, volumeUp, weaker: declining?.[0].move.name ?? null };
}

// Use each metric's own available nights when comparing it with the person's recent baseline.
function sleepEvidence(nights: Night[], profile: Profile, day: string) {
  const baselineStart = shiftDay(day, -21);
  const weekStart = shiftDay(day, -6);
  const byDate = new Map<string, Night>();
  for (const night of nights) {
    if (!isDay(night.day) || night.day < baselineStart || night.day > day || !Number.isFinite(night.asleep_minutes)
      || night.asleep_minutes <= 0 || !(Date.parse(night.end_at) > Date.parse(night.start_at))) continue;
    const earlier = byDate.get(night.day);
    if (!earlier || night.observed_at >= earlier.observed_at) byDate.set(night.day, night);
  }
  const current = byDate.get(day);
  const prior = [...byDate.values()].filter((night) => night.day < day);
  const recent = [...byDate.values()].filter((night) => night.day >= weekStart);
  const goal = profile.sleepGoalMinutes;
  const reference = goal && goal > 0 ? goal : prior.length >= 5 ? mean(prior.map((night) => night.asleep_minutes)) : null;
  const sleepDelta = current && reference !== null ? current.asleep_minutes - reference : null;
  const weeklyDelta = recent.length >= 4 && reference !== null ? mean(recent.map((night) => night.asleep_minutes))! - reference : null;
  const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  };
  const vital = (key: "resting_hr" | "hrv_ms") => {
    const values = (source: Night[]) => source.flatMap((night) => {
      const value = night[key];
      return typeof value === "number" && Number.isFinite(value) && value > 0 ? [value] : [];
    });
    const older = values(prior.filter((night) => night.day < weekStart));
    const samples = older.length >= 5 ? older : values(prior);
    if (samples.length < 5) return null;
    const baseline = median(samples);
    const spread = median(samples.map((sample) => Math.abs(sample - baseline)));
    const threshold = key === "resting_hr" ? Math.max(5, baseline * .08, spread * 3)
      : Math.max(baseline * .2, spread * 3);
    const isChanged = (value: number) => (key === "resting_hr" ? value - baseline : baseline - value) >= threshold;
    const value = values(current ? [current] : [])[0] ?? null;
    const lastThree = values(recent.filter((night) => night.day >= shiftDay(day, -2)));
    const changed = value !== null && isChanged(value);
    return { value, baseline, nights: samples.length, changed, repeated: lastThree.filter(isChanged).length >= 2 };
  };
  const heartRate = vital("resting_hr");
  const hrv = vital("hrv_ms");
  return { minutes: current?.asleep_minutes ?? null, recorded: recent.length, reference, sleepDelta, weeklyDelta, heartRate, hrv,
    shortNight: sleepDelta !== null && sleepDelta <= -45, veryShortNight: sleepDelta !== null && sleepDelta <= -90,
    shortWeek: weeklyDelta !== null && weeklyDelta <= -45,
    higherHeartRate: Boolean(heartRate?.changed || heartRate?.repeated), lowerHrv: Boolean(hrv?.changed || hrv?.repeated),
    persistentVitals: Boolean(heartRate?.repeated || hrv?.repeated) };
}

// Complete days with saved targets can provide nutrition context for recovery.
function foodEvidence(rows: Row[], profile: Profile, day: string, today: string, steps?: StepIndex) {
  const days = calendarStats(rows, profile, shiftDay(day, -6), day, today, undefined, steps).days;
  const compared = days.flatMap(({ day, foodComplete, targetSaved, nutritionIntake, nutritionTarget }) =>
    foodComplete && targetSaved && nutritionIntake && nutritionTarget ? [{ day, intake: nutritionIntake, target: nutritionTarget }] : []);
  const lowCalories = compared.filter(({ intake, target }) => intake.kcal < target.kcal * 0.8).length;
  const lowProtein = compared.filter(({ intake, target }) => intake.protein < proteinAdviceFloor(target.protein)).length;
  const excessiveDeficit = days.filter(({ foodComplete, shortfall }) => foodComplete && shortfall !== null
    && shortfall > deficitGoal(profile).max + 250).length;
  const selected = days.at(-1);
  return { count: compared.length, lowCalories, lowProtein, excessiveDeficit, earlierLow: excessiveDeficit >= 2 || (compared.length >= 3 &&
    (lowCalories * 2 > compared.length || lowProtein * 2 > compared.length)),
    selected: selected?.nutritionIntake ? { intake: selected.nutritionIntake, target: selected.nutritionTarget, complete: selected.foodComplete } : null };
}

type AdviceReason = "fatigue" | "condition" | "no-time" | "short-time" | "sleep" | "resting-heart-rate" | "hrv"
  | "strength-streak" | "vigorous-basketball" | "same-muscle" | "basketball" | "cardio" | "accessory-load"
  | "frequency" | "workload" | "performance" | "nutrition";
type AdviceKind = "completed" | "rest" | "light" | "conditional" | "strength";

const isCardio = (workout: Workout) => workout.kind !== "strength" && workout.kind !== "basketball";
const demandingCardio = (workout: Workout) => isCardio(workout) && hasRecoveryLoad(workout);

// Display known groups once, in the same order as the training log.
function recordedMuscles(workouts: Workout[]) {
  const recorded = new Set(workouts.flatMap(workoutMuscles));
  return MUSCLES.filter((muscle) => recorded.has(muscle));
}

// Read the current log without adding, rescheduling, or changing a workout.
export function recommendTraining({ rows, profile, nights, day: selected, today, demoSleep = false, sleepCurrent = true, steps }: {
  rows: Row[]; profile: Profile; nights: Night[]; day: string; today: string; demoSleep?: boolean; sleepCurrent?: boolean; steps?: StepIndex;
}) {
  const day = isDay(selected) && selected <= today ? selected : today;
  const source = trainingSource(rows);
  const settings = (demoSleep ? undefined : normalizeTrainingCycleSettings(profile.trainingCycle)) ?? {};
  const workouts = datedWorkouts(source.rows, day);
  const payloads = workouts.map(({payload}) => payload);
  const classification = trainingClassification(payloads);
  const cycle = { ...replayCycle(workouts, day, settings, classification), example: source.example };
  const target = cycle.next === "extra" ? cycle.extraMuscles : [cycle.next];
  const strength = workouts.filter(({ payload }) => payload.kind === "strength");
  const mainStrength: LogRow<"workout">[] = [];
  const loadedStrength: LogRow<"workout">[] = [];
  const loadedMainDates = new Set<string>();
  const loadedAccessoryDates = new Set<string>();
  const { roles, mainMuscles } = classification;
  for (const row of strength) {
    const role = roles.get(row.payload)!;
    if (role === "cardio") continue;
    const loaded = hasRecoveryLoad(row.payload, role);
    if (role === "main") mainStrength.push(row);
    if (!loaded) continue;
    loadedStrength.push(row);
    (role === "main" ? loadedMainDates : loadedAccessoryDates).add(row.payload.day);
  }
  const todaysStrength = mainStrength.filter(({ payload }) => payload.day === day).map(({ payload }) => payload);
  const basketball = workouts.findLast(({ payload }) => payload.kind === "basketball")?.payload.day ?? null;
  const hardBasketball = workouts.findLast(({ payload }) => payload.kind === "basketball" && payload.intensity === "vigorous")?.payload.day;
  const cardio = workouts.findLast(({ payload }) => isCardio(payload))?.payload.day ?? null;
  const lastHardCardio = workouts.findLast(({ payload }) => demandingCardio(payload))?.payload.day;
  const daysSince = (date: string | null | undefined) => date ? dayIndex(day) - dayIndex(date) : Infinity;
  const muscleDates = Object.fromEntries(MUSCLES.map((muscle) => {
    const matched = strength.filter(({ payload }) => workoutMuscles(payload).includes(muscle));
    const days = [...new Set(matched.map(({ payload }) => payload.day))];
    return [muscle, { last: days.findLast((date) => date < day) ?? null,
      week: days.filter((date) => daysSince(date) < 7).length, month: days.filter((date) => daysSince(date) < 30).length }];
  })) as Record<Muscle, { last: string | null; week: number; month: number }>;
  const sessions = trainingSessions(payloads, payloads, classification);
  const todayStrength = strength.filter(({ payload }) => payload.day === day).map(({ payload }) => payload);
  const mainToday = sessions.mainDays.has(day);
  const completedMuscles = MUSCLES.filter(m => todayStrength.some(w => mainMuscles.get(w)?.has(m)));
  const accessoryMuscles = recordedMuscles(todayStrength).filter(m => !completedMuscles.includes(m));
  const trainingDays = [...sessions.mainDays];
  const consecutive = precedingMainStreak(sessions.mainDays, day);
  const loadedStreak = consecutive >= 3 && [1, 2, 3].filter((offset) => loadedMainDates.has(shiftDay(day, -offset))).length >= 2;
  const week = trainingDays.filter((date) => daysSince(date) < 7).length;
  const month = trainingDays.filter((date) => daysSince(date) < 30).length;
  const workload = strengthEvidence(strength, day, target, profile.strengthHistoryLinks);
  const exampleSleep = demoSleep && !source.personal;
  const sleep = sleepEvidence(sleepCurrent && (demoSleep ? exampleSleep : !source.example) ? nights : [], profile, day);
  const continuityConcern = sleepCurrent && (!source.example || exampleSleep) && sleepQuality(nights, profile, source.rows, day).recoveryConcern;
  const nutrition = foodEvidence(source.rows, profile, day, today, steps);
  const checkIn = settings.checkIns?.[day] ?? {};
  const reasons: AdviceReason[] = [];
  const sameMuscle = loadedStrength.some(({ payload }) => daysSince(payload.day) === 1
    && workoutMuscles(payload).some((muscle) => target.includes(muscle)));
  const recentBasketball = daysSince(basketball) <= 1 && (target.includes("legs") || basketball === day);
  const recentCardio = daysSince(lastHardCardio) <= 1 && (target.includes("legs") || lastHardCardio === day);
  const recentHardBasketball = daysSince(hardBasketball) <= 1;
  const recentAccessoryLoad = loadedAccessoryDates.has(day) || loadedAccessoryDates.has(shiftDay(day, -1));
  const recentLoad = sameMuscle || recentBasketball || recentCardio || recentHardBasketball || recentAccessoryLoad;
  const shortSleep = sleep.shortNight || sleep.shortWeek;
  const physiologicalSignals = Number(shortSleep) + Number(sleep.higherHeartRate) + Number(sleep.lowerHrv);
  // An isolated wearable reading calls for a check-in. Combine it with recent load or another signal before reducing the plan.
  const recoverySignal = shortSleep || physiologicalSignals >= 2 || sleep.persistentVitals;
  const frequent = [...loadedMainDates].filter((date) => daysSince(date) < 7).length >= 5
    && (month <= 14 || recoverySignal);

  if (checkIn.fatigue === "moderate" || checkIn.fatigue === "high") reasons.push("fatigue");
  if (checkIn.minutes === 0) reasons.push("no-time");
  else if (checkIn.minutes !== undefined && checkIn.minutes < 20) reasons.push("short-time");
  if (sleep.shortNight || sleep.shortWeek) reasons.push("sleep");
  if (sleep.higherHeartRate) reasons.push("resting-heart-rate");
  if (sleep.lowerHrv) reasons.push("hrv");
  if (sameMuscle) reasons.push("same-muscle");
  if (recentHardBasketball) reasons.push("vigorous-basketball");
  else if (recentBasketball) reasons.push("basketball");
  if (consecutive >= 2) reasons.push("strength-streak");
  if (recentCardio) reasons.push("cardio");
  if (recentAccessoryLoad) reasons.push("accessory-load");
  if (frequent) reasons.push("frequency");
  if (continuityConcern && (recentLoad || workload.volumeUp || consecutive >= 2) && !reasons.includes("sleep")) reasons.push("sleep");
  if (workload.volumeUp) reasons.push("workload");
  if (workload.weaker) reasons.push("performance");
  if (nutrition.earlierLow) reasons.push("nutrition");

  if (checkIn.condition === "sore" || checkIn.condition === "unwell") reasons.unshift("condition");
  const recoveryAfterTwo = consecutive >= 2 && (recoverySignal || recentHardBasketball ||
    workload.volumeUp || workload.weaker !== null || checkIn.condition === "sore" || checkIn.fatigue === "moderate");
  const rest = loadedStreak || (consecutive >= 2 && recoverySignal) || checkIn.minutes === 0 || checkIn.fatigue === "high" || checkIn.condition === "unwell" || sleep.veryShortNight || physiologicalSignals >= 2
    || ((recentLoad || frequent) && (recoverySignal || checkIn.fatigue === "moderate"));
  const light = recoveryAfterTwo || (continuityConcern && (recentLoad || workload.volumeUp || consecutive >= 2)) || recentLoad || frequent || workload.volumeUp || workload.weaker !== null || nutrition.earlierLow || recoverySignal
    || checkIn.fatigue === "moderate" || checkIn.condition === "sore" || (checkIn.minutes !== undefined && checkIn.minutes < 20);
  const unknown = checkIn.fatigue === undefined || checkIn.minutes === undefined;
  const advice: AdviceKind = mainToday ? "completed" : rest ? "rest" : light ? "light" : unknown ? "conditional" : "strength";
  // A pending, infrequently logged muscle can move up for this recommendation without editing the rotation.
  const legCoverage = muscleDates.legs;
  const alternate = advice === "strength" && checkIn.condition === "normal" && month >= 6
    && cycle.next !== "legs" && cycle.next !== "extra" && cycle.slots.some(({ slot, progress }) => slot === "legs" && !progress)
    && legCoverage.week === 0 && legCoverage.month <= 1 && daysSince(basketball) > 1 && daysSince(lastHardCardio) > 1
    ? "legs" as const : null;
  const optionalCardio = todaysStrength.length > 0 && checkIn.condition === "normal" && checkIn.fatigue === "low"
    && (checkIn.minutes ?? 0) >= 25 && !rest && !light && daysSince(basketball) > 1 && daysSince(lastHardCardio) > 1
    && !todaysStrength.some((workout) => workoutMuscles(workout).includes("legs"));
  return { day, cycle, target, advice, reasons, light, checkIn, alternate, optionalCardio, example: source.example || exampleSleep,
    extraCompleted: cycle.extraOnlyOnDay,
    lightPractice: isLightTrainingDay(todayStrength, mainToday),
    accessoryMuscles: accessoryMuscles.length ? accessoryMuscles : null,
    completed: { strength: mainToday, muscles: completedMuscles,
      basketball: basketball === day, cardio: cardio === day },
    evidence: { week, month, consecutive, sessions: { logged: sessions.logged, main: sessions.main.length,
      recovery: sessions.recovery.length }, loadedStreak, muscleDates, basketball, cardio, workload, sleep, nutrition } };
}

export type TrainingAdvice = ReturnType<typeof recommendTraining>;
