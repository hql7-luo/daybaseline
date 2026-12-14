import { calendarStats, calorieBalance, historicalEnergyStats, type CalendarDayStats } from '../../lib/calendar'
import { shiftDay } from '../../lib/dates'
import { dailyHealthAdvice, type Hunger } from '../../lib/daily-advice'
import { flexibleMeals } from '../../lib/flexible-meals'
import { type Profile, type Row } from '../../lib/model'
import { sleepQuality, sleepSchedule } from '../../lib/sleep-quality'
import { sleepTrend } from '../../lib/sleep'
import { classifiedWorkouts, recommendTraining, trainingCycle } from '../../lib/training-cycle'
import { datedWeighIns } from '../../lib/trends'
import { currentWeightTrend } from '../../lib/weight-trend'
import { analyticsRows } from '../../lib/analytics'
import type { SleepView, StepHistoryView } from '../../lib/use-sleep'

export type Snapshot = {
  rows: Row[], profile: Profile, stats: CalendarDayStats, today: string, now: Date,
  view: SleepView, history: StepHistoryView
}

// The journal owns time, saved targets, baseline history, overrides and sync state.
export function analyze({ rows, profile, stats, today, now, view, history }: Snapshot, hunger?: Hunger) {
  const day = stats.day, steps = history.byDay
  const prior = analyticsRows(rows)
  const dates = calendarStats(prior, profile, shiftDay(day, -7), day, today, now, steps).days
  const calendar = new Map(dates.map(e => [e.day, e]))
  // A public profile has one default target. Dated food snapshots override it.
  const period = historicalEnergyStats(prior, profile, day, today, 7, steps)
  const complete = dates.filter(d => d.day >= period.start && d.day <= period.end && d.foodComplete && d.nutritionIntake)
  const covered = complete.length
  const grams = covered ? complete.reduce((n,d) => n + d.nutritionIntake!.protein, 0)/covered : null
  const target = covered ? complete.reduce((n,d) => n + (d.nutritionTarget?.protein ?? profile.protein), 0)/covered : profile.protein
  const status = covered < 4 || grams === null ? null : grams >= target ? 'met' as const : 'below' as const
  const week = {...period, protein:{covered, grams, target, status}}

  const month = historicalEnergyStats(prior, profile, day, today, 30, steps)
  const weights = datedWeighIns(prior).filter(w => w.day <= day)
  const values = new Map(weights.map(w => [w.day, w.kg]))
  const example = view.status === 'demo'
  const sleepCurrent = example || view.status === 'ready'
  const nights = sleepCurrent ? view.nights : []
  const quality = sleepQuality(nights, profile, rows, day)
  const sleep = new Map(sleepTrend(nights, day, 7, rows).slots.map(d => [d.day, d]))
  const settings = example ? undefined : profile.trainingCycle
  const sessions = classifiedWorkouts(rows, day, settings).filter(c => c.row.payload.day === day)
  const cycle = trainingCycle(rows, day, settings)
  const training = recommendTraining({ rows, profile, nights, day, today, demoSleep:example, sleepCurrent, steps })
  const advice = dailyHealthAdvice({ rows, profile, day, today, steps, now, hunger,
    nights: sleepCurrent ? nights : null, quality: sleepCurrent ? quality : null })
  return { rows, profile, day, today, now, isToday:day === today, steps, stats, calendar, week, month,
    balance:calorieBalance(stats), tags:flexibleMeals(prior, day), values, weight:weights.at(-1),
    trend:currentWeightTrend(weights,day), quality, sleep, score:quality.score, schedule:sleepSchedule(quality,now),
    sessions, minutes:sessions.reduce((n,s) => n+(s.row.payload.minutes ?? 0),0), cycle, training, advice,
    remaining:stats.target == null || stats.kcal == null ? null : Math.round(stats.target-stats.kcal) }
}

export type Result = ReturnType<typeof analyze>
