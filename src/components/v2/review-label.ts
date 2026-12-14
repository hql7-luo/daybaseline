import type { BalanceReview } from '../../lib/balance-review'

export function reviewLabel(review: BalanceReview,en:boolean) {
  const status={
    manual:en?'Manually confirmed':'人工确认', smart:en?'Auto-checked':'智能核对',
    provisional:en?'Provisional':'暂估', insufficient:en?'Insufficient data':'数据不足',
    ongoing:en?'In progress':'进行中',
  }[review.status]
  if(!review.reason)return status
  const reason={
    'no-food':en?'No food logged':'无饮食记录',
    'missing-meal':en?'Possible missed meal':'可能漏记餐次',
    'sparse-meals':en?'Too few meals logged':'餐次覆盖不足',
    'low-intake':en?'Intake lower than usual':'摄入明显偏低',
    'incomplete':en?'Log marked incomplete':'饮食标为未记全',
    'uncertain':en?'Intake uncertain':'摄入量不确定',
    'large-deficit':en?'Large deficit':'缺口偏大',
    'deficit-jump':en?'Sudden rise in deficit':'缺口突然扩大',
    'missing-burn':en?'Burn data incomplete':'消耗数据不全',
    'missing-workout':en?'Workout burn incomplete':'训练消耗不全',
    'missing-nutrition':en?'Missing nutrition values':'营养数据不全',
  }[review.reason]
  return status+' · '+reason
}
