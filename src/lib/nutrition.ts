import type { Bounds, FoodDraft, FoodSpec, Nutrition } from "./model.ts";
import { translate, type Language } from "./locale.ts";

// Nutrition always scales from a known reference or the user's confirmed totals.
export const ZERO: Nutrition = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
export const MACROS = ["protein", "carbs", "fat"] as const;
export type Macro = typeof MACROS[number];
export const NUTRIENTS = ["kcal", ...MACROS] as const;
export const NUTRIENT_LABEL = { kcal: "热量", protein: "蛋白质", carbs: "碳水", fat: "脂肪" };

export function nutrition(kcal: number, protein: number, carbs: number, fat: number): Nutrition {
  return { kcal, protein, carbs, fat };
}
export function scale(value: Nutrition, factor: number): Nutrition {
  return nutrition(value.kcal * factor, value.protein * factor, value.carbs * factor, value.fat * factor);
}
export function sum(entries: Nutrition[]): Nutrition {
  return entries.reduce((total, entry) => nutrition(
    total.kcal + entry.kcal, total.protein + entry.protein, total.carbs + entry.carbs, total.fat + entry.fat,
  ), ZERO);
}
export function round(value: number, places = 1) {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}
export const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

// Standard tolerance for advice on profiles without a personal reference band.
export function proteinAdviceFloor(target: number) {
  return target * .95;
}

// Express what the remainder could buy if it were entirely allocated to carbohydrates.
export function remainingCaloriesAsCarbs(budget: number | null, logged: number | null) {
  return budget === null || logged === null ? null : Math.max(0, budget - logged) / 4;
}

const WEIGHT_UNITS: Record<string, number> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 };
export function weightInGrams(amount: number, unit: string) {
  return Object.hasOwn(WEIGHT_UNITS, unit) ? amount * WEIGHT_UNITS[unit] : null;
}

export function portionGrams(spec: FoodSpec, amount: number, unit: string) {
  if (Object.hasOwn(spec.portions, unit)) return spec.portions[unit] * amount;
  if (unit === "份" && spec.basisGrams !== 100) return spec.basisGrams === null ? null : spec.basisGrams * amount;
  return null;
}

export function fromSpec(spec: FoodSpec, amount = spec.defaultAmount, unit = spec.defaultUnit): FoodDraft {
  const weighed = weightInGrams(amount, unit);
  return {
    name: spec.name, spec, amount, unit, grams: weighed ?? portionGrams(spec, amount, unit),
    estimatedPortion: weighed === null && spec.source !== "label" && unit !== "份",
    note: "", lookup: "",
  };
}

// A confirmed total uses the current portion as its nutrition reference.
export function withNutritionTotals(entry: FoodDraft, base: Nutrition): FoodDraft {
  const grams = entry.grams ?? weightInGrams(entry.amount, entry.unit);
  return {
    ...entry, note: "", photoRange: undefined, reportedNutrition: undefined, estimatedPortion: false,
    spec: {
      name: entry.name, aliases: entry.spec?.aliases ?? [], category: entry.spec?.category ?? "其他", source: "manual",
      base, basisGrams: grams, defaultUnit: entry.unit, defaultAmount: entry.amount,
      portions: grams ? { [entry.unit]: grams / entry.amount } : {}, note: "此份营养由你手动确认。",
    },
  };
}

export function foodTotals(entry: FoodDraft): { total: Nutrition; bounds?: Bounds } | null {
  const { spec, grams, unit, amount } = entry;
  if (!spec || !Number.isFinite(amount) || amount <= 0 || amount > 10_000) return null;
  let multiplier: number;
  if (spec.basisGrams !== null) {
    const mass = grams ?? weightInGrams(amount, unit) ?? portionGrams(spec, amount, unit);
    if (mass === null || !Number.isFinite(mass) || mass <= 0 || mass > 20_000) return null;
    multiplier = mass / spec.basisGrams;
  } else {
    if (unit !== spec.defaultUnit && unit !== "份") return null;
    multiplier = amount / spec.defaultAmount;
  }
  const total = scale(spec.base, multiplier);
  if (Object.values(total).some((value) => !Number.isFinite(value) || value < 0)) return null;
  const photo = entry.photoRange;
  const bounds = photo && spec.basisGrams !== null
    ? { low: scale(spec.bounds?.low ?? spec.base, photo.low / spec.basisGrams),
        high: scale(spec.bounds?.high ?? spec.base, photo.high / spec.basisGrams) }
    : spec.bounds && { low: scale(spec.bounds.low, multiplier), high: scale(spec.bounds.high, multiplier) };
  return { total, bounds };
}

// Group repeated food names without treating entries with missing nutrition as zero.
export function nutritionSources(entries: FoodDraft[], macro: Macro) {
  const sources = new Map<string, { name: string; grams: number | null; missing: boolean }>();
  for (const entry of entries) {
    const key = normalize(entry.name);
    const source = sources.get(key) ?? { name: entry.name, grams: null, missing: false };
    const grams = foodTotals(entry)?.total[macro] ?? null;
    if (grams === null) source.missing = true;
    else source.grams = (source.grams ?? 0) + grams;
    sources.set(key, source);
  }
  return Array.from(sources.values()).sort((a, b) => (b.grams ?? -1) - (a.grams ?? -1));
}

// Count units sometimes arrive in English from imports. Show them in the reader's language.
const ENGLISH_COUNT_UNITS: Record<string, string> = {
  serving: "份", piece: "个", slice: "片", cup: "杯", bowl: "碗", scoop: "勺", can: "罐", bottle: "瓶", packet: "包",
};

export function portionText(entry: FoodDraft, language: Language = "zh") {
  const amount = number.format(entry.amount);
  const english = ENGLISH_COUNT_UNITS[entry.unit.toLowerCase()];
  const label = english && language === "zh" ? english : translate(language, entry.unit);
  const plural = language === "en" && (label !== entry.unit || english !== undefined) && entry.amount !== 1 && label !== "tsp" && label !== "tbsp";
  const spaced = language === "en" || /^[a-z]+$/i.test(label) ? " " : "";
  const grams = entry.grams === null || entry.unit === "g" ? "" :
    ` · ${entry.estimatedPortion ? translate(language, "约 ") : ""}${number.format(entry.grams)} g`;
  const basis = entry.weightBasis && {
    raw: ["生重", "raw weight"], cooked: ["熟重", "cooked weight"],
    dry: ["干重", "dry weight"], as_served: ["按上桌份量", "as served"],
  }[entry.weightBasis]?.[language === "en" ? 1 : 0];
  return `${amount}${spaced}${label}${plural ? "s" : ""}${grams}${basis ? " · " + basis : ""}`;
}

export function nutritionEvidence(entry: FoodDraft) {
  const { spec } = entry;
  const origin = entry.nutritionOrigin ?? (entry.photoRange ? "image_estimate" :
    spec?.source === "label" ? "packaged_label" :
      spec?.source === "manual" ? "user_supplied" :
        spec?.source === "estimate" && spec.category === "餐馆" ? "restaurant_estimate" :
          spec?.source === "estimate" || entry.estimatedPortion ? "portion_estimate" : null);
  const uncertain = entry.estimatedPortion || origin === "image_estimate" || origin === "restaurant_estimate" ||
    origin === "portion_estimate" || Boolean(entry.photoRange || spec?.bounds);
  const total = foodTotals(entry);
  return { origin, uncertain, kcalRange: total?.bounds ? { low: total.bounds.low.kcal, high: total.bounds.high.kcal } : null };
}

export const nutritionOriginLabels = {
  packaged_label: ["包装营养标签", "Package label"],
  weighed_database: ["实际称重与营养数据库", "Weighed portion with nutrition database"],
  portion_estimate: ["普通份量估算", "Portion estimate"],
  restaurant_estimate: ["餐馆或外卖估算", "Restaurant or takeout estimate"],
  image_estimate: ["图片识别估算", "Image estimate"],
  user_supplied: ["用户提供的营养数值", "User-supplied nutrition values"],
} as const;

export function sourceLabel(entry: FoodDraft) {
  const labels = { "usda-reference": "USDA 参考", "usda-live": "USDA 在线", estimate: "估算", label: "包装标签", manual: "手动确认" };
  return entry.spec ? labels[entry.spec.source] : "待确认";
}

export function fdcLink(id: number) {
  return `https://fdc.nal.usda.gov/food-details/${id}/nutrients`;
}

export function normalize(text: string) {
  return text.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}
