import { MUSCLES, MUSCLE_LABELS, WORKOUT_LABELS, workoutMuscles, type Muscle, type Workout } from "./model.ts";
import { translate, type Language } from "./locale.ts";
import type { ClassifiedWorkout, TrainingType } from "./training-cycle.ts";

export const TRAINING_TYPES = ["main", "small", "extra", "basketball", "cardio"] as const;
export const TRAINING_TYPE_LABELS = {
  zh: { main: "主要训练", small: "小练", extra: "加练", basketball: "篮球", cardio: "其他有氧" },
  en: { main: "Main strength", small: "Short strength", extra: "Extra strength", basketball: "Basketball", cardio: "Other cardio" },
};
export type TrainingTag = { type: TrainingType; label: string };

export function trainingGroupLabel(groups: Muscle[], type: TrainingType, language: Language) {
  const en = language === "en";
  const names = groups.map((muscle) => translate(language, MUSCLE_LABELS[muscle]));
  const muscles = names.join(type === "extra" ? (en ? ", " : "、") : (en ? " + " : "＋"));
  if (type === "main") return muscles || (en ? "Strength" : "力量训练");
  const label = TRAINING_TYPE_LABELS[language][type];
  return muscles ? (en ? `${label} · ${muscles}` : label + muscles) : label;
}

// Summarize each type once while keeping every recorded muscle and activity.
export function calendarWorkoutSummary(entries: ClassifiedWorkout[], language: Language) {
  const tags: TrainingTag[] = [];
  for (const type of TRAINING_TYPES) {
    const sessions = entries.filter((entry) => entry.type === type).map(({ row }) => row.payload);
    if (!sessions.length) continue;
    if (type === "basketball") {
      tags.push({ type, label: TRAINING_TYPE_LABELS[language].basketball });
    } else if (type === "cardio") {
      const activities = new Map<string, string>();
      for (const workout of sessions) {
        const name = workout.activityName?.trim();
        const label = workout.kind === "other" && name ? name : translate(language, WORKOUT_LABELS[workout.kind]);
        const key = label.toLowerCase();
        if (!activities.has(key)) activities.set(key, label);
      }
      for (const label of activities.values()) tags.push({ type, label });
    } else {
      const recorded = new Set(sessions.flatMap(workoutMuscles));
      tags.push({ type, label: trainingGroupLabel(MUSCLES.filter((muscle) => recorded.has(muscle)), type, language) });
    }
  }
  const minutes = entries.map(({ row }) => row.payload).filter((workout): workout is Workout & { minutes: number } =>
    workout.minutes !== null && Number.isFinite(workout.minutes) && workout.minutes >= 0);
  return { tags, full: tags.map(({ label }) => label).join(language === "en" ? " + " : "＋"),
    minutes: minutes.length ? minutes.reduce((total, workout) => total + workout.minutes, 0) : null,
    incomplete: minutes.length < entries.length };
}
