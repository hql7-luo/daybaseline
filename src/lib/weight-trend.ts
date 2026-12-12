import { dateRangeLabel, dayIndex, isDay, shiftDay } from "./dates.ts";
import type { Language } from "./locale.ts";
import type { WeighIn } from "./trends.ts";

export type WeightTrendWindow = 14 | 30 | 90;
const minimumReadings = { 14: 6, 30: 10, 90: 22 } as const;
const magnitude = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

// Use the median of slopes between well-separated dates so an isolated weigh-in has less influence.
function estimateWindow(readings: WeighIn[], end: string, windowDays: WeightTrendWindow, requireRecent: boolean) {
  const start = shiftDay(end, 1 - windowDays);
  const samples = readings.filter(({ day }) => day >= start);
  const count = samples.length;
  const midpoint = shiftDay(start, windowDays / 2);
  const earlier = samples.filter(({ day }) => day < midpoint).length;
  const first = samples[0], last = samples.at(-1);
  const minimum = minimumReadings[windowDays];
  const result = { start, end, windowDays, count, kgPerWeek: null, outlying: 0, recentOutlier: false, confidence: "insufficient" } as const;
  if (!first || !last || earlier < minimum / 2 || count - earlier < minimum / 2
    || dayIndex(last.day) - dayIndex(first.day) < Math.floor(windowDays * 2 / 3)
    || (requireRecent && dayIndex(end) - dayIndex(last.day) > 5)) return result;

  const dates = samples.map(({ day, kg }) => ({ index: dayIndex(day), kg }));
  const slopes: number[] = [];
  for (let first = 0; first < dates.length; first++) {
    for (let last = first + 1; last < dates.length; last++) {
      const gap = dates[last].index - dates[first].index;
      if (gap >= Math.floor(windowDays / 4)) slopes.push((dates[last].kg - dates[first].kg) / gap);
    }
  }
  const median = (values: number[]) => {
    const sorted = values.sort((a, b) => a - b);
    return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  };
  const slope = median(slopes);
  const adjusted = dates.map(({ index, kg }) => kg - slope * (index - dates[0].index));
  const recent = adjusted.at(-1)!;
  const center = median(adjusted);
  const tolerance = Math.max(.8, first.kg * .01);
  const outliers = adjusted.filter((kg) => Math.abs(kg - center) > tolerance).length;
  const recentOutlier = Math.abs(recent - center) > tolerance;
  const noisy = recentOutlier || outliers >= Math.max(2, Math.ceil(count / 4));
  return { ...result, outlying: outliers, recentOutlier, kgPerWeek: slope === 0 ? 0 : slope * 7, confidence: noisy ? "limited" as const : "supported" as const };
}

// Dashboard readers prefer a recent 14-day estimate. Calibration requests its exact historical window.
export function currentWeightTrend(weights: WeighIn[], end: string, windowDays?: WeightTrendWindow) {
  const unique = new Map<string, WeighIn>();
  for (const weight of weights) {
    if (isDay(weight.day) && weight.day <= end && Number.isFinite(weight.kg) && weight.kg > 0) unique.set(weight.day, weight);
  }
  const ordered = [...unique.values()].sort((a, b) => a.day.localeCompare(b.day));
  if (windowDays !== undefined) return estimateWindow(ordered, end, windowDays, false);
  const short = estimateWindow(ordered, end, 14, true);
  if (short.confidence === "supported") return short;
  const month = estimateWindow(ordered, end, 30, true);
  return month.confidence === "supported" || short.kgPerWeek === null ? month : short;
}

export function weightTrendLabel(kgPerWeek: number | null, language: Language) {
  const en = language === "en";
  if (kgPerWeek === null) return en ? "Not enough data" : "数据不足";
  if (Math.abs(kgPerWeek) < .1) return en ? "Little change" : "变化不明显";
  const direction = kgPerWeek < 0 ? (en ? "Down" : "下降") : (en ? "Up" : "上升");
  return `${direction} ${magnitude.format(Math.abs(kgPerWeek))} kg/${en ? "week" : "周"}`;
}

export function weightTrendCoverage(trend: ReturnType<typeof currentWeightTrend>, language: Language) {
  const { windowDays, count, confidence } = trend;
  const range = dateRangeLabel(trend.start, trend.end, language);
  return language === "en"
    ? `${windowDays} days (${range}) · ${count} weigh-in${count === 1 ? "" : "s"}${confidence === "limited" ? " · high variation" : ""}`
    : `${windowDays} 天（${range}） · ${count} 次称重${confidence === "limited" ? " · 波动较大" : ""}`;
}
