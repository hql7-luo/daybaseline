import { MUSCLES, MUSCLE_LABELS, workoutMuscles, type Muscle, type Workout } from "./model.ts";
import { translate, type Language } from "./locale.ts";
import { isLightTrainingDay } from "./training-load.ts";
import type { ClassifiedWorkout, TrainingType } from "./training-cycle.ts";

export const TRAINING_TYPES = ["main", "small", "extra", "basketball", "cardio"] as const;
export const TRAINING_TYPE_LABELS = {
  zh: { main: "主要训练", small: "轻度练习", extra: "加练", basketball: "篮球", cardio: "其他有氧" },
  en: { main: "Main strength", small: "Light practice", extra: "Extra strength", basketball: "Basketball", cardio: "Other cardio" },
};
export type TrainingTag = { type: TrainingType | "supplement"; label: string };

export function trainingGroupLabel(groups: Muscle[], type: TrainingType, language: Language) {
  const en = language === "en";
  const names = groups.map((muscle) => translate(language, MUSCLE_LABELS[muscle]));
  const muscles = names.join(type === "extra" ? (en ? ", " : "、") : (en ? " + " : "＋"));
  if (type === "main") return muscles || (en ? "Strength" : "力量训练");
  const label = type === "small" && !en ? "轻练" : TRAINING_TYPE_LABELS[language][type];
  return muscles ? (en ? `${label} · ${muscles}` : label + muscles) : label;
}

// A card summarizes the day. Its detailed workout list still carries individual activities.
export function calendarWorkoutSummary(entries: ClassifiedWorkout[], language: Language) {
  const en = language === "en";
  const workouts = entries.map(({ row }) => row.payload);
  const hasMain = entries.some(({ type }) => type === "main" || type === "extra");
  const lightDay = isLightTrainingDay(workouts, hasMain);
  const tags: TrainingTag[] = [];
  const primaryGroups = new Set(entries.filter(({ type }) => type === "main" || type === "extra")
    .flatMap(({ row }) => workoutMuscles(row.payload)));

  for (const type of ["main", "extra", "small", "basketball", "cardio"] as const) {
    const sessions = entries.filter((entry) => entry.type === type).map(({ row }) => row.payload);
    if (!sessions.length) continue;
    if (type === "basketball" || type === "cardio") {
      tags.push({ type, label: type === "cardio" ? (en ? "Cardio" : "有氧") : TRAINING_TYPE_LABELS[language].basketball });
      continue;
    }
    const actual = new Set(sessions.flatMap(workoutMuscles));
    const groups = MUSCLES.filter((muscle) => actual.has(muscle)
      && (type !== "small" || !primaryGroups.has(muscle)));
    if (type === "small" && !lightDay && !groups.length && actual.size) continue;
    const tagType = type === "small" && !lightDay ? "supplement" : type;
    const unknown = en ? "Muscles unlogged" : "部位未记";
    const prefix = tagType === "extra" ? (en ? "Extra" : "加练")
      : tagType === "small" ? (en ? "Light practice" : "轻练") : "";
    const label = groups.length ? trainingGroupLabel(groups, tagType === "supplement" ? "main" : tagType, language)
      : prefix ? `${prefix} · ${unknown}` : unknown;
    tags.push({ type: tagType, label });
  }
  const minutes = workouts.filter((workout): workout is Workout & { minutes: number } =>
    workout.minutes !== null && Number.isFinite(workout.minutes) && workout.minutes >= 0);
  return { tags, full: tags.map(({ label }) => label).join(language === "en" ? " + " : "＋"),
    minutes: minutes.length ? minutes.reduce((total, workout) => total + workout.minutes, 0) : null,
    incomplete: minutes.length < entries.length };
}
