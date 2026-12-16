import { shiftDay, weekStart } from "./dates.ts";
import type { Language } from "./locale.ts";
import { TRAINING_TYPES } from "./calendar-training.ts";
import { classifiedWorkouts, type TrainingType } from "./training-cycle.ts";
import { MUSCLES, workoutMuscles, type LogRow, type Muscle } from "./model.ts";

type StrengthDuration = { muscles: Muscle[]; mainMuscles?: Muscle[]; type: TrainingType; minutes: number | null };
const durationBucket = (day: string) => ({ day, minutes: TRAINING_TYPES.map(() => 0), timed: 0, untimed: 0, strength: [] as StrengthDuration[] });

// Keep recorded durations in minutes and format only the displayed values.
export function formatWorkoutDuration(minutes: number, language: Language, compact = false) {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (language === "en") return hours ? `${hours}h${rest ? `${compact ? "" : " "}${rest}m` : ""}` : `${total}m`;
  // Bar labels have little room, so compact Chinese shows hours with one decimal (1.5 小时).
  if (compact && hours) return `${Math.round(total / 6) / 10} 小时`;
  return hours ? `${hours} 小时${rest ? ` ${rest} 分` : ""}` : `${total} 分`;
}

// Use regular half-hour or whole-hour increments for readable axes.
export function workoutDurationTicks(peak: number) {
  const step = [30, 60, 120, 180, 240, 360, 480, 720].find((candidate) => peak <= candidate * 4)
    ?? Math.ceil(peak / 240) * 60;
  const intervals = Math.max(2, Math.ceil(peak / step));
  return Array.from({ length: intervals + 1 }, (_, i) => i * step);
}

// Accumulate the selected Monday–Sunday week alongside the existing weekly totals.
export function workoutAnalytics(rows: LogRow<"workout">[], today: string, muscleRange: "week" | 7 | 30, dailyStart = weekStart(today),
  classified = classifiedWorkouts(rows, today)) {
  const start = weekStart(today);
  const workouts = classified.map(({ row }) => row.payload);
  const countDays = (from: string) => new Set(workouts.filter(({ day }) => day >= from).map(({ day }) => day)).size;
  const buckets = Array.from({ length: 8 }, (_, i) => durationBucket(shiftDay(start, (i - 7) * 7)));
  const days = Array.from({ length: 7 }, (_, i) => durationBucket(shiftDay(dailyStart, i)));
  const byWeek = new Map(buckets.map((bucket) => [bucket.day, bucket]));
  const byDay = new Map(days.map((bucket) => [bucket.day, bucket]));
  const from = muscleRange === "week" ? start : shiftDay(today, 1 - muscleRange);
  const muscleDates = new Map(MUSCLES.map((muscle) => [muscle, new Set<string>()]));
  for (const { row: { payload: workout }, type, mainMuscles } of classified) {
    if (workout.kind === "strength" && workout.day >= from) {
      for (const muscle of workoutMuscles(workout)) muscleDates.get(muscle)?.add(workout.day);
    }
    const seriesIndex = TRAINING_TYPES.indexOf(type);
    const minutes = workout.minutes;
    const timed = minutes !== null && Number.isFinite(minutes) && minutes >= 0;
    const daily = byDay.get(workout.day);
    if (workout.kind === "strength" && daily) {
      const muscles = MUSCLES.filter((muscle) => workoutMuscles(workout).includes(muscle));
      daily.strength.push({ muscles, mainMuscles, type, minutes: timed ? minutes : null });
    }
    for (const bucket of [byWeek.get(weekStart(workout.day)), daily]) {
      if (!bucket) continue;
      if (!timed) {
        bucket.untimed++;
      } else {
        bucket.minutes[seriesIndex] += minutes;
        bucket.timed++;
      }
    }
  }
  return { buckets, days, week: countDays(shiftDay(today, -6)), month: countDays(shiftDay(today, -29)),
    muscles: MUSCLES.map((muscle) => ({ muscle, days: muscleDates.get(muscle)!.size })) };
}
