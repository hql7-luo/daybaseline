import { hourLA, shiftDay, todayLA } from "./dates.ts";
import { eventsInRange } from "./health-events.ts";
import { recordsOf, type Profile, type Row } from "./model.ts";
import { calculateSleepScore } from "./sleep-score.ts";
import { primarySleepSession, sleepClock, sleepDuration, sleepTrend, type Night } from "./sleep.ts";

export const SLEEP_STAGES = ["core", "deep", "rem"] as const;
type Stage = typeof SLEEP_STAGES[number];

const valid = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

// Reconcile rounded source totals for drawing only. Preserve every reported measurement.
export function sleepStages(night: Night) {
  const asleep = valid(night.asleep_minutes);
  const minutes = { core: valid(night.core_minutes), deep: valid(night.deep_minutes), rem: valid(night.rem_minutes) };
  const awake = valid(night.awake_minutes);
  const classified = Object.values(minutes).reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const discrepancy = asleep === null ? null : asleep - classified;
  const incompatible = discrepancy !== null && discrepancy < -2;
  const rounding = discrepancy !== null && discrepancy !== 0 && Math.abs(discrepancy) <= 2 &&
    Object.values(minutes).every((value) => value !== null);
  const unclassified = asleep === null ? null : incompatible ? asleep : Math.max(0, discrepancy ?? 0);
  const drawing = Object.fromEntries(SLEEP_STAGES.map((stage) => [stage,
    incompatible ? 0 : (minutes[stage] ?? 0) * (discrepancy !== null && discrepancy < 0 && classified > 0 ? asleep! / classified : 1),
  ])) as Record<Stage, number>;
  const elapsed = (Date.parse(night.end_at) - Date.parse(night.start_at)) / 60_000;
  // A manually extended total can include another sleep bout outside the original time window.
  const includesAdditionalSleep = asleep !== null && elapsed > 0 && asleep > elapsed + 2;
  const bed = valid(night.in_bed_minutes ?? primarySleepSession(night)?.in_bed_minutes);
  // Only measured time in bed is a denominator for efficiency. Long unexplained gaps may contain separate sleep sessions.
  const sleep_efficiency = asleep !== null && bed !== null && bed > 0 && asleep <= bed + 2 ?
    Math.min(100, asleep / bed * 100) : null;
  const unaccounted = asleep === null ? null : elapsed - asleep - (awake ?? 0);
  const onset_to_wake_share = asleep !== null && elapsed > 0 && unaccounted !== null && unaccounted >= -2
    && unaccounted <= 45 ? Math.min(100, asleep / elapsed * 100) : null;
  return { asleep, minutes, awake, unclassified, drawing, discrepancy, incompatible, rounding, sleep_efficiency,
    onset_to_wake_share, includesAdditionalSleep,
    share: Object.fromEntries(SLEEP_STAGES.map((stage) => [stage,
      asleep && !incompatible && minutes[stage] !== null ? minutes[stage]! / asleep * 100 : null,
    ])) as Record<Stage, number | null> };
}

// Unknown or incompatible stage minutes must stay outside the personal comparison.
function usableShares(phase: ReturnType<typeof sleepStages>) {
  return phase.asleep && phase.unclassified !== null && phase.unclassified <= Math.max(2, phase.asleep * .05)
    && SLEEP_STAGES.every((stage) => phase.share[stage] !== null) ? phase.share : null;
}

function middle(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[index] : (sorted[index - 1] + sorted[index]) / 2;
}

function summarize(values: (number | null)[]) {
  const known = values.filter((value): value is number => value !== null);
  return { known, count: known.length, median: known.length ? middle(known) : null };
}

// Require several readings in both periods. These are product trend filters, not clinical cutoffs.
function comparison(baseline: Night[], recent: Night[], read: (night: Night) => number | null,
  floor: number, relative: number, direction: 1 | -1 | 0) {
  const before = summarize(baseline.map(read));
  const next = summarize(recent.map(read));
  const center = before.count >= 7 ? before.median : null;
  const threshold = center === null ? null : Math.max(floor, center * relative,
    middle(before.known.map((value) => Math.abs(value - center))) * 1.5);
  const delta = center !== null && next.median !== null ? next.median - center : null;
  const sign = delta !== null && delta < 0 ? -1 : 1;
  const changed = center !== null && threshold !== null && next.count >= 4 && delta !== null &&
    (direction === 0 || direction === sign) && delta * sign >= threshold &&
    next.known.filter((value) => (value - center) * sign >= threshold).length >= 3;
  return { baseline: center, baseline_nights: before.count, recent: next.median, recent_nights: next.count,
    changed, direction: changed ? (sign === -1 ? "lower" as const : "higher" as const) : null };

}

export type SleepFinding = "short-night" | "short-week" | "rem-lower" | "rem-higher" | "deep-lower" | "deep-higher" | "core-lower" | "core-higher" | "continuity" | "night-continuity" | "bedtime" | "wake-time" | "vitals" | "steady" | "limited";

export function sleepQuality(nights: Night[], profile: Profile, rows: Row[], day: string) {
  const week = sleepTrend(nights, day, 7, rows);
  const month = sleepTrend(nights, day, 30, rows);
  const short = sleepTrend(nights, day, 3, rows);
  const recent = week.slots.flatMap(({ night }) => night ? [night] : []);
  const baseline = month.slots.slice(0, -7).flatMap(({ night }) => night ? [night] : []);
  const prior = sleepTrend(baseline, shiftDay(day, -7), 23);
  const night = week.slots.at(-1)?.night;
  const phases = night ? sleepStages(night) : null;
  const dailySleep = week.slots.at(-1)?.sleep;
  const goal = valid(profile.sleepGoalMinutes) || 420;
  const total = comparison(baseline, recent, (n) => valid(n.asleep_minutes), 30, .07, 0);
  const stages = (stage: Stage, minutesFloor: number, shareFloor: number) => {
    const minutes = comparison(baseline, recent, (n) => {
      const phase = sleepStages(n);
      return phase.incompatible ? null : phase.minutes[stage];
    }, minutesFloor, .15, 0);
    // Compare shares only on nights with a usable stage breakdown to reduce device coverage bias.
    const share = comparison(baseline, recent, (n) =>
      usableShares(sleepStages(n))?.[stage] ?? null, shareFloor, .12, 0);
    const interpretation: "composition" | "duration" | "minutes_only" | null = share.changed ? "composition" : minutes.changed &&
      minutes.direction === total.direction && share.baseline !== null && share.recent_nights >= 4 ? "duration" :
      minutes.changed ? "minutes_only" : null;
    return { ...minutes, share, interpretation };
  };
  const core = stages("core", 28, 6);
  const deep = stages("deep", 15, 4);
  const rem = stages("rem", 18, 4);
  const awake = comparison(baseline, recent, (n) => valid(n.awake_minutes), 12, .35, 1);
  const efficiency = comparison(baseline, recent, (n) => sleepStages(n).sleep_efficiency, 5, .05, -1);
  const asleepShare = comparison(baseline, recent, (n) => sleepStages(n).onset_to_wake_share, 5, .05, -1);
  const heart = comparison(baseline, recent, (n) => valid(n.resting_hr) || null, 4, .06, 1);
  const hrv = comparison(baseline, recent, (n) => valid(n.hrv_ms) || null, 6, .16, -1);
  const timing = ("bedtime wake".split(" ") as ("bedtime" | "wake")[]).flatMap((key) => {
    const spread = week[key]?.spread;
    const priorSpread = prior[key]?.spread;
    return recent.length >= 4 && baseline.length >= 7 && spread !== undefined && priorSpread !== undefined && spread >= priorSpread + 60
      ? [{ key, change: spread - priorSpread }] : [];
  }).sort((a, b) => b.change - a.change);
  const contextStart = shiftDay(day, -6);
  const sessions = recordsOf(rows, "workout").filter(({ payload }) => payload.day >= contextStart && payload.day <= day &&
    ((typeof payload.minutes === "number" && payload.minutes >= 30) || payload.intensity === "vigorous"));
  const events = [...new Set(eventsInRange(rows, contextStart, day).map(({ payload }) => payload.category))];
  const recoveryConcern = (heart.changed && hrv.changed) || (awake.changed && (efficiency.changed || asleepShare.changed));
  const earlierTiming = month.slots.slice(0, -1).flatMap(({ night: earlier, sleep }) =>
    earlier && !sleep.ambiguous && !sleep.usesExplicitMain && Date.parse(earlier.end_at) > Date.parse(earlier.start_at) ? [earlier] : []);
  const primaryMeasures = phases && !dailySleep?.usesExplicitMain && !dailySleep?.ambiguous && !phases.includesAdditionalSleep ? phases : null;
  const awakeWithinSleep = night && primaryMeasures && primaryMeasures.awake !== null &&
    night.asleep_minutes + primaryMeasures.awake <= (Date.parse(night.end_at) - Date.parse(night.start_at)) / 60_000 + 2
      ? primaryMeasures.awake : null;
  const score = calculateSleepScore({ night, daily: dailySleep, goal, previous: earlierTiming,
    efficiency: primaryMeasures?.sleep_efficiency ?? null, awake: awakeWithinSleep,
    stageShares: primaryMeasures && usableShares(primaryMeasures), stages: { core, deep, rem } });
  const continuityPoints = score.components.find(({ dimension }) => dimension === "continuity")?.points;
  const findings: SleepFinding[] = [];
  if (dailySleep?.mainMinutes != null && dailySleep.mainMinutes <= goal - 45) findings.push("short-night");
  else if (week.count >= 4 && week.average !== null && week.average <= goal - 30) findings.push("short-week");
  if (heart.changed && hrv.changed) findings.push("vitals");
  if (awake.changed || efficiency.changed || asleepShare.changed) findings.push("continuity");
  else if (continuityPoints != null && continuityPoints <= 19) findings.push("night-continuity");
  for (const { key } of timing) findings.push(key === "bedtime" ? "bedtime" : "wake-time");
  const measures = { total, core, deep, rem, awake, efficiency, asleepShare, heart, hrv };
  const changes = SLEEP_STAGES.filter((stage) => measures[stage].interpretation === "composition").sort((a, b) =>
    Math.abs(measures[b].share.recent! - measures[b].share.baseline!) - Math.abs(measures[a].share.recent! - measures[a].share.baseline!));
  for (const stage of changes) findings.push(`${stage}-${measures[stage].share.direction!}`);
  if (!findings.length) findings.push(week.count >= 4 && baseline.length >= 7 && week.average !== null && week.average >= goal - 30 ? "steady" : "limited");
  return { date: day, night_recorded: Boolean(night), last_recorded_date: month.slots.findLast((slot) => slot.night)?.day ?? null, goal_minutes: goal, phases,
    windows: [{ days: 7, nights: week.count, average_minutes: week.average, bedtime: week.bedtime, wake: week.wake },
      { days: 30, nights: month.count, average_minutes: month.average, bedtime: month.bedtime, wake: month.wake },
      { days: 3, nights: short.count, average_minutes: short.average, bedtime: short.bedtime, wake: short.wake }],
    baseline_nights: baseline.length, measures, daily_sleep: dailySleep,
    context: { loaded_sessions_7_days: sessions.length, events }, findings, recoveryConcern, score };
}

export const sleepFindingCopy: Record<SleepFinding, readonly [string, string]> = {
  "short-night": ["昨晚明显低于个人睡眠目标，今晚优先留足睡眠时间。", "Last night was well below your goal. Leave more time for sleep tonight."],
  "short-week": ["近一周平均睡眠低于个人目标，优先留出稳定的睡眠窗口。", "Average sleep this week was below your goal. Protect a consistent sleep window."],
  "rem-lower": ["近一周 REM 占比持续低于个人基线。", "Estimated REM share has been below your baseline on several nights."],
  "rem-higher": ["近一周 REM 占比持续高于个人基线。", "Estimated REM share has been above your baseline on several nights."],
  "deep-lower": ["近一周深睡占比持续低于个人基线。", "Estimated deep sleep share has been below your baseline on several nights."],
  "deep-higher": ["近一周深睡占比持续高于个人基线。", "Estimated deep sleep share has been above your baseline on several nights."],
  "core-lower": ["近一周核心睡眠占比持续低于个人基线。", "Estimated core sleep share has been below your baseline on several nights."],
  "core-higher": ["近一周核心睡眠占比持续高于个人基线。", "Estimated core sleep share has been above your baseline on several nights."],
  continuity: ["近期清醒时间增加或区间睡眠占比下降，睡眠可能更容易中断。", "More awake time or a lower asleep share suggests less continuous sleep."],
  "night-continuity": ["这晚的睡眠连续性较低。", "Continuity was lower on this recorded night."],
  bedtime: ["近期入睡时间波动增大。", "Bedtime varied more than usual."],
  "wake-time": ["近期起床时间波动增大。", "Wake time varied more than usual."],
  vitals: ["近期多晚静息心率高于个人基线，HRV 同时偏低。", "Resting heart rate was higher and HRV lower than your baseline on several nights."],
  steady: ["近期睡眠时长接近个人目标，可用指标未见持续偏离。", "Recent sleep was close to your goal, with no sustained change in the available readings."],
  limited: ["目前记录不足以判断睡眠质量趋势。", "There are too few readings for a sleep-quality trend."],
};

const clockMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const circularDelta = (a: number, b: number) => (a - b + 2160) % 1440 - 720;
const clockLabel = (minutes: number) => {
  const value = (minutes + 2880) % 1440;
  return [Math.floor(value / 60), value % 60].map((part) => String(part).padStart(2, "0")).join(":");
};

// Use the logged window around midnight. Advance gently and keep all suggested times in the future.
export function sleepSchedule(quality: ReturnType<typeof sleepQuality>, loaded: boolean, now: Date) {
  if (quality.date !== todayLA(now)) return null;
  const order = [{ days: 3, minimum: 2, weight: 4 }, { days: 7, minimum: 3, weight: 3 }, { days: 30, minimum: 6, weight: 2 }];
  const usable = order.flatMap(({ days, minimum, weight }) => {
    const period = quality.windows.find((window) => window.days === days);
    const bedtime = period?.bedtime;
    const wake = period?.wake;
    return period && bedtime && wake && period.nights >= minimum && bedtime.spread <= 300 && wake.spread <= 360
      ? [{ days, nights: period.nights, bedtime: clockMinutes(bedtime.typical), wake: clockMinutes(wake.typical), weight }] : [];
  });
  if (!usable.length) return null;
  const usualTime = (key: "bedtime" | "wake") => {
    const anchor = usable[0][key];
    return anchor + usable.reduce((total, period) => total + circularDelta(period[key], anchor) * period.weight, 0)
      / usable.reduce((total, period) => total + period.weight, 0);
  };
  const bedtime = usualTime("bedtime");
  const wake = usualTime("wake");
  const elapsed = (wake - bedtime + 1440) % 1440;
  const recentShortfall = Math.max(0, quality.goal_minutes - (quality.windows[0].average_minutes ?? quality.goal_minutes));
  const shortfall = Math.max(0, quality.goal_minutes - (quality.daily_sleep?.mainMinutes ?? quality.goal_minutes));
  const adjusted = Math.max(quality.goal_minutes - elapsed, recentShortfall, shortfall);
  const napped = (quality.daily_sleep?.extraMinutes ?? 0) >= 30;
  const advance = adjusted >= 45 ? (napped ? 15 : loaded || recentShortfall >= 30 ? 45 : 30) : adjusted >= 20 ? 15 : 0;
  const nightMinute = (value: number) => (value + 1440) % 1440 < 480 ? (value + 1440) % 1440 + 1440 : (value + 1440) % 1440;
  const local = clockMinutes(sleepClock(now.toISOString()));
  const current = local < 360 ? local + 1440 : local;
  const target = Math.round((nightMinute(bedtime) - advance) / 15) * 15;
  const start = Math.max(target - 15, Math.ceil((current + 30) / 15) * 15);
  if (start > target + 60) return null;
  return { prepare: clockLabel(start - 30), in_bed: clockLabel(start - 15), asleep_from: clockLabel(start),
    asleep_until: clockLabel(start + 30), usual_onset: clockLabel(Math.round(bedtime)), usual_wake: clockLabel(Math.round(wake)),
    advance_minutes: Math.max(0, Math.round(nightMinute(bedtime) - (start + 15))),
    windows: usable.map(({ days, nights }) => ({ days, nights })) };
}

// Both the website and Connector use the same date, evidence and local-time rules.
export function sleepGuidance(quality: ReturnType<typeof sleepQuality>, trainingToday: boolean, now: Date) {
  const current = quality.date === todayLA(now);
  const nap = current && hourLA(now) >= 6 && hourLA(now) < 15;
  const measure = quality.measures;
  const minutes = (n: number, en: boolean) => sleepDuration(Math.round(n), en);
  const schedule = sleepSchedule(quality, trainingToday, now);
  const short = quality.findings.some((code) => code === "short-night" || code === "short-week");
  const deepLower = quality.score.sustained_lower_stages.includes("deep");
  const deepFinding = ["近一周多晚的深睡估算时长和占比也低于个人基线。",
    "Estimated deep sleep minutes and share were also below your baseline on several nights."];
  return quality.findings.map((code) => {
    const [defaultZh, defaultEn] = sleepFindingCopy[code];
    let zh = defaultZh;
    let en = defaultEn;
    let actionZh = "";
    let actionEn = "";
    let emphasisZh = "";
    let emphasisEn = "";
    const useSchedule = () => {
      if (schedule) {
        emphasisZh = `${schedule.prepare} 开始准备，${schedule.in_bed} 上床，${schedule.asleep_from}–${schedule.asleep_until} 尝试入睡`;
        emphasisEn = `wind down at ${schedule.prepare}, get into bed at ${schedule.in_bed}, and aim for sleep around ${schedule.asleep_from}–${schedule.asleep_until}`;
        actionZh = `今晚可以 ${emphasisZh}。`;
        actionEn = `Tonight, try to ${emphasisEn}.`;
      } else {
        actionZh = current ? "暂无法给出合适的具体时间。可以在接近平常的就寝时间时留约 30 分钟做睡前准备。" :
          "下一晚可以按平常的作息留约 30 分钟做睡前准备。";
        actionEn = current ? "A specific time is unavailable. Leave about 30 minutes to wind down near your usual bedtime." :
          "Leave about 30 minutes to wind down near your usual bedtime the next night.";
      }
    };
    if (code === "short-night" || code === "short-week") {
      const daily = code === "short-night";
      const logged = daily ? quality.daily_sleep?.mainMinutes : quality.windows[0].average_minutes;
      if (logged != null) {
        const zhDiff = minutes(quality.goal_minutes - logged, false);
        const enDiff = minutes(quality.goal_minutes - logged, true);
        zh = `${daily ? quality.phases?.includesAdditionalSleep ? "当天合计睡眠" : current ? "昨晚" : "这晚" : "近一周平均"}比个人睡眠目标少约 ${zhDiff}。`;
        en = `${daily ? quality.phases?.includesAdditionalSleep ? "Total recorded sleep was" : current ? "Last night was" : "This night was" : "The 7-day average was"} about ${enDiff} below your sleep goal.`;
      }
      if (deepLower && !quality.findings.includes("continuity") && !quality.findings.includes("night-continuity")) {
        zh += deepFinding[0];
        en += " " + deepFinding[1];
      }
      useSchedule();
      if (nap && !quality.daily_sleep?.extraMinutes) {
        actionZh += " 如果白天明显困倦，可以在下午 3 点前小睡 15–20 分钟。";
        actionEn += " If you feel very sleepy, consider a 15–20 minute nap before 3 p.m.";
      }
      if (current && quality.daily_sleep?.extraMinutes) {
        actionZh += ` 今天另有 ${minutes(quality.daily_sleep.extraMinutes, false)} 的补觉记录。`;
        actionEn += ` An additional ${minutes(quality.daily_sleep.extraMinutes, true)} of sleep was logged today.`;
      }
    } else if (code === "continuity" || code === "night-continuity") {
      if (code === "night-continuity") {
        const awake = quality.phases?.awake;
        const efficiency = quality.phases?.sleep_efficiency;
        if (awake != null && awake >= 35 && quality.score.continuity_source !== "efficiency") {
          zh = `这晚记录到约 ${minutes(awake, false)} 清醒时间。`;
          en = `About ${minutes(awake, true)} of awake time was recorded that night.`;
        } else if (efficiency != null) {
          zh = `这晚按实际卧床时间计算的睡眠效率约 ${Math.round(efficiency)}%。`;
          en = `About ${Math.round(efficiency)}% of measured time in bed was spent asleep that night.`;
        }
      } else if (measure.awake.changed && measure.awake.recent !== null && measure.awake.baseline !== null) {
        const delta = measure.awake.recent - measure.awake.baseline;
        zh = `近一周多晚的已记录清醒时间比平时多，中位数增加约 ${minutes(delta, false)}。`;
        en = `Recorded awake time increased on several nights, with a median rise of about ${minutes(delta, true)}.`;
      } else if (measure.efficiency.changed) {
        zh = "近期有实际卧床记录的几晚，睡眠效率比个人基线低。";
        en = "On several nights with measured time in bed, sleep efficiency was below your baseline.";
      } else {
        zh = "近期多晚在入睡到起床的区间里，估算睡眠占比低于个人基线。";
        en = "The estimated share of time asleep between sleep onset and waking was below your baseline on several nights.";
      }
      if (deepLower) {
        zh += deepFinding[0];
        en += " " + deepFinding[1];
      }
      if (current && !short && schedule) useSchedule();
      else {
        actionZh = "可以回看晚间咖啡因、饮酒或压力是否有变化。";
        actionEn = "Check whether evening caffeine, alcohol or stress changed.";
      }
    } else if (code === "bedtime" || code === "wake-time") {
      const bedtime = code === "bedtime";
      const spread = quality.windows[0][bedtime ? "bedtime" : "wake"]?.spread;
      if (spread != null) {
        zh = `近一周的${bedtime ? "入睡" : "起床"}时间相差最多约 ${minutes(spread, false)}。`;
        en = `${bedtime ? "Bedtimes" : "Wake times"} this week spanned about ${minutes(spread, true)}.`;
      }
    } else if (code === "vitals") {
      actionZh = current && trainingToday ? "今天的训练已完成，接下来留出恢复时间。" :
        "如果下次训练前仍明显疲劳，可降低强度，工作组留几次余力。";
      actionEn = current && trainingToday ? "After today's workout, leave time to recover." :
        "If you're still noticeably fatigued before your next workout, ease off and leave a few reps in reserve.";
    } else if (code.includes("-lower") || code.includes("-higher")) {
      const stage = code.split("-")[0] as Stage;
      const share = measure[stage].share;
      const label = { core: ["核心睡眠", "core sleep"], deep: ["深睡", "deep sleep"], rem: ["REM", "REM"] }[stage];
      if (share.recent !== null && share.baseline !== null) {
        const delta = Math.abs(Math.round(share.recent - share.baseline));
        zh = `近一周的${label[0]}占比多晚${share.direction === "lower" ? "低于" : "高于"}平时，中位数相差约 ${delta} 个百分点。`;
        en = `Estimated ${label[1]} share changed on several nights, by about ${delta} percentage points at the median.`;
      }
      const absolute = measure[stage];
      if (absolute.changed && absolute.recent !== null && absolute.baseline !== null) {
        zh += `阶段时长的中位数也${absolute.direction === "lower" ? "少" : "多"}约 ${minutes(Math.abs(absolute.recent - absolute.baseline), false)}。`;
        en += ` Median time in that stage was also ${minutes(Math.abs(absolute.recent - absolute.baseline), true)} ${absolute.direction === "lower" ? "lower" : "higher"}.`;
      }
    }
    return { code, finding_zh: zh, finding_en: en, action_zh: actionZh, action_en: actionEn,
      emphasis_zh: emphasisZh, emphasis_en: emphasisEn, actionable: Boolean(actionZh),
      zh: [zh, actionZh].filter(Boolean).join(" "), en: [en, actionEn].filter(Boolean).join(" ") };
  });
}
