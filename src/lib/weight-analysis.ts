import type { StepIndex } from "./steps.ts";
import { analyticsRows, mean } from "./analytics.ts";
import { calendarStats, historicalEnergyStats } from "./calendar.ts";
import { currentWeightTrend } from "./weight-trend.ts";
import { dayIndex, isDay, shiftDay } from "./dates.ts";
import { eventsInRange } from "./health-events.ts";
import { deficitGoal, weeklyLossGoal } from "./energy.ts";
import { healthSummary } from "./health.ts";
import { recordsOf, type Profile, type Row } from "./model.ts";
import type { Night } from "./sleep.ts";
import { progressionTrend, strengthEntries, strengthHistorySetup, type StrengthEntry } from "./strength.ts";
import { trainingSessions } from "./training-load.ts";
import { datedWeighIns, trend } from "./trends.ts";

type WeightStatus = "goal" | "insufficient" | "plateau" | "slow" | "fast" | "on-track" | "mixed";

export function analyzeWeight(rows: Row[], profile: Profile, today: string, nights: Night[], sampleSleep: boolean, sleepCurrent: boolean, steps?: StepIndex) {
  const source = analyticsRows(rows);
  const weights = datedWeighIns(source).filter(({ day }) => day <= today);
  const stats = trend(weights, today, profile);
  const recent = stats.recent?.enough ? stats.recent.kg : null;
  const latest = stats.latest;
  const fresh = Boolean(latest && dayIndex(today) - dayIndex(latest.day) <= 5);
  const currentTrend = currentWeightTrend(weights, today);
  const windows = ([14, 30, 90] as const).map((days) => {
    const { count, confidence, kgPerWeek } = currentWeightTrend(weights, today, days);
    return { days, count, loss: kgPerWeek === null ? null : -kgPerWeek, noisy: confidence === "limited" };
  });
  const [short, medium, long] = windows;
  const enough = fresh && recent !== null && short.loss !== null && medium.loss !== null;
  const loss = currentTrend.kgPerWeek === null ? null : -currentTrend.kgPerWeek;
  const goal = weeklyLossGoal(deficitGoal(profile));
  const energy = historicalEnergyStats(source, profile, today, today, 30, steps);
  const recentHealth = healthSummary({ rows: source, profile, nights, day: today, today, window: 7,
    demoSleep: sampleSleep, sleepCurrent, steps });
  const workouts = recordsOf(source, "workout");
  const history = workouts.map(({ payload }) => payload).filter(({ day }) => day <= today);
  const load = trainingSessions(history.filter(({ day }) => day > shiftDay(today, -14)), history).recovery;
  const minutes = (current: boolean) => load.filter(({ day }) => (day > shiftDay(today, -7)) === current)
    .reduce((total, { minutes }) => total + (Number.isFinite(minutes) ? Math.max(0, minutes!) : 0), 0);
  const setups = new Map<string, StrengthEntry[]>();
  for (const entry of strengthEntries(workouts, today, profile.strengthHistoryLinks)) {
    if (entry.day < shiftDay(today, -89)) break;
    const setup = strengthHistorySetup(entry.move);
    if (!setup) continue;
    const key = JSON.stringify([entry.move.exerciseId, setup]);
    const group = setups.get(key) ?? [];
    group.push(entry);
    setups.set(key, group);
  }
  const weaker = [...setups.values()].some((group) => group[0].day > shiftDay(today, -14)
    && progressionTrend(group).status === "declining");
  const events = eventsInRange(source, shiftDay(today, -13), today)
    .some(({ payload }) => ["illness", "travel", "schedule"].includes(payload.category));
  const poorSleep = sleepCurrent && recentHealth.sleep.covered &&
    (recentHealth.sleep.belowGoal || (recentHealth.sleep.duration.comparison.delta ?? 0) <= -45);
  const recentTraining = minutes(true);
  const priorTraining = minutes(false);
  const loadShift = Math.abs(recentTraining - priorTraining) >= 60 && Math.abs(recentTraining - priorTraining) >= Math.max(recentTraining, priorTraining) * .35;
  const noisy = short.noisy || medium.noisy || Boolean(recent !== null && latest && Math.abs(latest.kg - recent) >= Math.max(.8, recent * .01));
  const uncertainDays = calendarStats(source, profile, shiftDay(today, -30), shiftDay(today, -1), today, undefined, steps).days;
  const higherIntake = uncertainDays.filter(({ shortfall }) => shortfall !== null)
    .reduce((total, { kcalHighOffset }) => total + kcalHighOffset, 0) / Math.max(1, energy.confirmedDays);
  const conservativeDeficit = energy.confirmedAverage === null ? null : energy.confirmedAverage - higherIntake;
  const wellLogged = energy.confirmedDays >= 23 && conservativeDeficit !== null && conservativeDeficit >= 150;
  const flat = enough && Math.abs(short.loss!) < .15 && Math.abs(medium.loss!) < .15;
  const plateau = flat && wellLogged && !loadShift && !noisy && !events;
  const slower = enough && short.loss! < goal.min - .1 && medium.loss! < goal.min - .1;
  const paceThreshold = recent === null ? goal.max + .1 : Math.min(goal.max + .1, recent * .01);
  const faster = enough && short.loss! > paceThreshold && medium.loss! > paceThreshold;
  const recoveryConcern = weaker || (poorSleep && (faster || (energy.confirmedAverage ?? 0) > deficitGoal(profile).max + 200));
  const remaining = recent === null ? null : Math.max(0, recent - profile.goalWeight);
  const onTrack = enough && [short.loss!, medium.loss!].every((value) => value >= goal.min - .1 && value <= goal.max + .1);
  const status: WeightStatus = remaining === 0 && fresh ? "goal" : !enough ? "insufficient" : plateau ? "plateau"
    : slower ? "slow" : faster ? "fast" : onTrack ? "on-track" : "mixed";

  // Predict a range only when both recent windows are positive and comparable.
  const speeds = [short.loss, medium.loss].filter((value): value is number => value !== null);
  if (long.loss !== null && medium.loss !== null && long.loss >= medium.loss * .5 && long.loss <= medium.loss * 1.5) speeds.push(long.loss);
  const low = Math.min(...speeds);
  const high = Math.max(...speeds);
  const latestWeeks = remaining !== null && low >= .12 ? Math.ceil(remaining / (low * .8)) : Infinity;
  const earliestWeeks = remaining !== null && high > 0 ? Math.max(1, Math.floor(remaining / (high * 1.2))) : Infinity;
  const forecast = enough && remaining !== null && remaining > 0 && !noisy && !events && !faster && !recoveryConcern
    && high <= low * 2 && latestWeeks <= 52 ? {
    from: shiftDay(today, earliestWeeks * 7), to: shiftDay(today, Math.max(earliestWeeks + 1, latestWeeks) * 7),
  } : null;
  const deadline = forecast && isDay(profile.goalDay) ? {
    minDays: dayIndex(forecast.from) - dayIndex(profile.goalDay),
    maxDays: dayIndex(forecast.to) - dayIndex(profile.goalDay),
  } : null;
  const first = weights[0];
  const startValues = first ? weights.filter(({ day }) => day <= shiftDay(first.day, 6)) : [];
  const firstAverage = startValues.length >= 3 && dayIndex(startValues.at(-1)!.day) - dayIndex(first.day) >= 3 ? mean(startValues.map(({ kg }) => kg)) : null;
  const progress = firstAverage !== null && recent !== null && firstAverage > profile.goalWeight && fresh
    ? Math.min(100, Math.max(0, (firstAverage - recent) / (firstAverage - profile.goalWeight) * 100)) : null;
  const advice: string[] = [];
  if (recoveryConcern) advice.push("review-recovery");
  else if (faster) advice.push("review-pace");
  else if (flat || slower) advice.push(plateau ? "check-plateau" : loadShift || noisy || events ? "observe" : "record-intake");
  else if (!enough) advice.push("weigh");
  else if (status === "on-track") advice.push("maintain");
  if (recentHealth.food.proteinPattern) advice.push("protein");
  if (poorSleep) advice.push("sleep");
  if (!advice.length) advice.push("observe");
  return { currentTrend, windows, status, goal, loss, recent, remaining, progress, forecast, deadline, energy, evidence: { noisy, events, loadShift, weaker, poorSleep, confirmedDays: energy.confirmedDays }, advice: advice.slice(0, 3) };
}
