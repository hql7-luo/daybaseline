import { mealFoodPool, mealPortions, planNextMeal } from '../../lib/meal-plan'
import { foodTotals, NUTRIENTS, sum, scale } from '../../lib/nutrition'
import { advicePortion } from '../../lib/daily-advice'
import type { Meal, FoodDraft } from '../../lib/model'
import type { Result } from './analysis'

type Option = { items: FoodDraft[]; meal: Meal }

// Keep portions and nutrition references, never copy a historical log's date, meal or notes.
function asDraft(food: FoodDraft): FoodDraft {
  const { name, spec, amount, unit, grams, estimatedPortion, weightBasis, nutritionOrigin } = food
  return { name, spec, amount, unit, grams, estimatedPortion, weightBasis, nutritionOrigin, note: '', lookup: '' }
}

export function plans(r: Result): Option[] {
  const n = r.advice.nutrition
  if (!r.isToday || n?.state !== 'suggested' || !n.choice || !('meal' in n.evidence) || !n.evidence.meal) return []
  const meal = n.evidence.meal
  const options: Option[] = []
  // The advice service exposes formatted labels, not editable drafts. Match its own food
  // pool by name, portion and all four totals so we never substitute a different label.
  const pool = mealFoodPool(r.rows, r.day, 30, () => true)
  const proposed = n.choice.portions.map(portion => {
    const match = pool.flatMap(({ food }) => food.name === portion.name ? mealPortions(food) : [])
      .find(food => {
        const total = foodTotals(food)?.total
        return total && NUTRIENTS.every(key => total[key] === portion.nutrition[key]) &&
          advicePortion({ ...food, weightBasis: portion.weight_basis ?? undefined }, 'zh') === portion.portion_zh
      })
    return match ? asDraft({ ...match, weightBasis: portion.weight_basis ?? undefined }) : null
  })
  if (proposed.length && proposed.every(item => item !== null)) options.push({ meal, items: proposed })

  // Only the existing planner ranks alternatives. Never replace a snack with a full meal.
  if (meal !== 'snack') {
    const { nutritionTarget, nutritionIntake, uncomputedFood } = r.stats
    const other = planNextMeal(r.rows, r.day, nutritionTarget, nutritionIntake, uncomputedFood)
    for (const option of other.options) {
      const items = option.foods.map(asDraft)
      if (options.some(o => o.items.length === items.length && o.items.every((f,i) =>
        f.name === items[i].name && f.unit === items[i].unit && f.amount === items[i].amount))) continue
      options.push({ meal, items })
    }
  }
  return options.slice(0, 3)
}

export function forecast(r:Result,items:FoodDraft[],removed?:FoodDraft) {
  const totals=items.map(x=>foodTotals(x)?.total)
  if(totals.some(x=>!x))return null
  const combined=sum(totals.flatMap(x=>x?[x]:[]))
  const old=removed?foodTotals(removed)?.total:null
  const after=sum([combined,...(r.stats.nutritionIntake?[r.stats.nutritionIntake]:[]),...(old?[scale(old,-1)]:[])])
  return {combined,after,remaining:r.stats.target==null?null:r.stats.target-after.kcal}
}
