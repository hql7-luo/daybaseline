import { sleepClock, type Night, type sleepDay } from "./sleep.ts";

export const SLEEP_SHORTFALL_NOTICE_MINUTES = 45;
export const SCORE_WEIGHTS = { duration: 40, continuity: 25, regularity: 20, stages: 15 } as const;
type Dimension = keyof typeof SCORE_WEIGHTS;
type Stage = "core" | "deep" | "rem";
type Component = { dimension: Dimension; points: number | null; max: number };
type ContinuitySource = "efficiency_and_awake" | "efficiency" | "awake";
type StageTrend = { direction: "higher" | "lower" | null; share: { baseline: number | null; direction: "higher" | "lower" | null } };

export type SleepScore = {
  method: "daybaseline_v1";
  value: number | null;
  rating: "good" | "fair" | "low" | null;
  covered_weight: number;
  components: Component[];
  supplement_credit_minutes: number;
  duration_shortfall_minutes: number | null;
  continuity_source: ContinuitySource | null;
  regularity_nights: number;
  sustained_lower_stages: Stage[];
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const clockMinute = (stamp: string) => {
  const [hour, minute] = sleepClock(stamp).split(":").map(Number);
  return hour * 60 + minute;
};
const signedDistance = (a: number, b: number) => (a - b + 2160) % 1440 - 720;

function median(values: number[]) {
  const ordered = [...values].sort((a, b) => a - b);
  const center = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[center] : (ordered[center - 1] + ordered[center]) / 2;
}

// Compare clock times around midnight, with a small allowance for ordinary personal variation.
function timingFactor(night: Night, earlier: Night[]) {
  return (["start_at", "end_at"] as const).reduce((score, field) => {
    const times = earlier.map((entry) => clockMinute(entry[field]));
    const reference = times[0] + median(times.map((time) => signedDistance(time, times[0])));
    const variation = median(times.map((time) => Math.abs(signedDistance(time, reference))));
    const tolerance = Math.min(60, Math.max(30, variation * 1.5));
    const difference = Math.abs(signedDistance(clockMinute(night[field]), reference));
    return score + clamp(1 - Math.max(0, difference - tolerance) / 180) / 2;
  }, 0);
}

export function calculateSleepScore({
  night, daily, goal, previous, efficiency, awake, stageShares, stages,
}: {
  night: Night | undefined;
  daily: ReturnType<typeof sleepDay> | undefined;
  goal: number;
  previous: Night[];
  efficiency: number | null;
  awake: number | null;
  stageShares: Record<Stage, number | null> | null;
  stages: Record<Stage, StageTrend>;
}): SleepScore {
  const main = daily?.mainMinutes ?? null;
  const validMain = main !== null && main > 0;
  const credit = validMain && !daily?.ambiguous ? Math.min(60, (daily?.extraMinutes ?? 0) * .5) : 0;
  const shortfall = validMain ? Math.max(0, goal - main - credit) : null;
  const hasEfficiency = efficiency !== null;
  const hasAwake = awake !== null;
  const continuitySource = hasEfficiency ? hasAwake ? "efficiency_and_awake" : "efficiency" : hasAwake ? "awake" : null;
  const continuityFactors = [
    ...(hasEfficiency ? [clamp(1 - Math.max(0, 92 - efficiency) / 32)] : []),
    ...(hasAwake ? [clamp(1 - Math.max(0, awake - 12) / 100)] : []),
  ];
  const sustained = (["core", "deep", "rem"] as const).filter((stage) =>
    stages[stage].direction === "lower" && stages[stage].share.direction === "lower" &&
    stageShares?.[stage] != null && stageShares[stage] < stages[stage].share.baseline!);
  const stageCoverage = stageShares !== null && (["core", "deep", "rem"] as const).every((stage) =>
    stageShares[stage] !== null && stages[stage].share.baseline !== null);
  const matchedTiming = night && Date.parse(night.end_at) > Date.parse(night.start_at)
    && previous.length >= 7 && !daily?.ambiguous && !daily?.usesExplicitMain;
  const raw: Record<Dimension, number | null> = {
    // A 45-minute gap costs 16 of the 40 duration points, even with strong scores elsewhere.
    duration: shortfall === null ? null : .6 ** (shortfall / SLEEP_SHORTFALL_NOTICE_MINUTES),
    continuity: continuityFactors.length ? continuityFactors.reduce((sum, rate) => sum + rate, 0) / continuityFactors.length : null,
    regularity: matchedTiming ? timingFactor(night, previous) : null,
    // Wearable stages contribute modestly. One low reading, a higher share or fewer minutes alone cannot deduct points.
    stages: stageCoverage ? 1 - 2 * sustained.length / SCORE_WEIGHTS.stages : null,
  };
  const components = (Object.keys(SCORE_WEIGHTS) as Dimension[]).map((dimension): Component => ({
    dimension, max: SCORE_WEIGHTS[dimension], points: raw[dimension] === null ? null : Math.round(raw[dimension] * SCORE_WEIGHTS[dimension]),
  }));
  const covered = components.reduce((sum, part) => sum + (part.points === null ? 0 : part.max), 0);
  const earned = components.reduce((sum, part) => sum + (part.points ?? 0), 0);
  const value = validMain && covered >= 65 ? Math.round(earned * 100 / covered) : null;
  return { method: "daybaseline_v1", value, rating: value === null ? null : value >= 85 ? "good" : value >= 70 ? "fair" : "low",
    covered_weight: covered, components, supplement_credit_minutes: credit, duration_shortfall_minutes: shortfall,
    continuity_source: continuitySource, regularity_nights: previous.length, sustained_lower_stages: stageCoverage ? sustained : [] };
}
