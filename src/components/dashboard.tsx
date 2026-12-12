import { Fragment, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useLanguage } from "./language";
import { MEALS, MEAL_LABELS, MUSCLE_LABELS, WORKOUT_LABELS, workoutMuscles,
  type LogRow, type Meal, type Nutrition, type Profile, type Row, type Workout } from "../lib/model";
import { foodTotals, MACROS, NUTRIENT_LABEL, number, nutritionEvidence, nutritionOriginLabels, nutritionSources, portionText, remainingCaloriesAsCarbs, round, sourceLabel, sum, whole,
  type Macro } from "../lib/nutrition";
import { historicalEnergyStats, type CalendarDayStats } from "../lib/calendar";
import { compactDay, dateTitle } from "../lib/dates";
import { reviewYesterdayFood, wasFoodReviewHandled, type FoodReviewSnapshot } from "../lib/food-reminder";
import { readLocalDraft, writeLocalDraft } from "../lib/local-draft";
import { analyticsRows } from "../lib/analytics";
import { flexibleAdvice, flexibleMealOverview, flexibleMealPlan, flexibleMeals, flexibleMarkerReason, flexiblePlanCopy } from "../lib/flexible-meals";
import type { Night } from "../lib/sleep";
import { dailyDeficitStatus, estimateWorkoutEnergy, type WorkoutEnergy } from "../lib/energy";
import { dualWeight, loadNames, workoutStrength } from "../lib/strength";
import { translate, type Language } from "../lib/locale";
import { datedWeighIns, trend } from "../lib/trends";
import { currentWeightTrend, weightTrendCoverage, weightTrendLabel } from "../lib/weight-trend";
import type { StepDay, StepIndex } from "../lib/steps";
import type { StepHistoryView } from "../lib/use-sleep";
import { WalkingEnergy } from "./walking-energy";
import { BalanceAverages, balanceKind, energyCopy, intakeStatus } from "./energy-balance";
import { Button, CardHead, Empty, Icon, IconButton, type IconName } from "./ui";
import { WeightPlot } from "./weight-plot";
import { WorkoutMeasurementsSummary } from "./workout-measurements";

const mealIcons: Record<Meal, IconName> = { breakfast: "coffee", lunch: "bowl", dinner: "moon", snack: "snack" };

// Keep nutrition labels consistent across the overview and calendar.
export const nutritionCopy = {
  zh: {
    budgetLeft: "摄入预算剩余", overBudget: "超出摄入预算",
    foodNeedsReview: "请补齐食物的营养数据。",
    foodReview: "饮食完整性设置", optional: "记完当天饮食后可确认记全。这些记录用于消耗校准。",
    mark: "确认饮食记全", reopen: "取消记全标记", savedTarget: "当天保存的目标", currentTarget: "目标按当前设置计算",
    profile: "填写个人资料以估算消耗",
    formula: "日常消耗（公式估算）", calibration: "日常消耗（已校准）",
    liveNote: "日常消耗按当天经过的时间累积。完成的训练按额外消耗计入一次。",
    addedEnergy: "训练额外消耗", unknownEnergy: "暂无消耗估算", trainingEmpty: "当天没有训练记录。",
    defaultWeight: "使用设置中的体重", energyBasis: "查看估算依据",
    basis: { override: "手动修正", pace: "速度或距离 · MET", treadmill: "跑步机速度与坡度 · ACSM", grade: "坡度 · MET",
      intensity: "所填强度 · MET", default: "默认强度 · MET" },
  },
  en: {
    budgetLeft: "Intake budget left", overBudget: "Over intake budget",
    foodNeedsReview: "Fill in the missing food nutrition values.",
    foodReview: "Food log completeness", optional: "Once all food is logged, you can mark the day complete for burn calibration.",
    mark: "Mark food complete", reopen: "Reopen food log", savedTarget: "Goal saved for this date", currentTarget: "Goal based on current settings",
    profile: "Fill in your profile to estimate burn",
    formula: "Daily baseline (formula estimate)", calibration: "Daily baseline (calibrated)",
    liveNote: "Baseline burn accrues through the day. Each completed workout adds its extra burn once.",
    addedEnergy: "Extra workout burn", unknownEnergy: "Burn unavailable", trainingEmpty: "No workouts logged for this date.",
    defaultWeight: "Using profile weight", energyBasis: "How burn is estimated",
    basis: { override: "Manual correction", pace: "Speed or distance · MET", treadmill: "Treadmill speed and grade · ACSM", grade: "Grade · MET",
      intensity: "Logged intensity · MET", default: "Default intensity · MET" },
  },
};

// Use the same nutrient labels and gram precision as the overview.
export function FoodMacros({ total, partial = false }: { total: Nutrition | null; partial?: boolean }) {
  const { language, t } = useLanguage();
  const en = language === "en";
  return <p className="food-macros">
    {MACROS.map((macro) => <span className={"macro " + macro} key={macro}>
      {t(NUTRIENT_LABEL[macro])} {total === null ? (en ? "Unknown" : "未知") : number.format(total[macro]) + " g"}
    </span>)}
    {total !== null && partial && <small>{en ? "Partial total" : "部分未知"}</small>}
  </p>;
}

export function FoodList({ rows, onEdit, onDelete, onCopy, mealBadge, mealAccessory, mealActions, showMacros = false, asTable = false,
  mealHeading: MealHeading = "h3" }: {
  rows: LogRow<"food">[]; onEdit?: (entry: LogRow<"food">) => void;
  onDelete?: (entry: LogRow<"food">) => void; onCopy?: (meal: Meal, items: LogRow<"food">[]) => void;
  mealHeading?: "h3" | "h4";
  mealBadge?: (meal: Meal) => React.ReactNode;
  mealAccessory?: (meal: Meal) => React.ReactNode;
  mealActions?: (meal: Meal) => React.ReactNode;
  showMacros?: boolean;
  asTable?: boolean;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const unknown = showMacros ? (language === "en" ? "Unknown" : "未知") : "—";
  const mealGroups = MEALS.map((meal) => {
    const items = rows.filter((row) => row.payload.meal === meal).sort((a, b) => a.payload.time - b.payload.time);
    if (!items.length) return null;
    const portions = items.map((row) => {
      const entry = row.payload;
      const nutrition = foodTotals(entry);
      const origin = nutritionEvidence(entry).origin;
      const source = origin ? nutritionOriginLabels[origin][en ? 1 : 0] : t(sourceLabel(entry));
      const range = nutrition?.bounds;
      const label = range ? source + " · " + whole.format(range.low.kcal) + "–" + whole.format(range.high.kcal) + " kcal" : source;
      const estimated = entry.estimatedPortion || entry.spec?.source === "estimate";
      const portion = portionText(entry, language) + (showMacros ? " · " + source : estimated ? " " + t("· 估算") : "");
      return { row, nutrition, name: t(entry.name), portion, label };
    });
    const computed = portions.flatMap(({ nutrition }) => nutrition?.total ?? []);
    const total = computed.length ? sum(computed) : null;
    const partial = computed.length < items.length;
    const subtotal = total ? whole.format(total.kcal) : unknown;
    const reviewTitle = partial ? nutritionCopy[language].foodNeedsReview : undefined;
    if (asTable) return <tbody key={meal}>
      <tr className="meal-table-group">
        <th scope="rowgroup" colSpan={2}>
          <MealHeading><Icon name={mealIcons[meal]} size={15}/>{t(MEAL_LABELS[meal])}{mealBadge?.(meal)}</MealHeading>
        </th>
        <td className="meal-table-calories" title={reviewTitle}>{subtotal}{total && partial && " *"}</td>
        <td/>
      </tr>
      {portions.map(({ row, nutrition, name, portion, label }) => <tr key={row.id}>
        <td>{onEdit ? <button type="button" className="meal-table-name" onClick={() => onEdit(row)} aria-label={t`编辑 ${name}`}>{name}</button> : name}</td>
        <td className="meal-table-portion">{portion}</td>
        <td className="meal-table-calories" title={label}>{nutrition ? whole.format(nutrition.total.kcal) : unknown}</td>
        <td>{onDelete && <IconButton icon="close" className="meal-table-delete" label={t`删除 ${name}`} onClick={() => onDelete(row)}/>}</td>
      </tr>)}
    </tbody>;
    return <section className="meal-group" key={meal}>
      <div className="meal-heading">
        <span className={`tile-icon meal-${meal}`}><Icon name={mealIcons[meal]} size={18}/></span>
        <MealHeading>{t(MEAL_LABELS[meal])}{mealBadge?.(meal)}</MealHeading>
        <span className="meal-kcal" title={reviewTitle}>
          {subtotal}{total && <> <small>kcal</small>{partial && " *"}</>}
        </span>
        {mealActions?.(meal)}
        {onCopy && <IconButton icon="copy" label={t`复制${t(MEAL_LABELS[meal])}到今天`} onClick={() => onCopy(meal, items)}/>}
      </div>
      {showMacros && <FoodMacros total={total} partial={partial}/>}
      {mealAccessory?.(meal)}
      {portions.map(({ row, nutrition, name, portion, label }) => {
        const description = <><strong>{name}</strong><span>{portion}</span></>;
        return <Fragment key={row.id}>
          <div className={showMacros ? "log-line food-macro-entry" : "log-line"}>
            {onEdit ? <button type="button" className="log-name" onClick={() => onEdit(row)} aria-label={t`编辑 ${name}`}>
              {description}
            </button> : <div className="log-name">{description}</div>}
            <span className="line-kcal" title={label}>
              {nutrition ? whole.format(nutrition.total.kcal) + (showMacros ? " kcal" : "") : unknown}
            </span>
            {onDelete && <IconButton icon="trash" label={t`删除 ${name}`} onClick={() => onDelete(row)}/>}
          </div>
          {showMacros && <FoodMacros total={nutrition?.total ?? null}/>}
        </Fragment>;
      })}
    </section>;
  });
  return asTable ? <table className="meal-table">
    <colgroup><col/><col/><col className="meal-table-kcal-column"/><col className="meal-table-action-column"/></colgroup>
    <thead><tr>
      <th scope="col">{en ? "Food" : "食物"}</th>
      <th scope="col">{en ? "Portion" : "份量"}</th>
      <th scope="col" className="meal-table-calories">{en ? "Calories (kcal)" : "热量 kcal"}</th>
      <td/>
    </tr></thead>
    {mealGroups}
  </table> : <div className="meal-groups">{mealGroups}</div>;
}

function workoutTitle(workout: Workout, language: Language) {
  const label = (workout.kind === "other" && workout.activityName) || translate(language, WORKOUT_LABELS[workout.kind]);
  const groups = workoutMuscles(workout).map((muscle) => translate(language, MUSCLE_LABELS[muscle]));
  return workout.kind === "strength" && groups.length ? `${groups.join(" / ")} · ${label}` : label;
}

export function WorkoutList({ rows, onEdit, onDelete, showDetails = false, showStrengthDetails = false, energyWeight }: {
  rows: LogRow<"workout">[]; onEdit?: (entry: LogRow<"workout">) => void;
  onDelete?: (entry: LogRow<"workout">) => void; showDetails?: boolean; showStrengthDetails?: boolean; energyWeight?: number;
}) {
  const { language, t } = useLanguage();
  const copy = nutritionCopy[language];
  return <div className="workout-list">{rows.map((row) => {
    const workout = row.payload;
    const title = workoutTitle(workout, language);
    const subtitle = workout.minutes ? t`${workout.minutes} 分钟` : "";
    const details = showStrengthDetails && workout.strengthDetails !== undefined ? workoutStrength(workout) : [];
    const description = <><strong>{title}</strong>{(subtitle || !showDetails) && <span>{subtitle || t("已记录")}</span>}</>;
    const energy = energyWeight === undefined ? null : estimateWorkoutEnergy(workout, energyWeight);
    return <div className="workout-entry" key={row.id}>
      <div className="workout-line">
        <span className="tile-icon ink-lime" data-workout-kind={workout.kind}><Icon name={workout.kind === "strength" ? "lift" : workout.kind === "basketball" ? "ball" : "pulse"} size={18}/></span>
        {onEdit ? <button type="button" className="log-name" onClick={() => onEdit(row)} aria-label={t`编辑 ${title}`}>
          {description}
        </button> : <div className="log-name">{description}</div>}
        {energy && <div className="workout-energy">
          <strong>{energy.extraKcal === null ? "—" : `+${whole.format(energy.extraKcal)} kcal`}</strong>
          <small>{energy.basis ? copy.basis[energy.basis] : copy.unknownEnergy}</small>
        </div>}
        {onDelete && <IconButton icon="trash" label={t`删除 ${title}`} onClick={() => onDelete(row)}/>}
      </div>
      {showDetails && !details.length && workout.exercises.length > 0 && <ul className="workout-exercises">
        {workout.exercises.map((exercise, index) => <li key={`${exercise.name}-${index}`}>
          <strong>{t(exercise.name)}</strong>
          <span>{exercise.weight > 0 && `${showStrengthDetails ? dualWeight(exercise.weight, exercise.unit) : `${number.format(exercise.weight)} ${exercise.unit}`} · `}
            {t`${exercise.sets} 组 × ${exercise.reps} 次`}</span>
        </li>)}
      </ul>}
      {details.length > 0 && <div className="workout-set-summary">
        {details.map((move, index) => <div key={move.exerciseId + ":" + index}>
          <strong>{t(move.name)}</strong>
          <small>{[loadNames[move.mode][language === "en" ? 1 : 0], t(move.variant)].filter(Boolean).join(" · ")}</small>
          <ul aria-label={language === "en" ? "Recorded sets" : "已记录的组"}>
            {move.sets.map((set, setIndex) => <li key={setIndex}>
              {set.warmup && <span className="fine">{language === "en" ? "Warm-up" : "热身"} · </span>}
              {move.mode !== "bodyweight" && set.weight !== null && `${dualWeight(set.weight, set.unit)} × `}
              {set.reps === null ? (language === "en" ? "Reps unrecorded" : "次数未记") : t`${set.reps} 次`}
              {set.rir != null && <small className="fine"> · RIR {set.rir === 4 ? "4+" : set.rir}</small>}
              {set.note && <small className="fine"> · {set.note}</small>}
            </li>)}
          </ul>
        </div>)}
      </div>}
      {showDetails && <WorkoutMeasurementsSummary workout={workout}/>}
      {showDetails && workout.note && <p className="workout-note">{workout.note}</p>}
    </div>;
  })}</div>;
}

// Completion is optional for estimates and can be confirmed when the day's food is fully logged.
export function DailyBalanceStatus({ day, onFoodComplete, showBurnStatus = true, embedded = false }: {
  day: CalendarDayStats; onFoodComplete?: (complete: boolean) => void; showBurnStatus?: boolean; embedded?: boolean;
}) {
  const { language } = useLanguage();
  const copy = nutritionCopy[language];
  const status = intakeStatus(day, language);
  const canComplete = day.kcal !== null && day.uncomputedFood === 0;
  const needsDuration = showBurnStatus && Boolean(day.energy?.unestimatedWorkouts);
  const controls = <>
    <p className="fine">{copy.optional}</p>
    <Button variant="quiet" onClick={() => onFoodComplete?.(!day.foodMarked)}>{day.foodMarked ? copy.reopen : copy.mark}</Button>
    {day.foodCompletion === "smart" && <Button variant="quiet" onClick={() => onFoodComplete?.(false)}>
      {language === "en" ? "Reopen smart confirmation" : "取消智能确认"}
    </Button>}
  </>;
  return <>
    <p className="fine">{status}{needsDuration && ` · ${energyCopy[language].trainingPartial}`}</p>
    {onFoodComplete && (day.foodMarked || canComplete) && (embedded ? controls : <details className="energy-breakdown">
      <summary>{copy.foodReview}</summary>{controls}
    </details>)}
    {showBurnStatus && day.expenditure === null && <a className="text-link" href="#settings">{copy.profile}</a>}
  </>;
}

// Explain the same training assumptions on the overview and the calendar.
export function TrainingEstimateNotes({ day, isToday, expanded = false, embedded = false }: {
  day: CalendarDayStats; isToday: boolean; expanded?: boolean; embedded?: boolean;
}) {
  const { language, t } = useLanguage();
  const { energy, weight, weightDay } = day;
  if (!energy) return null;
  const copy = nutritionCopy[language];
  const byMode = (detail: WorkoutEnergy, index: number) => <div key={index}>
    <dt>{t(WORKOUT_LABELS[detail.kind])}{detail.minutes !== null && <> · {t`${detail.minutes} 分钟`}</>}
      {detail.basis && <small>{copy.basis[detail.basis]}{detail.met && !detail.referenceCode?.startsWith("ACSM") ? ` ${number.format(detail.met)}` : ""}</small>}
    </dt>
    <dd>{detail.extraKcal === null ? "—" : `+${whole.format(detail.extraKcal)} kcal`}
      {detail.grossKcal !== null && <small>{language === "en" ? "Gross" : "运动总消耗"} {whole.format(detail.grossKcal)} kcal</small>}
    </dd>
  </div>;
  if (energy.baseline === null && !energy.workoutDetails.length) return null;
  const content = <>
    <dl>
      {energy.baseline !== null && <div><dt>{energy.source === "calibrated" ? copy.calibration : copy.formula}</dt>
        <dd>{whole.format(energy.baseline)} kcal</dd></div>}
      {energy.workoutDetails.map(byMode)}
    </dl>
    <p className="fine">{weightDay ? t`${compactDay(weightDay, language)} 实测` : copy.defaultWeight} · {number.format(weight)} kg</p>
    {isToday && !embedded && <p className="fine">{copy.liveNote}</p>}
  </>;
  return embedded ? <div>{content}</div> : <details className="energy-breakdown" open={expanded || undefined}>
    <summary>{copy.energyBasis}</summary>{content}
  </details>;
}

function DailyBalanceAverage({ period, goal }: { period: ReturnType<typeof historicalEnergyStats>; goal: CalendarDayStats["deficitGoal"] }) {
  const { language } = useLanguage();
  const en = language === "en";
  const { estimatedAverage: average, estimatedDays, window } = period;
  const kind = average === null ? null : balanceKind(average);
  const status = period.goalStatus;
  const label = kind === "缺口" ? (en ? `${window}-day avg. deficit` : `近${window}日日均热量缺口`)
    : kind === "盈余" ? (en ? `${window}-day avg. surplus` : `近${window}日日均盈余`) : (en ? `${window}-day avg. balance` : `近${window}日日均热量差`);
  const compactLabel = kind === "缺口" ? (en ? `${window}d avg. deficit` : `近${window}日均缺口`)
    : kind === "盈余" ? (en ? `${window}d avg. surplus` : `近${window}日均盈余`) : (en ? `${window}d avg. balance` : `近${window}日均热量差`);
  const statusLabel = {
    insufficient: en ? "Insufficient data" : "数据不足",
    provisional: en ? "Provisional" : "暂估",
    below: en ? "Below goal" : "未达标",
    above: en ? "Above goal" : "高于目标",
    met: en ? "On target" : "已达标",
  }[status];
  const shortStatus = { insufficient: "No data", provisional: "Est.", below: "Below", above: "Above", met: "On target" }[status];
  const goalText = goal.min === goal.max ? whole.format(goal.min) : [goal.min, goal.max].map((kcal) => whole.format(kcal)).join("–");
  const coverage = [estimatedDays, window].join("/");
  const explanation = en ? "Estimated coverage" : "估算覆盖";
  const confirmation = en ? `Comparable: ${period.manualDays} manual, ${period.smartDays} smart` :
    `可比较：人工确认 ${period.manualDays} 天，智能确认 ${period.smartDays} 天`;
  return <p className="energy-average" data-window-days={window} title={explanation + " · " + period.start + " – " + period.end + " · " + confirmation}>
    <span className="energy-average-label">{label}</span><span className="energy-average-compact">{compactLabel}</span>
    {en ? ": " : "："}<strong data-goal={status}>
      {average === null ? "—" : whole.format(Math.abs(average))}
    </strong>{" / "}{goalText} kcal{" | "}<span data-status={status}>
      {en ? <><span className="energy-average-label">{statusLabel}</span><span className="energy-average-compact">{shortStatus}</span></> : statusLabel}
    </span>{" | "}<span aria-label={explanation + " " + coverage + " · " + confirmation}>{coverage}{en ? <span className="energy-average-label"> days</span> : "天"}</span>
  </p>;
}

function NutritionMacros({ day, profile, foods }: {
  day: CalendarDayStats; profile: Profile; foods: LogRow<"food">[];
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [selected, setSelected] = useState<Macro | null>(null);
  const sourceId = useId();
  const { nutritionIntake: consumed, nutritionTarget: target } = day;
  const sources = useMemo(() => selected ? nutritionSources(foods.map(({ payload }) => payload), selected) : [], [foods, selected]);
  const total = selected && consumed ? consumed[selected] : null;
  return <>
    <div className="macros">{MACROS.map((macro) => {
      const goal = macro === "carbs" ? null : target?.[macro] ?? profile[macro];
      const progressMax = goal === null ? 1 : round(goal) || 1;
      const difference = consumed && goal !== null ? Math.round((goal - consumed[macro]) * 10) / 10 : null;
      const met = macro === "protein" && consumed !== null && goal !== null && consumed.protein >= goal;
      const grams = difference === null ? "" : number.format(Math.abs(difference)) + " g";
      const aboveGuide = difference !== null && difference < 0;
      const carbBudget = macro === "carbs" ? remainingCaloriesAsCarbs(target?.kcal ?? null, consumed?.kcal ?? null) : null;
      const note = met ? (en ? "Goal met" : "已达标") : en
        ? grams + (aboveGuide ? " above guide" : " left") : (aboveGuide ? "高于参考 " : "剩余 ") + grams;
      return <button type="button" className={"macro macro-trigger " + macro} key={macro}
        aria-expanded={selected === macro} aria-controls={sourceId} onClick={() => setSelected(selected === macro ? null : macro)}>
        <span className="macro-title"><span/>{t(NUTRIENT_LABEL[macro])}<Icon name="down" size={13}/></span>
        <span className="macro-figure"><strong>{consumed ? number.format(consumed[macro]) : "—"}</strong>
          <span>{goal === null ? " g" : " / " + number.format(goal) + " g"}</span></span>
        {consumed && goal !== null && <progress max={progressMax} value={Math.min(progressMax, round(consumed[macro]))}
          aria-valuetext={number.format(consumed[macro]) + " g"}
          aria-label={t(NUTRIENT_LABEL[macro]) + (en ? " progress" : "进度")}/>}
        {macro === "carbs" ? carbBudget !== null && <small className="macro-balance">{en
          ? `Calories left could cover ~${whole.format(carbBudget)} g`
          : `剩余热量约可分配 ${whole.format(carbBudget)} g`}</small>
          : difference !== null && <small className="macro-balance" data-met={met || undefined}>{note}</small>}
        {consumed && goal !== null && goal > 0 &&
          <small className="macro-percent">{whole.format(consumed[macro] / goal * 100)}%</small>}
      </button>;
    })}</div>
    <section id={sourceId} className={"macro macro-sources " + (selected ?? "")} hidden={!selected} aria-labelledby={sourceId + "-title"}>
      {selected && <>
        <h3 id={sourceId + "-title"}>{t(NUTRIENT_LABEL[selected])}{en ? " sources" : "来源"}</h3>
        {sources.length === 0 ? <p className="fine">{en ? "No food logged for this date." : "当天没有饮食记录。"}</p> : <>
          <ul>{sources.map(({ name, grams, missing }) => <li key={name}>
            <div className="macro-source-row">
              <span>{t(name)}</span>
              {grams === null ? <small>{en ? "Nutrition missing" : "营养数据缺失"}</small> : <strong>{number.format(grams)} g</strong>}
            </div>
            {grams !== null && missing && <small>{en ? "Some nutrition data is missing" : "部分营养数据缺失"}</small>}
            {total !== null && total > 0 && grams !== null && <progress className="macro-source-share" aria-hidden="true"
              max={total} value={Math.min(total, grams)}/>}
          </li>)}</ul>
          <div className="macro-source-row macro-source-total"><span>{sources.some(({ missing }) => missing)
            ? (en ? "Known total" : "已知合计") : (en ? "Total" : "合计")}</span>
            <strong>{total === null ? "—" : number.format(total) + " g"}</strong></div>
        </>}
      </>}
    </section>
  </>;
}

function Budget({ day, records, profile, today, onFoodComplete, steps, flexibleDay, foods }: {
  day: CalendarDayStats; records: Row[]; profile: Profile; steps: StepIndex; today: string; flexibleDay: boolean;
  foods: LogRow<"food">[]; onFoodComplete: (complete: boolean) => void;
}) {
  const { language, t } = useLanguage();
  const copy = nutritionCopy[language];
  const copyEnergy = energyCopy[language];
  const isToday = day.day === today;
  const { nutritionTarget: target } = day;
  const consumed = day.nutritionIntake;
  const left = consumed && target ? target.kcal - consumed.kcal : null;
  const overBudget = left !== null && left < 0;
  const range = isToday ? "今日" : "当天";
  const nutritionLabel = t(`${range}营养`);
  const balance = day.projectedBalance ?? day.estimatedBalance;
  const balanceState = balance === null ? null : balanceKind(balance);
  const balanceGoal = dailyDeficitStatus(balance, day.shortfall !== null, day.day, today, day.deficitGoal);
  const balanceHint = balanceGoal === "in-progress" ? (language === "en" ? "In progress" : "进行中")
    : balanceGoal === "below" ? (language === "en" ? "Below goal range" : "低于目标区间")
    : balanceGoal === "above" ? (language === "en" ? "Above goal range" : "高于目标区间") : null;
  // Match the calendar window and recompute when historical food, workouts or steps change.
  const [recentWeek, recentMonth] = useMemo(() => [7, 30].map((window) =>
    historicalEnergyStats(records, profile, day.day, today, window, steps)),
    [records, profile, day.day, today, steps]);
  const balanceLabel = isToday ? (language === "en" ? "Est. full-day balance" : "全天预计热量差")
    : (language === "en" ? "Historical estimated balance" : "历史日估算热量差");
  const measures = [
    { label: copyEnergy.intake, value: day.kcal },
    { label: language === "en" ? (isToday ? "Today’s goal" : "Daily goal") : (isToday ? "今日目标" : "当日目标"), value: day.target },
    { label: isToday ? copyEnergy.projectedBurn : copyEnergy.dailyBurn, value: day.expenditure },
  ];
  return <section className="card budget-card card-priority" aria-label={nutritionLabel} data-over={overBudget}>
    <CardHead title={nutritionLabel}>{flexibleDay && <span className="flexible-day-badge"><i className="flexible-dot"/>{language === "en" ? "Flexible Day" : "放纵日"}</span>}</CardHead>
    <div className="energy-average-windows">
      <DailyBalanceAverage period={recentWeek} goal={day.deficitGoal}/>
      <DailyBalanceAverage period={recentMonth} goal={day.deficitGoal}/>
    </div>
    <dl className="energy-summary">
      <div className="energy-primary energy-budget">
        <dt>{overBudget ? copy.overBudget : copy.budgetLeft}</dt>
        {left === null ? <dd className="fine">—</dd> : <dd><strong>{whole.format(Math.abs(left))}</strong><small>kcal</small></dd>}
      </div>
      <div className="energy-primary energy-balance" data-goal={balanceGoal}>
        <dt>{balanceLabel}{balanceState && <> · {t(balanceState)}</>}{balanceHint && <> · {balanceHint}</>}</dt>
        {balance === null ? <dd className="fine">{copyEnergy.noComparison}</dd> :
          <dd><strong>{whole.format(Math.abs(balance))}</strong><small>kcal</small></dd>}
      </div>
    </dl>
    <dl className="energy-measures">{measures.map(({ label, value }) => <div key={label}>
      <dt>{label}</dt><dd>{value === null ? "—" : <>{whole.format(value)} <small>kcal</small></>}</dd>
    </div>)}</dl>
    <NutritionMacros key={day.day} day={day} profile={profile} foods={foods}/>
    <details className="energy-breakdown nutrition-details">
      <summary>{language === "en" ? "Nutrition details" : "营养详情"}</summary>
      <DailyBalanceStatus day={day} onFoodComplete={onFoodComplete} embedded/>
      {!isToday && target && <p className="fine">{day.targetSaved ? copy.savedTarget : copy.currentTarget}</p>}
      <BalanceAverages rows={records} profile={profile} day={day.day} today={today} steps={steps} recentWeek={recentWeek} recentMonth={recentMonth} embedded/>
      <TrainingEstimateNotes day={day} isToday={isToday} embedded/>
    </details>
  </section>;
}

// Reuse the optional reminder slot. Dismissals are scoped to the account and the reviewed data.
function YesterdayFoodReminder({ records, profile, today, scope, complete, openDay, steps }: {
  records: Row[]; profile: Profile; today: string; scope: string; steps: StepIndex;
  complete: (day: string) => Promise<boolean>; openDay: (day: string) => void;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const key = `cut-log:food-reminder:v2:${scope}`;
  const [handled, setHandled] = useState(() => readLocalDraft<FoodReviewSnapshot>(key));
  const [legacyDay] = useState(() => {
    try { return localStorage.getItem(`cut-log:food-reminder:v1:${scope}`); } catch { return null; }
  });
  const [busy, setBusy] = useState(false);
  const review = useMemo(() => reviewYesterdayFood(records, profile, today, steps), [records, profile, today, steps]);
  // Preserve the last dismissal across the upgrade, then use the new snapshot for meaningful edits.
  const legacySnapshot = !handled && review?.snapshot.day === legacyDay ? review.snapshot : null;
  useEffect(() => {
    if (!legacySnapshot) return;
    setHandled(legacySnapshot);
    writeLocalDraft(key, legacySnapshot);
  }, [key, legacySnapshot]);
  if (!review || legacySnapshot || wasFoodReviewHandled(review.snapshot, handled)) return null;
  const { reason, missedMeal, canConfirm, deficit, snapshot } = review;
  const meal = missedMeal ? t(MEAL_LABELS[missedMeal]) : "";
  const explanation = {
    "missing-meal": en ? `Yesterday’s log may be missing ${meal.toLowerCase()}.` : `昨天可能漏记了${meal}。`,
    "low-intake": en ? "Yesterday’s logged intake was well below your usual amount." : "昨天记录的摄入明显低于平时。",
    "large-deficit": en ? `Yesterday’s estimated deficit was ${whole.format(deficit ?? 0)} kcal.` : `昨天估算缺口为 ${whole.format(deficit ?? 0)} kcal。`,
    "missing-nutrition": en ? "Some entries from yesterday lack nutrition values." : "昨天有饮食条目缺少营养数据。",
  }[reason];
  function dismiss() {
    setHandled(snapshot);
    writeLocalDraft(key, snapshot);
  }

  return <aside className="notice food-confirm-reminder" aria-label={en ? "Optional food log check" : "可选饮食确认"}>
    <p>{explanation}{" "}{canConfirm && (en ? "Is the log complete?" : "饮食记全了吗？")}</p>
    <div className="inline-actions wrap">
      {canConfirm ? <Button disabled={busy} onClick={async () => {
        setBusy(true);
        try { if (await complete(snapshot.day)) dismiss(); } finally { setBusy(false); }
      }}>{en ? "Mark complete" : "确认记全"}</Button> :
        <Button variant="quiet" onClick={() => openDay(snapshot.day)}>{en ? "View yesterday" : "查看昨天"}</Button>}
      <button type="button" className="text-link" disabled={busy} onClick={dismiss}>{en ? "Skip" : "忽略"}</button>
    </div>
  </aside>;
}

export function Dashboard({ today, profile, dayStats, records, foods, workouts, onFood, stepHistory, correctSteps,
  onWeight, onFoodComplete, onFoodEdit, onFoodDelete, onWorkoutEdit, onWorkoutDelete, overviewHealth, accountScope, confirmYesterday, openDay, nights, sleepCurrent }: {
  today: string; profile: Profile; dayStats: CalendarDayStats; records: Row[]; nights: Night[]; sleepCurrent: boolean;
  stepHistory: StepHistoryView; correctSteps: (row: StepDay, value: number | null) => Promise<void>;
  foods: LogRow<"food">[]; workouts: LogRow<"workout">[];
  onFood: () => void; onWeight: () => void; onFoodComplete: (complete: boolean) => void;
  overviewHealth: ReactNode; accountScope: string; confirmYesterday: (day: string) => Promise<boolean>; openDay: (day: string) => void;
  onFoodEdit: (row: LogRow<"food">) => void; onFoodDelete: (row: LogRow<"food">) => void;
  onWorkoutEdit: (row: LogRow<"workout">) => void; onWorkoutDelete: (row: LogRow<"workout">) => void;
}) {
  const { language, t } = useLanguage();
  // Anchor every card, including the weight trend, to the displayed day.
  const { day } = dayStats;
  const isToday = day === today;
  const weightHistory = datedWeighIns(analyticsRows(records));
  const stats = trend(weightHistory, day, profile);
  const currentTrend = currentWeightTrend(weightHistory, day);
  const dailyFoods = foods.filter(({ payload }) => payload.day === day);
  const dailyWorkouts = workouts.filter(({ payload }) => payload.day === day).sort((a, b) => b.payload.time - a.payload.time);
  const showWeight = isToday || Boolean(stats.latest);
  const copy = nutritionCopy[language];
  const { energy } = dayStats;
  const en = language === "en";
  const mealRows = useMemo(() => analyticsRows(records), [records]);
  const tags = useMemo(() => flexibleMeals(mealRows, day), [mealRows, day]);
  const dailyTags = tags.filter((tag) => tag.day === day);
  const overview = useMemo(() => flexibleMealOverview(mealRows, day, tags), [mealRows, day, tags]);
  const steps = stepHistory.byDay;
  const plan = useMemo(() => flexibleMealPlan(overview, day, profile.flexibleMealsPerWeek, overview.latest && profile.flexibleMealsPerWeek
    ? flexibleAdvice(mealRows, profile, day, nights, sleepCurrent, steps, overview.latest) : undefined),
  [overview, day, mealRows, profile, nights, sleepCurrent, steps]);
  const lastDay = overview.latest ? dateTitle(overview.latest.day, language) : "—";
  const elapsed = overview.daysSince == null ? "—" : overview.daysSince === 0 ? (en ? "Today" : "今天") :
    en ? `${overview.daysSince} day${overview.daysSince === 1 ? "" : "s"} ago` : `${overview.daysSince} 天前`;

  return <div className="dashboard-overview">
    <Budget flexibleDay={dailyTags.length > 0} day={dayStats} records={records} profile={profile} today={today} onFoodComplete={onFoodComplete} steps={stepHistory.byDay} foods={dailyFoods}/>
    {isToday && <YesterdayFoodReminder key={accountScope} records={records} profile={profile} today={today} scope={accountScope} steps={stepHistory.byDay} complete={confirmYesterday} openDay={openDay}/>}
    {overviewHealth}
    <div className="dashboard-grid">
    <div className="dashboard-column">
      <section className="card meals-card">
        <CardHead title={t(isToday ? "今日饮食" : "当天饮食")} icon="food"><a className="text-link" href="#food">{t("饮食历史")}</a></CardHead>
        {dailyFoods.length ? <FoodList rows={dailyFoods} asTable onEdit={onFoodEdit} onDelete={onFoodDelete} mealBadge={(meal) => {
          const tag = dailyTags.find((entry) => entry.meal === meal);
          return tag && <span className="meal-flexible-inline" title={flexibleMarkerReason(tag, en)} role="img"
            aria-label={`${en ? "Flexible Meal" : "放纵餐"} · ${flexibleMarkerReason(tag, en)}`}>
            <span aria-hidden="true"> · {en ? "Flexible Meal" : "放纵餐"}</span>
          </span>;
        }}/> :
          <Empty icon="bowl" title={t(isToday ? "今天还没有饮食记录。" : "当天没有饮食记录。")}
            action={<Button onClick={onFood} icon="plus">{t("添加食物")}</Button>}/>}
        <div className="meal-plan-reference">
          <dl>
            <div><dt>{en ? "Last flexible meal" : "上次放纵餐"}</dt><dd>{lastDay}{overview.latest && ` · ${elapsed}`}</dd></div>
            {plan.referenceDate && <div><dt>{en ? "Next reference date" : "下次参考安排"}</dt><dd>{dateTitle(plan.referenceDate, language)}</dd></div>}
          </dl>
          {plan.referenceDate && <p className="fine">{plan.referenceReached ? (en ? "The reference date is optional." : "已到参考日期，按自己的安排即可。") :
            flexiblePlanCopy[plan.code][en ? 1 : 0]}</p>}
        </div>
      </section>
    </div>
    <div className="dashboard-column">
      <section className="card today-workouts">
        <CardHead title={isToday ? (en ? "Training & energy today" : "今日训练与消耗") : (en ? "Training & energy" : "当天训练与消耗")}
          icon="lift"><a className="text-link" href="#training">{t("训练记录")}</a></CardHead>
        <dl className="energy-measures workout-energy-totals">
          <div><dt>{energy?.source === "calibrated" ? copy.calibration : copy.formula}</dt>
            <dd>{energy?.baseline == null ? "—" : <>{whole.format(energy.baseline)} <small>kcal</small></>}</dd></div>
          <div><dt>{copy.addedEnergy}</dt><dd>{energy && (!energy.unestimatedWorkouts || energy.workoutDetails.some(({ extraKcal }) => extraKcal !== null)) ?
            <>{whole.format(energy.training)} <small>kcal</small></> : "—"}</dd></div>
        </dl>
        <WalkingEnergy key={accountScope + ":" + day} row={stepHistory.byDay.get(day)} day={dayStats} today={today}
          status={stepHistory.status} onCorrect={correctSteps}/>
        {dailyWorkouts.length ? <WorkoutList rows={dailyWorkouts} energyWeight={dayStats.weight} onEdit={onWorkoutEdit} onDelete={onWorkoutDelete}/> :
          <p className="muted inner-text">{copy.trainingEmpty}</p>}
      </section>
      <section className="card weight-card card-priority">
        <CardHead title={t("体重趋势")} icon="scale"><button type="button" className="text-link" onClick={onWeight}>{t("记录体重")}</button></CardHead>
        <div className="weight-highlight">
          <div><strong>{showWeight ? number.format(stats.current) : "—"}</strong>{showWeight && <> <span>kg</span></>}</div>
          <span className="weight-caption">{stats.latest ? t`${compactDay(stats.latest.day, language)} 实测` :
            t(isToday ? "设置体重" : "截至当天暂无体重记录")}</span>
        </div>
        <WeightPlot rows={stats.sorted} today={day} days={30}/>
        <p className="fine" title={weightTrendCoverage(currentTrend, language)}>{weightTrendLabel(currentTrend.kgPerWeek, language)}</p>
        <div className="weight-card-footer">
          <span>{stats.recent ? t`7 日均重 ${number.format(stats.recent.kg)} kg` : t`目标 ${number.format(profile.goalWeight)} kg`}</span>
          <a className="text-link" href="#progress">{t("查看进度")}</a>
        </div>
      </section>
    </div>
    </div>
  </div>;
}
