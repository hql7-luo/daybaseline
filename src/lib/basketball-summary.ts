import type { ClassifiedWorkout } from "./training-cycle.ts";

// The dashboard's classified sessions already resolve revisions, retries and sample isolation.
// Keep the recorded workout day, even if a late entry was created after midnight.
export function basketballSummary(sessions: readonly ClassifiedWorkout[], day: string) {
  let minutes = 0;
  let missing = false;
  for (const { row: { payload } } of sessions) {
    if (payload.kind !== "basketball" || payload.day !== day) continue;
    const duration = payload.minutes;
    // Match the energy estimator's valid duration range. Never infer time from calories.
    if (duration !== null && Number.isFinite(duration) && duration > 0 && duration <= 1440) {
      minutes += duration;
    } else {
      missing = true;
    }
  }
  return { minutes: minutes || null, partial: minutes > 0 && missing };
}
