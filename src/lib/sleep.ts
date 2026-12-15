import { isDay, shiftDay, todayLA, TZ } from "./dates.ts";
import { recordsOf, SLEEP_SEGMENT_KINDS, type SleepSegment, type SleepSegments, type Profile, type Row } from "./model.ts";
import { foodTotals } from "./nutrition.ts";

export type SleepSourceSession = {
  start_at: string; end_at: string; asleep_minutes: number;
  in_bed_minutes?: number | null; awake_minutes?: number | null;
  core_minutes?: number | null; deep_minutes?: number | null; rem_minutes?: number | null;
};

export type Night = {
  day: string;
  start_at: string;
  end_at: string;
  asleep_minutes: number;
  in_bed_minutes?: number | null;
  source_sessions?: SleepSourceSession[] | null;
  core_minutes: number | null;
  deep_minutes: number | null;
  rem_minutes: number | null;
  awake_minutes: number | null;
  resting_hr: number | null;
  hrv_ms: number | null;
  observed_at: string;
};

export type SleepReport = {
  kind: "daily" | "weekly";
  day: string;
  summary: string;
  advice: string;
  trend_30: string | null;
  coverage_days: number | null;
  observed_at: string;
};

export type SleepData = { nights: Night[]; reports: SleepReport[] };
export const EMPTY_SLEEP: SleepData = { nights: [], reports: [] };

export type SleepSyncSummary = {
  latest_received_at: string | null;
  latest_observed_at: string | null;
  latest_wake_day: string | null;
  coverage_7: number;
  coverage_30: number;
};

// A new upload of older nights can leave the latest wake date stale.
export function sleepSyncFreshness(summary: SleepSyncSummary, today: string, now = Date.now()) {
  if (!summary.latest_wake_day) return "empty";
  const lastUpdate = summary.latest_received_at ?? summary.latest_observed_at;
  if (summary.latest_wake_day < shiftDay(today, -2) ||
    (lastUpdate && now - Date.parse(lastUpdate) >= 72 * 60 * 60_000)) return "stale";
  return summary.latest_received_at ? "recent" : "legacy";
}

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const localStamp = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function sleepClock(timestamp: string) {
  return clock.format(new Date(timestamp));
}

export function sleepStamp(timestamp: string) {
  return localStamp.format(new Date(timestamp));
}

const shortParts = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

// Short sync time in Pacific time: "12月14日 10:57" or "Dec 14, 10:57". The day is the local date.
export function sleepShortStamp(timestamp: string, english: boolean) {
  const parts = Object.fromEntries(shortParts.formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value]));
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return english ? `${months[Number(parts.month) - 1]} ${parts.day}, ${parts.hour}:${parts.minute}` : `${parts.month}月${parts.day}日 ${parts.hour}:${parts.minute}`;
}

// Readable Pacific time with the year, for dates that can fall in another year: "2027年5月24日 14:59".
export function sleepLongStamp(timestamp: string, english: boolean) {
  const [day, time] = sleepStamp(timestamp).split(", ");
  const [year, month, date] = day.split("-").map(Number);
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return english ? `${months[month - 1]} ${date}, ${year}, ${time}` : `${year}年${month}月${date}日 ${time}`;
}

export function sleepDuration(minutes: number, english: boolean) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (english) return hours > 0 ? (remainder ? `${hours}h ${remainder}m` : `${hours}h`) : `${remainder}m`;
  return hours > 0 ? (remainder ? `${hours} 小时 ${remainder} 分` : `${hours} 小时`) : `${remainder} 分`;
}

// Use a 24-hour clock across midnight. Rotate the clock at the largest gap.
function clockPattern(stamps: string[]) {
  if (!stamps.length) return null;
  const times = stamps.map((stamp) => {
    const [hours, minutes] = sleepClock(stamp).split(":").map(Number);
    return hours * 60 + minutes;
  }).sort((a, b) => a - b);
  let gap = -1;
  let start = 0;
  for (let i = 0; i < times.length; i++) {
    const next = (i + 1) % times.length;
    const distance = times[next] + (next === 0 ? 1440 : 0) - times[i];
    if (distance > gap) { gap = distance; start = next; }
  }
  const rotated = [...times.slice(start), ...times.slice(0, start).map((value) => value + 1440)];
  const label = (value: number) => {
    const minute = Math.round(value) % 1440;
    return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  };
  const typical = label(rotated.reduce((sum, value) => sum + value, 0) / rotated.length);
  const median = label((rotated[Math.floor((rotated.length - 1) / 2)] + rotated[Math.floor(rotated.length / 2)]) / 2);
  return { typical, median, spread: 1440 - gap };
}

const intervalStamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export function normalizedSleepSegments(day: string, values: unknown): SleepSegments | null {
  if (!isDay(day) || !Array.isArray(values) || values.length > 24) return null;
  const segments: SleepSegment[] = [];
  for (const value of values) {
    if (!value || typeof value !== "object" || !SLEEP_SEGMENT_KINDS.some((kind) => value.kind === kind) ||
      typeof value.startAt !== "string" || typeof value.endAt !== "string" ||
      !intervalStamp.test(value.startAt) || !intervalStamp.test(value.endAt)) return null;
    const start = Date.parse(value.startAt);
    const end = Date.parse(value.endAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 18 * 3600_000 ||
      todayLA(new Date(end)) !== day || todayLA(new Date(start)) < shiftDay(day, -1)) return null;
    segments.push({ kind: value.kind, startAt: new Date(start).toISOString(), endAt: new Date(end).toISOString() });
  }
  return { day, segments: [...new Map(segments.map((item) => [`${item.kind}:${item.startAt}:${item.endAt}`, item])).values()]
    .sort((first, second) => first.startAt.localeCompare(second.startAt)) };
}

export function validSleepSourceSessions(day: string, value: unknown): value is SleepSourceSession[] {
  if (!Array.isArray(value) || value.length > 24) return false;
  return value.every((entry) => {
    if (!entry || typeof entry !== "object" || typeof entry.start_at !== "string" || typeof entry.end_at !== "string" ||
      !intervalStamp.test(entry.start_at) || !intervalStamp.test(entry.end_at)) return false;
    const start = Date.parse(entry.start_at);
    const end = Date.parse(entry.end_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 20 * 3600_000 ||
      todayLA(new Date(end)) !== day) return false;
    const duration = Math.ceil((end - start) / 60_000);
    const minutes = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 1200;
    const { asleep_minutes: sleep, awake_minutes: awake, in_bed_minutes: bed, core_minutes: core, deep_minutes: deep, rem_minutes: rem } = entry;
    return minutes(sleep) && sleep > 0 && sleep + (awake ?? 0) <= duration + 2 && [awake, bed, core, deep, rem].every((v) => v == null || minutes(v)) &&
      (bed == null || bed + 2 >= sleep) && (core ?? 0) + (deep ?? 0) + (rem ?? 0) <= sleep + 2;
  });
}

// Published summaries and individual session readings remain separate.
export function primarySleepSession(night: Night) {
  return night.source_sessions?.find((session) =>
    Math.abs(Date.parse(session.start_at) - Date.parse(night.start_at)) <= 120_000 &&
    Math.abs(Date.parse(session.end_at) - Date.parse(night.end_at)) <= 120_000 &&
    Math.abs(session.asleep_minutes - night.asleep_minutes) <= 2);
}

type Interval = [number, number];
function asleepUnion(intervals: Interval[]) {
  const result: Interval[] = [];
  for (const [start, end] of [...intervals].sort(([a], [b]) => a - b)) {
    const prior = result.at(-1);
    if (prior && start <= prior[1]) prior[1] = Math.max(prior[1], end);
    else result.push([start, end]);
  }
  return result;
}

const intervalMinutes = (intervals: Interval[]) => intervals.reduce((sum, [start, end]) => sum + (end - start) / 60_000, 0);

export function sleepDay(night: Night | undefined, segments: SleepSegment[]) {
  const intervals = (kind: "main" | "extra") => segments.flatMap(({ kind: type, startAt, endAt }): Interval[] =>
    (type === "main") === (kind === "main") ? [[Date.parse(startAt), Date.parse(endAt)]] : []);
  const main = asleepUnion(intervals("main"));
  const extra = intervals("extra");
  const legacyStart = Date.parse(night?.start_at ?? "");
  const legacyEnd = Date.parse(night?.end_at ?? "");
  // If an imported total already includes unidentified sleep, separate supplements conservatively.
  const ambiguous = Boolean(night && night.asleep_minutes > (legacyEnd - legacyStart) / 60_000 + 2 && !main.length);
  const occupied = main.length ? main : legacyEnd > legacyStart ? [[legacyStart, legacyEnd] as Interval] : [];
  const mainMinutes = main.length ? Math.round(intervalMinutes(main)) : night?.asleep_minutes ?? null;
  const explicit = asleepUnion([...occupied, ...extra]);
  const explicitExtra = Math.round(intervalMinutes(explicit) - intervalMinutes(occupied));
  const supplemental: SleepSourceSession[] = [];
  let overlappingSource = false;
  const sourceSessions = [...(night?.source_sessions ?? [])].sort((a, b) => b.asleep_minutes - a.asleep_minutes);
  const overlaps = ([start, end]: Interval, [a, b]: Interval) => Math.min(end, b) > Math.max(start, a);
  const credited = [...explicit];
  for (const session of sourceSessions) {
    if (night && session === primarySleepSession(night)) continue;
    const span: Interval = [Date.parse(session.start_at), Date.parse(session.end_at)];
    if (credited.some(([start, end]) => start <= span[0] && end >= span[1])) continue;
    if (credited.some((entry) => overlaps(entry, span))) { overlappingSource = true; continue; }
    if (ambiguous) continue;
    credited.push(span);
    supplemental.push(session);
  }
  const additional = explicitExtra + supplemental.reduce((sum, session) => sum + session.asleep_minutes, 0);
  const hasSupplements = extra.length > 0 || supplemental.length > 0 || overlappingSource;
  return { mainMinutes, extraMinutes: hasSupplements && ambiguous ? null : additional,
    totalMinutes: mainMinutes === null && !hasSupplements ? null : (mainMinutes ?? 0) + (ambiguous ? 0 : additional),
    recordedSegments: segments.length + supplemental.length, usesExplicitMain: main.length > 0, ambiguous,
    ...(overlappingSource ? { overlappingSource } : {}) };
}

// Missing nights occupy the timeline but never count as zero in averages.
export function sleepTrend(nights: Night[], endDay: string, days: number, rows: Row[] = []) {
  const byDay = new Map(nights.map((night) => [night.day, night]));
  const extra = new Map(recordsOf(rows, "sleep_segments").map(({ payload }) => [payload.day, payload.segments]));
  const slots = Array.from({ length: days }, (_, offset) => {
    const day = shiftDay(endDay, offset + 1 - days);
    const night = byDay.get(day);
    return { day, night, sleep: sleepDay(night, extra.get(day) ?? []) };
  });
  const recorded = slots.flatMap(({ night }) => night ? [night] : []);
  return {
    slots,
    count: recorded.length,
    average: recorded.length ? Math.round(recorded.reduce((sum, night) => sum + night.asleep_minutes, 0) / recorded.length) : null,
    bedtime: clockPattern(recorded.map(({ start_at }) => start_at)),
    wake: clockPattern(recorded.map(({ end_at }) => end_at)),
  };
}

// Keep recommendations tied to logged days. The advice never writes nutrition targets.
export function loggedContext(rows: Row[], profile: Profile, day: string) {
  const start = shiftDay(day, -6);
  const inWeek = (value: string) => value >= start && value <= day;
  const protein = new Map<string, number>();
  for (const { payload } of recordsOf(rows, "food")) {
    if (!inWeek(payload.day)) continue;
    const total = foodTotals(payload)?.total;
    if (total) protein.set(payload.day, (protein.get(payload.day) ?? 0) + total.protein);
  }
  const training = new Set(recordsOf(rows, "workout").filter(({ payload }) => inWeek(payload.day)).map(({ payload }) => payload.day));
  const weights = recordsOf(rows, "weight").filter(({ payload }) => inWeek(payload.day)).map(({ payload }) => payload.kg);
  const foodDays = protein.size;
  const savedTargets = new Map(recordsOf(rows, "food_day").flatMap(({ payload }) =>
    payload.target ? [[payload.day, payload.target.protein] as const] : []));
  const proteinTargetDays = [...protein].filter(([day, grams]) => grams >= (savedTargets.get(day) ?? profile.protein)).length;
  return {
    foodDays, proteinTargetDays,
    trainingDays: training.size,
    weighedDays: weights.length,
    averageKg: weights.length ? weights.reduce((sum, kg) => sum + kg, 0) / weights.length : null,
    trained: training.has(day),
  };
}

// Synthetic examples are independent of all account data and never enter the sync API.
export function sampleSleep(today: string): SleepData {
  const nights: Night[] = [];
  for (let i = 89; i >= 0; i--) {
    if (i === 5 || i === 14 || i === 23 || (i > 29 && i % 9 === 0)) continue;
    const day = shiftDay(today, -i);
    const end = new Date(day + "T15:10:00Z");
    const weekend = i % 7 < 2;
    end.setUTCMinutes(end.getUTCMinutes() + (weekend ? 42 : 0) + (i * 17) % 68);
    const minutes = i % 17 === 4 ? 359 + i % 21 : 405 + (i * 37) % 98;
    const awake = 8 + (i * 7) % 27;
    const start = new Date(end.getTime() - (minutes + awake) * 60_000);
    const deep = 55 + (i * 11) % 29;
    const rem = 84 + (i * 7) % 40;
    const main = {
      start_at: start.toISOString(), end_at: end.toISOString(), asleep_minutes: minutes,
      core_minutes: minutes - deep - rem, deep_minutes: deep, rem_minutes: rem, awake_minutes: awake,
      in_bed_minutes: minutes + awake,
    };
    const nap = i > 0 && i % 13 === 3 ? { start_at: `${day}T22:05:00Z`, end_at: `${day}T22:31:00Z`, asleep_minutes: 24, awake_minutes: 2 } : null;
    nights.push({
      day, ...main,
      ...(nap ? { source_sessions: [main, nap] } : {}),
      resting_hr: 58 + i % 6, hrv_ms: 36 + (i * 2) % 15,
      observed_at: new Date((nap ? Date.parse(nap.end_at) : end.getTime()) + 45 * 60_000).toISOString(),
    });
  }
  return { nights, reports: [] };
}
