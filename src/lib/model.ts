import type { TrainingCycleSettings } from "./training-cycle.ts";

// Shared records and configurable targets.
export const ACTIVITIES = ["rest", "strength", "basketball", "both"] as const;
export type Activity = typeof ACTIVITIES[number];
export const ACTIVITY_LABELS: Record<Activity, string> = {
  rest: "休息", strength: "力量", basketball: "篮球", both: "力量 + 篮球",
};

export const MEALS = ["breakfast", "lunch", "dinner", "snack"] as const;
export type Meal = typeof MEALS[number];
export const MEAL_LABELS: Record<Meal, string> = {
  breakfast: "早餐", lunch: "午餐", dinner: "晚餐", snack: "加餐",
};

export const MUSCLES = ["chest", "back", "shoulders", "legs", "arms", "core"] as const;
export type Muscle = typeof MUSCLES[number];
export const MUSCLE_LABELS: Record<Muscle, string> = {
  chest: "胸", back: "背", shoulders: "肩", legs: "腿", arms: "手臂", core: "核心",
};

export const WORKOUT_KINDS = ["strength", "basketball", "running", "incline", "cycling", "walking", "treadmill", "other"] as const;
export type WorkoutKind = typeof WORKOUT_KINDS[number];
export const WORKOUT_LABELS: Record<WorkoutKind, string> = {
  strength: "力量训练", basketball: "篮球", running: "跑步", incline: "跑步机爬坡", cycling: "骑车",
  walking: "步行", treadmill: "跑步机", other: "其他有氧",
};

export const ACTIVITY_LEVELS = {
  low: { label: "久坐 · 很少训练", factor: 1.2 },
  light: { label: "轻度 · 平日步数低", factor: 1.375 },
  moderate: { label: "中度 · 经常训练", factor: 1.55 },
  high: { label: "高度 · 日常活动多", factor: 1.725 },
};

export type Nutrition = { kcal: number; protein: number; carbs: number; fat: number };
export type Bounds = { low: Nutrition; high: Nutrition };
export type FoodSource = "usda-reference" | "usda-live" | "estimate" | "label" | "manual";
export type FoodSpec = {
  name: string;
  aliases: string[];
  category: "主食" | "蛋白质" | "蔬果" | "餐馆" | "补剂" | "其他";
  source: FoodSource;
  base: Nutrition;
  basisGrams: number | null;
  defaultUnit: string;
  defaultAmount: number;
  portions: Record<string, number>;
  bounds?: Bounds;
  fdcId?: number;
  note?: string;
};
export const FOOD_WEIGHT_BASES = ["raw", "cooked", "dry", "as_served"] as const;
export type FoodWeightBasis = typeof FOOD_WEIGHT_BASES[number];

export const NUTRITION_ORIGINS = ["packaged_label", "weighed_database", "portion_estimate", "restaurant_estimate", "image_estimate", "user_supplied"] as const;
export type NutritionOrigin = typeof NUTRITION_ORIGINS[number];
export type FoodDraft = {
  name: string;
  spec: FoodSpec | null;
  amount: number;
  unit: string;
  grams: number | null;
  estimatedPortion: boolean;
  nutritionOrigin?: NutritionOrigin;
  weightBasis?: FoodWeightBasis;
  photoRange?: { low: number; high: number };
  reportedNutrition?: Partial<Nutrition>;
  note: string;
  lookup: string;
};
export type FoodLog = FoodDraft & { day: string; meal: Meal; time: number; mealScene?: FlexibleMealScene };
export const FLEXIBLE_MEAL_SCENES = ["occasion", "social_meal", "planned_treat", "post_strength", "post_basketball"] as const;
export type FlexibleMealScene = typeof FLEXIBLE_MEAL_SCENES[number];
export type FlexibleMealSource = "manual" | "automatic";
export type FlexibleMealEvidence = {
  mealKcal: number; usualKcal: number; exerciseAllowanceKcal: number; intakeKcal: number;
  targetKcal: number | null; balanceKcal: number | null; signals: string[];
};
export type FlexibleMeal = { day: string; meal: Meal; foodIds: string[]; note: string; scene?: FlexibleMealScene;
  marked?: false; source?: FlexibleMealSource; evidence?: FlexibleMealEvidence };
export const HEALTH_EVENT_KINDS = ["illness", "stress", "travel", "alcohol", "schedule", "other"] as const;
export type HealthEvent = { category: typeof HEALTH_EVENT_KINDS[number]; start: string; end: string; title: string; note: string };
export type MealCombination = { name: string; meal: Meal; items: FoodDraft[] };
export type FoodPreset = { spec: FoodSpec; amount: number; unit: string; grams: number | null };

export type WeightUnit = "lb" | "kg";
export const LOAD_MODES = ["dumbbell", "barbell", "plates", "machine", "bodyweight", "assisted", "other", "unknown"] as const;
export type LoadMode = typeof LOAD_MODES[number];
export type WeightInput = { weight: number; unit: WeightUnit };

// Keep the original unit on every set and retain the equipment setup with the recording.
export type StrengthDefinition = {
  exerciseId: string;
  name: string;
  muscle: Muscle;
  mode: LoadMode;
  variant: string;
  dumbbells?: 1 | 2;
  bar?: WeightInput | null;
};
export type Rir = 0 | 1 | 2 | 3 | 4;
export const isRir = (value: unknown): value is Rir => value === 0 || value === 1 || value === 2 || value === 3 || value === 4;

export type StrengthSet = {
  weight: number | null;
  unit: WeightUnit | null;
  reps: number | null;
  rir?: Rir;
  warmup?: boolean;
  note?: string;
};
export type StrengthMove = StrengthDefinition & { sets: StrengthSet[] };
export type StrengthFavorite = StrengthDefinition & { unit: WeightUnit };

export type Exercise = {
  name: string;
  muscle: Muscle;
  weight: number;
  unit: WeightUnit;
  sets: number;
  reps: number;
};
export type WorkoutIntensity = "light" | "moderate" | "vigorous";
export type StrengthRole = "auto" | "main" | "accessory";
export type DeviceCalories = { kcal: number; source: string; kind: "active" | "total" | "unknown" };
export const WORKOUT_MEASUREMENT_LIMITS = {
  speedKph: 50, gradePercent: { min: -30, max: 40 }, distanceKm: 300, kcal: 5000, textLength: 100,
} as const;

// Observations and a separately confirmed active-calorie correction belong to the same workout.
export type WorkoutMeasurements = {
  intensity?: WorkoutIntensity;
  speedKph?: number;
  gradePercent?: number;
  distanceKm?: number;
  deviceCalories?: DeviceCalories;
  activeCaloriesOverride?: number;
  activityName?: string;
};
export type Workout = {
  day: string;
  kind: WorkoutKind;
  exercises: Exercise[];
  strengthDetails?: StrengthMove[];
  strengthRole?: StrengthRole;
  muscles?: Muscle[];
  minutes: number | null;
  note: string;
  time: number;
} & WorkoutMeasurements;
export type WorkoutPreset = Pick<Workout, "kind" | "exercises" | "strengthDetails" | "muscles" | "minutes" | "note"> &
  Omit<WorkoutMeasurements, "deviceCalories" | "activeCaloriesOverride"> & { name: string };

// Interpret the primary muscle of logged pull-ups without changing the original move.
const pullUpName = /引体向上|\b(?:pull|chin)[ -]?ups?\b/i;
export function recordedExerciseMuscle(move: { name: string; muscle: Muscle }): Muscle {
  return pullUpName.test(move.name) ? "back" : move.muscle;
}

// A workout can name the muscle group before its exercise details are known.
export function workoutMuscles(workout: Workout): Muscle[] {
  const moves = [...(workout.exercises ?? []), ...(workout.kind === "strength" ? workout.strengthDetails ?? [] : [])];
  const listed = workout.muscles ?? [];
  const onlyPullUps = moves.length ? moves.every(({ name }) => pullUpName.test(name))
    : /^(?:自重|负重)?引体向上|^(?:weighted |bodyweight )?(?:pull|chin)[ -]?ups?\b/i.test(workout.note?.trim() ?? "")
      && listed.every((muscle) => muscle === "back" || muscle === "arms")
      && !/[+＋、]|二头|三头|弯举|curls?\b|triceps\b|biceps\b/i.test(workout.note);
  const primary = onlyPullUps ? [...listed.filter((muscle) => muscle !== "arms"), "back" as const] : listed;
  const actual = new Set([...primary, ...moves.map(recordedExerciseMuscle)]);
  return MUSCLES.filter((muscle) => actual.has(muscle));
}

export type CalibrationWindow = 14 | 30;
export type TdeeCalibration = { baseline: number; tdee: number; fromDay: string; days: CalibrationWindow; walkingAdjustment?: number; formula?: true };
export const DEFAULT_DEFICIT = { min: 600, max: 750 } as const;

export type StrengthHistoryLink = { setup: string; ids: string[] };

export type BodyMeasurement = {
  id: string; day: string; source: "tape" | "scale" | "clinic" | "other"; waist?: number; fat?: number;
};

export type Profile = {
  bodyMeasurements?: BodyMeasurement[];
  sex: "male" | "female";
  age: number | null;
  height: number;
  weight: number;
  goalWeight: number;
  goalDay: string;
  level: keyof typeof ACTIVITY_LEVELS;
  calories: Record<Activity, number>;
  protein: number;
  fat: number;
  paceMin: number;
  paceMax: number;
  sleepGoalMinutes?: number;
  flexibleMealsPerWeek?: number | null;
  smartFlexibleMeals?: boolean;
  flexibleAuto?: boolean;
  flexibleThresholdKcal?: number | null;
  smartFoodCompletion?: boolean;
  handledReview?: string;
  deficitLower?: number;
  deficitUpper?: number;
  energyCalibrations?: TdeeCalibration[];
  strengthHistoryLinks?: StrengthHistoryLink[];
  trainingCycle?: TrainingCycleSettings;
};

// The demo starts with illustrative targets. Real profiles are saved separately.
export const DEFAULT_PROFILE: Profile = {
  sex: "male",
  age: null,
  height: 175,
  weight: 75,
  goalWeight: 70,
  goalDay: "",
  level: "light",
  calories: { rest: 1900, strength: 2050, basketball: 2200, both: 2350 },
  protein: 140,
  fat: 60,
  paceMin: 0.4,
  paceMax: 0.6,
};

export function dailyTarget(profile: Profile, activity: Activity): Nutrition {
  return targetFromCalories(profile, profile.calories[activity]);
}

// Keep the chosen macro targets whenever the suggested calorie budget changes.
export function targetFromCalories(profile: Profile, kcal: number): Nutrition {
  return {
    kcal, protein: profile.protein, fat: profile.fat,
    carbs: Math.max(0, (kcal - profile.protein * 4 - profile.fat * 9) / 4),
  };
}

export function energyEstimate(profile: Profile) {
  if (!profile.age) return null;
  const sexConstant = profile.sex === "male" ? 5 : -161;
  const bmr = 10 * profile.weight + 6.25 * profile.height - 5 * profile.age + sexConstant;
  return { bmr: Math.round(bmr), tdee: Math.round(bmr * ACTIVITY_LEVELS[profile.level].factor) };
}

export const SLEEP_SEGMENT_KINDS = ["main", "nap", "catch_up"] as const;
export type SleepSegment = { kind: typeof SLEEP_SEGMENT_KINDS[number]; startAt: string; endAt: string };
export type SleepSegments = { day: string; segments: SleepSegment[] };

export type Records = {
  profile: Profile;
  food: FoodLog;
  flexible_meal: FlexibleMeal;
  sleep_segments: SleepSegments;
  food_day: { day: string; target?: Nutrition | null; complete?: boolean };
  workout: Workout;
  weight: { day: string; kg: number };
  activity: { day: string; activity: Activity };
  food_preset: FoodPreset;
  meal_combo: MealCombination;
  health_event: HealthEvent;
  workout_preset: WorkoutPreset;
  strength_exercise: StrengthFavorite;
};
export type RecordKind = keyof Records;

export type Change<K extends RecordKind = RecordKind> = {
  kind: K;
  id: string;
  payload: Records[K] | null;
  sample?: boolean;
};

export type Row<K extends RecordKind = RecordKind> = Change<K> & {
  revision: number;
  cursor: number;
};
export type LogRow<K extends RecordKind> = Row<K> & { payload: Records[K] };

export function recordsOf<K extends RecordKind>(rows: Row[], kind: K): LogRow<K>[] {
  return rows.filter((row) => row.kind === kind && row.payload !== null) as LogRow<K>[];
}

export function rowKey(row: Pick<Row, "kind" | "id">) {
  return `${row.kind}:${row.id}`;
}

export function makeId() {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function activityFor(workouts: Workout[]): Activity {
  const strength = workouts.some((workout) => workout.kind === "strength");
  const basketball = workouts.some((workout) => workout.kind === "basketball");
  if (strength && basketball) return "both";
  if (strength) return "strength";
  return basketball ? "basketball" : "rest";
}
