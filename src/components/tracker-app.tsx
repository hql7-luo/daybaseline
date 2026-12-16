"use client";

import { Overview } from "./v2/overview";
import { I, ButtonI } from "./v2/ui";
import { Modal as QuickDialog } from "./ui";
import { LanguageProvider, useLanguage } from "./language";
import { useEffect, useMemo, useRef, useState } from "react";
import { calendarStats, type CalendarDayStats } from "../lib/calendar";
import { reviewTdeeCalibrations, type CalibrationResult } from "../lib/calibration";
import { compactDay, dateTitle, isDay, shiftDay, todayLA } from "../lib/dates";
import { recordMealPreference, withFlexibleReconciliation } from "../lib/meal-intent";
import { flexibleMealChange, flexibleMealId, flexibleMeals, flexibleMarkerReason } from "../lib/flexible-meals";
import { FlexibleMealEditor, FlexibleMeals } from "./flexible-meals";
import { downloadCsv } from "../lib/export";
import { DEFAULT_PROFILE, makeId, recordsOf, type Change,
  type FoodDraft, type LogRow, type Meal, type Profile, type Row } from "../lib/model";
import { foodTotals, normalize, number, whole } from "../lib/nutrition";
import { CLOUD_ENABLED, DEMO_EDITION } from "../lib/public-config";
import { linkedExerciseId, matchingStrengthHistories, strengthEntries, strengthHistorySetup } from "../lib/strength";
import { readLocalDraft } from "../lib/local-draft";
import { validStepCount, type StepDay } from "../lib/steps";
import { pullSleepExport, pullSteps, updateStepOverride } from "../lib/supabase";
import { useCloudAuth, useTracker, useTrackerClock } from "../lib/use-tracker";
import { intakeStatus } from "./energy-balance";
import { Dashboard, FoodList, FoodMacros } from "./dashboard";
import { CalendarPage, MonthDatePicker } from "./calendar";
import { StepsPanel } from "./steps";
import { analyticsRows } from "../lib/analytics";
import { validHealthEvent } from "../lib/health-events";
import { MealShortcuts } from "./meal-shortcuts";
import { validMealCombination } from "../lib/meal-shortcuts";
import { NextMeal } from "./next-meal";
import { MonthlyReview, RecoveryReview } from "./period-review";
import { FoodModal, type Providers } from "./food-modal";
import { BodyMetrics, ProgressAnalytics, type SaveMeasurement } from "./progress-analytics";
import { NutritionAnalytics } from "./nutrition-analytics";
import { ProgressPage, WeightModal } from "./progress";
import { SettingsPage, type Theme } from "./settings";
import { FoodPeriod } from "./food-period";
import { SleepOverview, SleepPage } from "./sleep";
import { useSleep, useStepHistory } from "../lib/use-sleep";
import { TrainingPlanPanel } from "./training-plan";
import type { SuggestedPlan } from "../lib/training-plan";
import { TrainingPage, WorkoutModal } from "./training";
import { TrainingCyclePanel, type SaveTrainingCycle } from "./training-cycle";
import { Button, CardHead, Empty, Icon, IconButton, type IconName } from "./ui";

const nav = [
  { id: "today", label: "总览", title: "今日总览", icon: "home" },
  { id: "food", label: "饮食", title: "饮食记录", icon: "food" },
  { id: "sleep", label: "睡眠", title: "睡眠管理", icon: "moon" },
  { id: "training", label: "训练", title: "训练记录", icon: "lift" },
  { id: "progress", label: "进度", title: "减脂进度", icon: "chart" },
  { id: "calendar", label: "日历", title: "健康日历", icon: "calendar" },
  { id: "settings", label: "设置", title: "个人设置", icon: "settings" },
] as const satisfies { id: string; label: string; title: string; icon: IconName }[];
type Page = typeof nav[number]["id"];
const offline: Providers = { ai: false, usda: false, vision: false };

type FoodDialog = { kind: "food"; day: string; meal?: Meal; items?: FoodDraft[]; keepDay?: boolean; shortcut?: boolean; row?: LogRow<"food"> };
type Dialog = FoodDialog
  | { kind: "flexible"; day: string; meal: Meal; marked: boolean; note?: string; source?: "manual" | "automatic" }
  | { kind: "training"; day?: string; row?: LogRow<"workout">; plan?: SuggestedPlan }
  | { kind: "weight"; day?: string; row?: LogRow<"weight"> } | { kind: "date-picker" };

function mountName() {
  const hash = window.location.hash.slice(1);
  return nav.find(({ id }) => id === hash)?.id ?? "today";
}

const navLabels = { today:"Today",food:"Food",sleep:"Sleep",training:"Training",progress:"Progress",calendar:"Calendar",settings:"Settings" };
const allowLanguage = !DEMO_EDITION;

function LanguageSwitch() {
  const { language, setLanguage } = useLanguage();
  const next = language === "zh" ? "en" : "zh";
  return <button type="button" className="language-switch" aria-label={next === "en" ? "Switch to English" : "Switch to Chinese"}
    onClick={() => setLanguage(next)}><span lang={next === "en" ? "en" : "zh-CN"}>{next === "en" ? "English" : "中文"}</span></button>;
}

// Only the chosen day is rendered, regardless of how many dates have records.
function FoodHistory({ today, day, stats, onFoodComplete, rows, presets, open, openMeal, edit, remove, copy, deletePreset, tags, editTag, removeTag }: {
  today: string; day: string; rows: LogRow<"food">[]; presets: LogRow<"food_preset">[];
  tags: ReturnType<typeof flexibleMeals>; editTag: (meal: Meal, tag?: ReturnType<typeof flexibleMeals>[number]) => void;
  stats: CalendarDayStats; onFoodComplete: (complete: boolean) => void;
  open: (date: string) => void; openMeal: (meal: Meal) => void; edit: (row: LogRow<"food">) => void; remove: (row: LogRow<"food">) => void;
  copy: (meal: Meal, rows: LogRow<"food">[]) => void; deletePreset: (row: LogRow<"food_preset">) => void; removeTag: (meal: Meal) => void;
}) {
  const { language, t } = useLanguage();
  const label = day === today ? t("今天") : day === shiftDay(today, -1) ? t("昨天") : compactDay(day, language);
  const entries = rows.filter(({ payload }) => payload.day === day);
  const total = stats.nutritionIntake;
  return <div className={presets.length ? "subpage-grid food-daily-layout" : "dashboard-column"}>
    <section className="card padded">
      <CardHead title={t`${label}的饮食`} icon="bowl"/>
      {entries.length ? <>
        <div className="history-totals">
          <strong>{total ? whole.format(total.kcal) + " kcal" : language === "en" ? "Unknown" : "未知"}</strong>
          <FoodMacros total={total} partial={stats.uncomputedFood > 0}/>
        </div>
        <div className="inline-actions wrap food-day-review">
          <span className="fine">{intakeStatus(stats, language)}</span>
          {(stats.foodMarked || (stats.kcal !== null && stats.uncomputedFood === 0)) && <details className="food-completion-actions">
            <summary>{language === "en" ? "Completeness options" : "完整性选项"}</summary>
            <button type="button" className="text-link" onClick={() => onFoodComplete(!stats.foodMarked)}>
              {stats.foodMarked ? (language === "en" ? "Reopen day" : "取消记全") : (language === "en" ? "Mark day complete" : "确认全天记全")}
            </button>
            {stats.foodCompletion === "smart" && <button type="button" className="text-link" onClick={() => onFoodComplete(false)}>
              {language === "en" ? "Reopen smart confirmation" : "取消智能确认"}
            </button>}
          </details>}
        </div>
        <FoodList rows={entries} showMacros addMeal={openMeal} onEdit={edit} onDelete={remove} onCopy={day === today ? undefined : copy} mealActions={(meal) => {
          const tag = tags.find((entry) => entry.meal === meal);
          const en = language === "en";
          return <>
            {tag && <span className="food-flexible-badge" data-source={tag.source} title={flexibleMarkerReason(tag, en)}>
              <i className="flexible-dot" data-source={tag.source}/>
              {en ? "Flexible Meal" : "放纵餐"}
              {tag.source === "automatic" && <button type="button" aria-label={en ? "Remove automatic tag" : "取消自动标记"}
                onClick={() => removeTag(meal)}>×</button>}
            </span>}
            <details className="food-meal-menu">
              <summary aria-label={en ? "Meal options" : "餐食更多操作"}>⋯</summary>
              <button className="text-link" type="button" onClick={(event) => {
                event.currentTarget.closest("details")?.removeAttribute("open");
                editTag(meal, tag);
              }}>{tag ? (en ? "Edit tag" : "编辑放纵餐标记") : (en ? "Mark as Flexible Meal" : "标记为放纵餐")}</button>
            </details>
          </>;
        }}/>
      </> : <Empty title={t(day === today ? "今天还没有记录。" : "这一天还没有记录。")} icon="bowl"/>}
      <Button icon="plus" onClick={() => open(day)}>{t`添加到${label}`}</Button>
    </section>
    {presets.length > 0 && <section className="card padded">
      <CardHead title={t("常吃食物")} icon="star"/>
      {presets.map((preset) => <div key={preset.id} className="history-row">
        <span>{t(preset.payload.spec.name)}</span>
        <IconButton icon="trash" label={t`删除常吃 ${t(preset.payload.spec.name)}`} onClick={() => deletePreset(preset)}/>
      </div>)}
    </section>}
  </div>;
}

export default function TrackerApp() {
  return <LanguageProvider><Tracker/></LanguageProvider>;
}

function Tracker() {
  const { language, t } = useLanguage();
  const { today, now } = useTrackerClock();
  const auth = useCloudAuth();
  const store = useTracker(today, auth);
  const [quickAdd, setQuickAdd] = useState(false);
  const [page, setPage] = useState<Page>("today");
  const [recordDay, setRecordDay] = useState<string | null>(null);
  // The page is prerendered at build time, so only show the date once the browser knows today.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [foodView, setFoodView] = useState<"day" | "week" | "month">("day");
  const [sleepRange, setSleepRange] = useState<7 | 30 | 90>(7);
  const [theme, setTheme] = useState<Theme>("light");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: Change[] } | null>(null);
  const [providerFlags, setProviderFlags] = useState<Providers>(offline);
  const [trainingFocus, setTrainingFocus] = useState<string>();
  const calendarJump = useRef<{ page: Page; day: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Use the same date selection for the overview and both record pages.
  const datePickerMode = page === "today" || page === "sleep" ? "balance" : page === "food" || page === "training" ? page : null;
  const viewedDay = recordDay ?? today;
  const sleepEnabled = page === "today" || page === "sleep" || page === "progress" || page === "training" || page === "food";
  const sleep = useSleep(auth, today, (page === "progress" || page === "training" || page === "food") ? today : viewedDay, sleepEnabled, page === "sleep" && sleepRange === 90 ? 90 : 30);
  const historicalOverview = page === "today" && viewedDay !== today;
  const pageTitle = historicalOverview ? t`${dateTitle(viewedDay, language).replace("星期", " 周")} 总览` : page === "sleep" && language === "en" ? "Sleep" : t(nav.find(({ id }) => id === page)!.title);
  const selectDay = (day: string) => setRecordDay(day);

  // Step through calendar days and resume the live overview on today's date.
  function stepOverviewDay(offset: -1 | 1) {
    setRecordDay((selected) => {
      const next = shiftDay(selected ?? today, offset);
      return next >= today ? null : next;
    });
  }

  useEffect(() => {
    const change = () => {
      const destination = mountName();
      setPage(destination);
      setQuickAdd(false);
      if (destination === "food") setFoodView("day");
      if (calendarJump.current?.page === destination) {
        setRecordDay(calendarJump.current.day);
        calendarJump.current = null;
      } else if (destination !== "sleep") setRecordDay(null);
      setDialog((current) => current?.kind === "date-picker" ? null : current);
      window.scrollTo({ top: 0 });
    };
    change();
    window.addEventListener("hashchange", change);
    let appearance: Theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    try {
      const saved = localStorage.getItem("cut-log:theme");
      if (saved === "light" || saved === "dark") appearance = saved;
    } catch { /* The device appearance remains available. */ }
    document.documentElement.dataset.theme = appearance;
    setTheme(appearance);
    return () => window.removeEventListener("hashchange", change);
  }, []);

  useEffect(() => {
    if (auth.ready) setPage(mountName());
  }, [auth.ready]);

  useEffect(() => {
    if (!CLOUD_ENABLED || !auth.session?.user.id) return;
    let active = true;
    fetch("/api/providers", { cache: "no-store" }).then((response) => response.ok ? response.json() : offline)
      .then((value) => { if (active) setProviderFlags(value); }).catch(() => {});
    return () => { active = false; };
  }, [auth.session?.user.id]);

  const scope = auth.session?.user.id ?? "guest";
  useEffect(() => { setDialog(null); setToast(null); setRecordDay(null); setTrainingFocus(undefined); }, [scope]);

  const themeChange = (next: Theme) => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("cut-log:theme", next); } catch { }
  };

  function notify(text: string, undo?: Change[]) {
    if (timer.current) clearTimeout(timer.current);
    setToast({ text, undo });
    timer.current = setTimeout(() => setToast(null), undo ? 12_000 : 4500);
  }

  const openFood = (day = today, options?: Pick<FoodDialog, "meal" | "items" | "keepDay" | "shortcut">) =>
    setDialog({ kind: "food", day, ...options });
  const addFoodOnDate = (day: string) => openFood(day, { keepDay: true });
  const editFood = (row: LogRow<"food">) => setDialog({
    kind: "food", row, day: row.payload.day, meal: row.payload.meal, items: [row.payload],
  });
  const addWorkout = (day = today) => setDialog({ kind: "training", day });
  const addWeight = () => setDialog({ kind: "weight", day: viewedDay });
  const editWorkout = (row: LogRow<"workout">) => setDialog({ kind: "training", row });
  const editWeight = (row: LogRow<"weight">) => setDialog({ kind: "weight", row });
  const close = () => setDialog(null);

  async function remove(row: Row) {
    try {
      await saveRecords([{ kind: row.kind, id: row.id, payload: null }]);
      notify("已删除记录。", [row]);
    } catch (error) { notify((error as Error).message); }
  }

  async function saveProfile(nextProfile: Profile) {
    await saveRecords((rows) => {
      const current = recordsOf(rows, "profile")[0]?.payload ?? profile;
      return [{ kind: "profile", id: "personal", payload: { ...nextProfile,
        trainingCycle: current.trainingCycle, energyCalibrations: current.energyCalibrations, handledReview: current.handledReview, flexibleMealsPerWeek: current.flexibleMealsPerWeek, strengthHistoryLinks: current.strengthHistoryLinks, bodyMeasurements: current.bodyMeasurements } }];
    });
    notify("已保存设置。");
  }

  // Patch this section against the latest profile so settings and measurements can coexist.
  const saveBodyMeasurement: SaveMeasurement = async (id, measurement) => {
    await saveRecords((rows) => {
      const row = recordsOf(rows, "profile").find((item) => item.id === "personal");
      const current = row?.payload ?? profile;
      const bodyMeasurements = (current.bodyMeasurements ?? []).filter((item) => item.id !== id);
      if (measurement) bodyMeasurements.push(measurement);
      return [{ kind: "profile", id: "personal", payload: { ...current, bodyMeasurements } }];
    });
  };

  async function acknowledgeReview(day: string) {
    await saveRecords((rows) => [{ kind: "profile", id: "personal", payload: {
      ...(recordsOf(rows, "profile")[0]?.payload ?? profile), handledReview: day,
    } }]);
    notify("已保存设置。");
  }

  const foods = useMemo(() => recordsOf(store.rows, "food").sort((a, b) => b.payload.day.localeCompare(a.payload.day) || b.payload.time - a.payload.time), [store.rows]);
  const tags = useMemo(() => flexibleMeals(store.rows, today), [store.rows, today]);
  const workouts = useMemo(() => recordsOf(store.rows, "workout"), [store.rows]);
  const strengthFavorites = useMemo(() => recordsOf(store.rows, "strength_exercise"), [store.rows]);
  const weights = useMemo(() => recordsOf(store.rows, "weight"), [store.rows]);
  const presets = useMemo(() => recordsOf(store.rows, "food_preset"), [store.rows]);
  const workoutPresets = useMemo(() => recordsOf(store.rows, "workout_preset"), [store.rows]);
  const latest = [...weights].filter((row) => !row.sample).sort((a, b) => b.payload.day.localeCompare(a.payload.day))[0]?.payload.kg;
  const exampleProfile = useMemo(() => ({ ...DEFAULT_PROFILE, height: 175, weight: 75, goalWeight: 70,
    calories: { rest: 1900, strength: 2050, basketball: 2200, both: 2350 },
    protein: 140, fat: 60, goalDay: shiftDay(today, 84) }), [today]);
  const profile = recordsOf(store.rows, "profile")[0]?.payload ?? (auth.session ? DEFAULT_PROFILE : exampleProfile);
  const historyLinks = profile.strengthHistoryLinks;
  const workoutHistory = useMemo(() => strengthEntries(workouts, today, historyLinks), [workouts, today, historyLinks]);
  // Update just the rotation state against the latest profile snapshot.
  const saveTrainingCycle: SaveTrainingCycle = async (update) => {
    await store.save((rows) => {
      const current = recordsOf(rows, "profile")[0]?.payload ?? profile;
      return [{ kind: "profile", id: "personal", payload: { ...current, trainingCycle: update(current.trainingCycle) } }];
    });
  };
  // Save the association against the latest snapshot without editing workout records.
  async function saveStrengthHistoryLink(setup: string, ids: string[], unlink = false) {
    await store.save((rows) => {
      const saved = recordsOf(rows, "profile")[0];
      const current = saved?.payload ?? profile;
      const links = current.strengthHistoryLinks ?? [];
      if (unlink) {
        return [{ kind: "profile", id: "personal", sample: saved?.sample, payload: { ...current,
          strengthHistoryLinks: links.filter((link) => link.setup !== setup || link.ids[0] !== ids[0]) } }];
      }
      const entries = strengthEntries(recordsOf(rows, "workout"), today);
      const selected = entries.find(({ move }) => move.exerciseId === ids[0] && strengthHistorySetup(move) === setup);
      const candidates = selected ? matchingStrengthHistories(entries, selected.move) : [];
      if (new Set(ids).size < 2 || ids.some((id) => !candidates.some((history) => history.id === id))) {
        throw new Error(language === "en" ? "Workout history changed. Review the matches again." : "训练历史有变化，请重新检查候选记录。");
      }
      const touched = links.filter((link) => link.setup === setup && link.ids.some((id) => ids.includes(id)));
      const linked = [...new Set([...ids, ...touched.flatMap((link) => link.ids)])];
      return [{ kind: "profile", id: "personal", sample: saved?.sample, payload: { ...current,
        strengthHistoryLinks: [...links.filter((link) => !touched.includes(link)), { setup, ids: linked }] } }];
    });
  }
  const stepHistory = useStepHistory(auth, today, store.demoSteps);
  const steps = stepHistory.byDay;

  function saveRecords(changes: Change[] | ((rows: Row[]) => Change[])) {
    return store.save((rows) => withFlexibleReconciliation(rows, typeof changes === "function" ? changes(rows) : changes,
      today, recordsOf(rows, "profile")[0]?.payload ?? profile, steps));
  }
  const liveNow = page === "today" && viewedDay === today ? now : undefined;
  const dayStats = useMemo(() => calendarStats(store.rows, profile, viewedDay, viewedDay, today, liveNow, steps).days[0],
    [store.rows, profile, viewedDay, today, liveNow, steps]);
  const hasSamples = store.rows.some((row) => row.sample);
  const useExampleHistory = DEMO_EDITION && hasSamples && analyticsRows(store.rows) === store.rows;
  const session = auth.session;
  const workoutDraftPrefix = `cut-log:workout-draft:v1:${session?.user.id ?? "guest"}:`;
  const newWorkoutDraftKey = workoutDraftPrefix + "new";
  const workoutDraftKey = dialog?.kind === "training" && dialog.row ? workoutDraftPrefix + `edit:${dialog.row.id}` : newWorkoutDraftKey;
  const hasWorkoutDraft = store.ready && Boolean(readLocalDraft(newWorkoutDraftKey));
  const draftBadge = hasWorkoutDraft && <span className="workout-draft-badge">{language === "en" ? "Draft" : "草稿"}</span>;
  const linkedFavorites = strengthFavorites.map((row) => ({ ...row,
    payload: { ...row.payload, exerciseId: linkedExerciseId(row.payload, historyLinks) } }));
  const providers = session ? providerFlags : offline;
  // Steps and sleep load separately; keep the badge honest until they arrive.
  const healthLoading = stepHistory.status === "loading" || (sleepEnabled && sleep.status === "loading");
  const status = !store.ready ? "载入中" : session ? store.problem ? "同步暂停" :
    Object.keys(store.snapshot.conflicts).length ? "待处理冲突" : store.snapshot.pending.length ? "待同步" :
      store.snapshot.pulled ? healthLoading ? "同步中" : "已同步" : "连接云端" : hasSamples ? "示例数据" : "本机记录";

  async function correctSteps(row: StepDay, value: number | null) {
    if ((value !== null && !validStepCount(value)) || row.day > today) throw new Error("steps_changed");
    if (DEMO_EDITION) await store.correctDemoSteps(row, value);
    else {
      if (!session) throw new Error("steps_changed");
      await updateStepOverride(await auth.token(), session.user.id, row, value);
      stepHistory.refresh();
    }
  }

  // Take a snapshot of the day's targets only after the user confirms their log.
  async function markFoodComplete(day: string, complete: boolean) {
    const stats = day === viewedDay ? dayStats : calendarStats(store.rows, profile, day, day, today, undefined, steps).days[0];
    if (complete && (stats.kcal === null || stats.uncomputedFood > 0 || stats.foodMarked)) return false;
    const previous = recordsOf(store.rows, "food_day").find(({ id }) => id === day);
    const dayFoods = foods.filter(({ payload }) => payload.day === day);
    const target = stats.nutritionTarget && Object.values(stats.nutritionTarget).every((value) => value <= 8000)
      ? stats.nutritionTarget : null;
    const payload = complete ? { day, target, complete: true } : { day, target: previous?.payload.target ?? null, complete: false };
    try {
      await saveRecords([{ kind: "food_day", id: day, payload,
        sample: !session && dayFoods.length > 0 && dayFoods.every(({ sample }) => sample) }]);
      const message = complete ? (language === "en" ? "Day marked complete." : "已确认全天饮食记全。")
        : (language === "en" ? "Day reopened." : "已取消记全。");
      notify(message, [previous ?? { kind: "food_day", id: day, payload: null }]);
      return true;
    } catch (error) {
      notify((error as Error).message);
      return false;
    }
  }

  // Turn the smart-confirmed days the person reviewed into manual completions in one save, with one undo.
  async function confirmSmartDays(days: string[]) {
    const stats = new Map(calendarStats(store.rows, profile, days[0], days.at(-1)!, today, undefined, steps).days.map((entry) => [entry.day, entry]));
    const previous: Change[] = [];
    const changes: Change[] = [];
    for (const day of days) {
      const entry = stats.get(day);
      if (!entry || entry.foodCompletion !== "smart" || entry.kcal === null || entry.uncomputedFood > 0 || entry.foodMarked) continue;
      const before = recordsOf(store.rows, "food_day").find(({ id }) => id === day);
      const target = entry.nutritionTarget && Object.values(entry.nutritionTarget).every((value) => value <= 8000) ? entry.nutritionTarget : null;
      previous.push(before ?? { kind: "food_day", id: day, payload: null });
      const dayFoods = foods.filter(({ payload }) => payload.day === day);
      changes.push({ kind: "food_day", id: day, payload: { day, target, complete: true }, sample: !session && dayFoods.length > 0 && dayFoods.every(({ sample }) => sample) });
    }
    if (!changes.length) throw new Error(language === "en" ? "These days changed. Review them again." : "这些日期已有变化，请重新查看。");
    await saveRecords(changes);
    notify(language === "en" ? `${changes.length} days marked complete.` : `已把 ${changes.length} 天标为手动记全。`, previous);
  }

  // Confirm the displayed estimate against the latest records before saving a new baseline.
  async function saveCalibration(proposal: CalibrationResult) {
    const selected = proposal.suggestion;
    const changed = language === "en" ? "The calibration evidence changed. Review the updated estimate." : "校准依据已更新，请重新查看估算。";
    if (!selected) throw new Error(changed);
    const calibrationSteps = session && !DEMO_EDITION
      ? new Map((await pullSteps(await auth.token(), shiftDay(today, -30), proposal.end)).map((row) => [row.day, row]))
      : steps;
    let applied = false;
    await saveRecords((rows) => {
      applied = false;
      if (todayLA() !== today) return [];
      const current = recordsOf(rows, "profile")[0]?.payload ?? profile;
      const { suggestion } = reviewTdeeCalibrations(rows, current, today, false, calibrationSteps).find(({ days }) => days === proposal.days)!;
      if (!suggestion || suggestion.tdee !== selected.tdee || suggestion.baseline !== selected.baseline
        || suggestion.walkingAdjustment !== selected.walkingAdjustment) return [];
      const history = current.energyCalibrations ?? [];
      applied = true;
      return [{ kind: "profile", id: "personal", payload: { ...current,
        energyCalibrations: [...history, { ...suggestion, days: proposal.days, fromDay: today }] } }];
    });
    if (!applied) throw new Error(changed);
    notify(language === "en" ? "Burn calibration saved." : "已保存消耗校准。");
  }

  async function restoreCalibration(index: number, expected?: NonNullable<Profile["energyCalibrations"]>[number]) {
    let restored = false;
    await saveRecords((rows) => {
      restored = false;
      if (todayLA() !== today) return [];
      const current = recordsOf(rows, "profile")[0]?.payload ?? profile;
      const history = current.energyCalibrations ?? [];
      const previous = history[index];
      if (index >= 0 && (!previous || JSON.stringify(previous) !== JSON.stringify(expected))) return [];
      if (index < 0 && !history.length) return [];
      const original = previous ?? { baseline: 0, tdee: 0, days: 14 as const, formula: true as const };
      restored = true;
      return [{ kind: "profile", id: "personal", payload: { ...current,
        energyCalibrations: [...history, { ...original, fromDay: today }] } }];
    });
    if (!restored) throw new Error(language === "en" ? "Calibration history changed. Please review it again." : "校准历史已更新，请重新查看。");
    notify(language === "en" ? "Previous baseline restored." : "已恢复先前消耗基准。");
  }

  async function exportRecords() {
    if (!session) { downloadCsv(store.rows, today, language); return; }
    try {
      const access = await auth.token();
      downloadCsv(store.rows, today, language, await pullSleepExport(access));
    } catch {
      downloadCsv(store.rows, today, language);
      notify(language === "en" ? "Sleep could not be read. Other records were exported." : "睡眠暂时无法读取，其余记录已导出。");
    }
  }

  function viewExerciseHistory(exerciseId: string) {
    setTrainingFocus(exerciseId);
    close();
    requestAnimationFrame(() => document.getElementById("strength-insights")?.scrollIntoView({ block: "start" }));
  }

  return <div className="day-shell">
    <a href="#main" className="skip" onClick={(event) => {
      event.preventDefault();
      document.getElementById("main")?.focus();
    }}>{t("跳到内容")}</a>
    <div className="db2">
      <aside>
        <a className="brand" href="#today"><span><I name="pulse" size={27}/></span>DayBaseline</a>
        <nav aria-label={t("主导航")}>{nav.map(({ id, label }) =>
          <a href={`#${id}`} key={id} aria-current={page === id ? "page" : undefined}>
            <I name={id === "today" ? "home" : id} size={21}/>
            <span>{language === "en" ? navLabels[id] : label}</span>
          </a>)}</nav>
        <div className="sideFoot">
          {allowLanguage && <LanguageSwitch/>}
          <button className="account" onClick={()=>{window.location.hash="settings"}}>
            <span><I name="user"/></span>
            <div><b>{DEMO_EDITION ? (language === "en" ? "Demo profile" : "演示档案") : language === "en" ? "Profile" : "个人设置"}</b>
              <small>{t(status)}</small></div><I name="next" size={16}/>
          </button>
        </div>
      </aside>
    </div>
    <main id="main" tabIndex={-1}>
      <div className="db2"><header className="top">
        <div className="heading"><h1>{page==="today" ? (language==="en" ? (historicalOverview?"Overview":"Today") :
          historicalOverview?"当日总览":"今日总览") : pageTitle}</h1>
          <a className="demo" href="#settings">{DEMO_EDITION && hasSamples ? (language==="en"?"2.0 Demo":"2.0 演示") : t(status)}</a>
        </div>
        {(datePickerMode || page==="sleep") && <div className="datebar">
          <ButtonI icon="back" label={t("前一天")} disabled={!store.ready} click={()=>stepOverviewDay(-1)}/>
          <button className="dateText" aria-label={t("选择日期")} aria-haspopup="dialog" disabled={!store.ready}
            onClick={()=>setDialog({kind:"date-picker"})}><I name="calendar" size={17}/>
            <span>{mounted ? dateTitle(viewedDay,language) : ""}</span></button>
          <ButtonI icon="next" label={t("后一天")} disabled={!store.ready || viewedDay>=today} click={()=>stepOverviewDay(1)}/>
          {viewedDay!==today && <button className="link" onClick={()=>setRecordDay(null)}>{t("今天")}</button>}
        </div>}
        <div className="tools">
          {allowLanguage && <div className="compact-lang"><LanguageSwitch/></div>}
          <button className="theme" aria-label={theme==="dark"?t("切换浅色"):t("切换深色")} aria-pressed={theme==="dark"}
            onClick={()=>themeChange(theme==="dark"?"light":"dark")}><I name={theme==="dark"?"sun":"sleep"} size={19}/></button>
          <button className="primary" disabled={!store.ready} onClick={()=>{
            if(page==="food") addFoodOnDate(viewedDay);
            else if(page==="training") addWorkout(viewedDay);
            else if(page==="progress") addWeight();
            else setQuickAdd(true);
          }}><I name="add" size={19}/>{language==="en"?"Log":"记录"}{page==="training" && draftBadge}</button>
        </div>
      </header></div>
      <div className="day-content">
      {store.volatile && <p className="notice storage-notice">{t("浏览器仅允许临时保存。关闭页面前可在设置中导出 CSV。")}</p>}
      {!store.ready ? <div className="card loading-card" role="status">{t(store.problem || "正在载入记录…")}</div> : <>
        {page === "sleep" && <SleepPage saveSegments={(payload) => saveRecords([{ kind: "sleep_segments", id: payload.day, payload }])} windowDays={sleepRange} setWindowDays={setSleepRange} steps={steps} view={sleep} rows={store.rows} profile={profile} day={viewedDay} today={today} select={selectDay}/>}
        {page === "today" && <Overview key={(session?.user.id ?? "guest")+viewedDay}
          snapshot={{rows:store.rows,profile,stats:dayStats,today,now,view:sleep,history:stepHistory}}
          actions={{correct:correctSteps,weight:addWeight,food:(meal,items)=>openFood(viewedDay,{meal,items,keepDay:true}),
            go:(destination,day=viewedDay)=>{
              const id=destination==="home"?"today":destination;
              if (id==="training" || id==="food" || id==="sleep") calendarJump.current={page:id,day};
              window.location.hash=id;
            }}}>
          <Dashboard today={today} profile={profile} dayStats={dayStats} stepHistory={stepHistory} correctSteps={correctSteps}
          records={store.rows} foods={foods} workouts={workouts} nights={sleep.nights} sleepCurrent={sleep.status === "ready" || sleep.status === "demo"}
          accountScope={session?.user.id ?? "guest"}
          overviewHealth={<SleepOverview now={now} steps={steps} view={sleep} rows={store.rows} profile={profile} day={viewedDay} today={today}
            saveTrainingCycle={saveTrainingCycle}/>}
          onFood={() => openFood(viewedDay, { keepDay: Boolean(recordDay) })} onWeight={addWeight}
          onFoodEdit={editFood} onFoodDelete={remove} onWorkoutEdit={editWorkout} onWorkoutDelete={remove}/></Overview>}
        {page === "food" && <div className="dashboard-column">
          <div className="segments compact food-period-select" role="group" aria-label={language === "en" ? "Food view" : "饮食视图"}>
            {(["day", "week", "month"] as const).map((view, index) => <button type="button" aria-pressed={foodView === view}
              key={view} onClick={() => setFoodView(view)}>{(language === "en" ? ["Day", "Week", "Month"] : ["日", "周", "月"])[index]}</button>)}
          </div>
          {foodView === "day" ? <FoodHistory today={today} day={viewedDay} stats={dayStats}
          onFoodComplete={(complete) => markFoodComplete(viewedDay, complete)}
          tags={tags.filter(({ day }) => day === viewedDay)} editTag={(meal, tag) =>
            setDialog({ kind: "flexible", day: viewedDay, meal, marked: Boolean(tag), note: tag?.note, source: tag?.source })}
          removeTag={(meal) => { void saveRecords((rows) => flexibleMealChange(rows, viewedDay, meal, false))
            .catch((error) => notify((error as Error).message)); }}
          rows={foods} presets={presets} open={addFoodOnDate} openMeal={(meal) => openFood(viewedDay, { meal, keepDay: true })} edit={editFood} remove={remove}
          copy={(meal, items) => openFood(today, { meal, items: items.map(({ payload }) => payload), keepDay: true })} deletePreset={remove}/> :
            <FoodPeriod rows={store.rows} profile={profile} steps={steps} day={viewedDay} today={today} view={foodView}
              browse={selectDay} select={(day) => { selectDay(day); setFoodView("day"); }}/>}
          {foodView === "day" && viewedDay === today && <NextMeal rows={store.rows} today={today} stats={dayStats}
            open={(items) => openFood(today, { items, keepDay: true })}/>}
          <MealShortcuts rows={foods} saved={recordsOf(store.rows, "meal_combo")} today={today} selected={viewedDay}
            preview={(meal, items) => openFood(today, { meal, items, keepDay: true, shortcut: true })}
            remove={remove} save={async (combo) => {
              if (!validMealCombination(combo)) throw new Error(language === "en" ? "Check the combination and portions." : "请检查组合名称及份量。");
              await saveRecords((rows) => {
                if (recordsOf(rows, "meal_combo").some(({ payload }) => normalize(payload.name) === normalize(combo.name))) {
                  throw new Error(language === "en" ? "That combination name is already in use." : "已有同名组合，请换一个名称。");
                }
                return [{ kind: "meal_combo", id: makeId(), payload: combo }];
              });
              notify(language === "en" ? "Meal combination saved." : "已保存常用组合。");
            }}/>
          <NutritionAnalytics steps={steps} records={store.rows} profile={profile} day={viewedDay} today={today}
            flexible={<FlexibleMeals rows={store.rows} profile={profile} today={today} steps={steps}
              nights={sleep.nights} sleepCurrent={sleep.status === "ready" || (sleep.status === "demo" && useExampleHistory)}
              selectFood={(day) => { selectDay(day); window.scrollTo({ top: 0 }); }}
              saveFrequency={async (value) => {
                await saveRecords((rows) => [{ kind: "profile", id: "personal",
                  payload: { ...(recordsOf(rows, "profile")[0]?.payload ?? profile), flexibleMealsPerWeek: value } }]);
              }}/>}/>
        </div>}
        {page === "training" && <div className="dashboard-column">
          <TrainingCyclePanel rows={store.rows} today={today} settings={profile.trainingCycle} onSave={saveTrainingCycle}/>
          <TrainingPlanPanel rows={store.rows} profile={profile} today={today} sleep={sleep} steps={steps} hasDraft={hasWorkoutDraft}
            open={(plan) => setDialog({ kind: "training", day: today, plan: readLocalDraft(newWorkoutDraftKey) ? undefined : plan })}/>
          <TrainingPage today={today} day={viewedDay} selectDay={selectDay} rows={workouts} presets={workoutPresets} edit={editWorkout} trainingCycleSettings={DEMO_EDITION ? undefined : profile.trainingCycle}
            add={addWorkout} remove={remove} deletePreset={remove} favorites={strengthFavorites} removeFavorite={remove} focus={trainingFocus}
            historyLinks={historyLinks} saveHistoryLink={saveStrengthHistoryLink} draftBadge={draftBadge}/>
          <StepsPanel today={today} history={stepHistory}/>
          <RecoveryReview steps={steps} rows={store.rows} profile={profile} today={today} auth={auth} examples={useExampleHistory}/>
        </div>}
        {page === "progress" && <div className="dashboard-column"><ProgressPage steps={steps} today={today} rows={weights} records={store.rows} profile={profile} sleep={sleep} add={addWeight}
          edit={editWeight} remove={remove} confirm={acknowledgeReview} confirmCalibration={saveCalibration} restoreCalibration={restoreCalibration}
          confirmSmartDays={confirmSmartDays}/>
          <ProgressAnalytics steps={steps} rows={store.rows} profile={profile} today={today}/>
          <MonthlyReview rows={store.rows} profile={profile} today={today} auth={auth} examples={useExampleHistory} stepHistory={stepHistory}/>
          <BodyMetrics items={profile.bodyMeasurements} today={today} demo={DEMO_EDITION && hasSamples} save={saveBodyMeasurement}/>
        </div>}
        {page === "calendar" && <CalendarPage rows={store.rows} profile={profile} today={today} now={now} auth={auth} examples={useExampleHistory} stepHistory={stepHistory} addFood={addFoodOnDate} removeEvent={remove}
          saveEvent={async (event, before) => {
            if (!validHealthEvent(event, today)) throw new Error(language === "en" ? "Check the event dates." : "请核对事件日期。");
            await saveRecords((rows) => {
              if (before && recordsOf(rows, "health_event").find(({ id }) => id === before.id)?.revision !== before.revision) {
                throw new Error(language === "en" ? "This event changed. Reopen it and try again." : "事件已更新，请重新打开再编辑。");
              }
              return [{ kind: "health_event", id: before?.id ?? makeId(), payload: event, sample: before?.sample }];
            });
          }}
          jump={(destination, day) => {
            calendarJump.current = { page: destination, day };
            if (destination === "progress") {
              const row = weights.filter(({ payload }) => payload.day === day)
                .sort((a, b) => b.cursor - a.cursor || b.revision - a.revision)[0];
              if (row) editWeight(row);
            }
            window.location.hash = destination;
          }} onFoodComplete={markFoodComplete}/>}
        {page === "settings" && <SettingsPage steps={steps} profile={profile} latest={latest} today={today} auth={auth}
          store={store} providers={providers} save={saveProfile} exportData={exportRecords}
          clearSamples={async () => { await store.discardExamples(); notify("示例已移除，可以开始记录。"); }}
          hasSamples={hasSamples} message={notify}/>}
      </>}
      </div>
    </main>
    {quickAdd && <QuickDialog title={language==="en"?"Log":"记录"} close={()=>setQuickAdd(false)}>
      <div className="form-stack">
        <Button icon="plus" onClick={()=>{setQuickAdd(false);addFoodOnDate(viewedDay)}}>{t("记录饮食")}</Button>
        <Button icon="plus" onClick={()=>{setQuickAdd(false);addWorkout(viewedDay)}}>{t("记录训练")}{draftBadge}</Button>
        <Button icon="plus" onClick={()=>{setQuickAdd(false);addWeight()}}>{t("记录体重")}</Button>
        <Button icon="moon" onClick={()=>{setQuickAdd(false);window.location.hash="sleep"}}>{language==="en"?"View sleep":"查看睡眠"}</Button>
      </div>
    </QuickDialog>}
    {dialog?.kind === "date-picker" && datePickerMode && <MonthDatePicker steps={steps} rows={store.rows} profile={profile} today={today}
      mode={datePickerMode} selected={viewedDay} close={close} select={(day) => { selectDay(day); close(); }}/>}
    {dialog?.kind === "flexible" && <FlexibleMealEditor {...dialog} close={close}
      save={async (marked, note, source) => {
        await saveRecords((rows) => {
          if (marked && !recordsOf(rows, "food").some(({ payload }) => payload.day === dialog.day && payload.meal === dialog.meal)) {
            throw new Error(language === "en" ? "This meal has no food records." : "该餐次没有饮食记录。");
          }
          return flexibleMealChange(rows, dialog.day, dialog.meal, marked, note, undefined, source);
        });
      }}/>}
    {dialog?.kind === "food" && <FoodModal mealRows={analyticsRows(store.rows)} smartFlexible={profile.smartFlexibleMeals !== false}
      policy={{ auto: profile.flexibleAuto, threshold: profile.flexibleThresholdKcal, profile, steps }} today={today} date={dialog.day} keepDay={dialog.keepDay} allowReplace={dialog.shortcut} initialMeal={dialog.meal} initial={dialog.items}
      entryId={dialog.row?.id} favorites={presets} history={foods.slice(0, 90)} providers={providers} getToken={auth.token} close={close}
      setFavorite={async (food) => {
        if (!food.spec) return;
        const previous = presets.find(({ payload }) => normalize(payload.spec.name) === normalize(food.name));
        await saveRecords([{ kind: "food_preset", id: previous?.id ?? makeId(),
          payload: { spec: { ...food.spec, name: food.name }, amount: food.amount, unit: food.unit, grams: food.grams } }]);
        notify("已保存常吃食物。");
      }}
      save={async (entries, day, meal, mark, scene, markerSource) => {
        if (!isDay(day) || day > today || !entries.length || entries.some((entry) => !foodTotals(entry))) throw new Error("请检查日期和营养信息。");
        const old = dialog.row;
        const changes = entries.map((entry, index): Change<"food"> => ({ kind: "food", id: old?.id ?? makeId(),
          payload: { ...entry, day, meal, time: old?.payload.time ?? Date.now() + index,
            ...(scene ? { mealScene: scene } : old?.payload.day === day && old.payload.meal === meal && old.payload.mealScene ?
              { mealScene: old.payload.mealScene } : {}) }, sample: old?.sample }));
        const undo: Change[] = old ? [old] : changes.map(({ kind, id }) => ({ kind, id, payload: null }));
        await saveRecords((rows) => {
          if (old || mark === undefined) return changes;
          if (markerSource === "automatic") return changes;
          const combined = [...rows, ...changes.map((change) => ({ ...change, revision: 0, cursor: 0 }))];
          const tags = mark ? flexibleMealChange(combined, day, meal, true, undefined, scene, markerSource)
            : recordMealPreference(combined, day, meal, scene);
          if (tags.length) {
            const id = flexibleMealId(day, meal);
            undo.push(recordsOf(rows, "flexible_meal").find((row) => row.id === id) ?? { kind: "flexible_meal", id, payload: null });
          }
          return [...changes, ...tags];
        });
        close();
        notify(old ? "已更新饮食记录。" : t`已记录 ${entries.length} 项食物。`, undo);
      }}/>}
    {dialog?.kind === "training" && <WorkoutModal key={workoutDraftKey} today={today} date={dialog.day} initial={dialog.row} plan={dialog.plan} presets={workoutPresets} close={close}
      draftKey={workoutDraftKey} history={workoutHistory} workouts={workouts} favorites={linkedFavorites} historyLinks={historyLinks}
      onViewHistory={viewExerciseHistory}
      save={async (workout, preset, savedExercises = []) => {
        if (!isDay(workout.day) || workout.day > today) throw new Error("请选择有效的训练日期。");
        const old = dialog.row;
        const id = old?.id ?? makeId();
        const changes: Change[] = [{ kind: "workout", id, payload: workout, sample: old?.sample }];
        const undo: Change[] = [old ?? { kind: "workout", id, payload: null }];
        if (preset) {
          const previous = workoutPresets.find(({ payload }) => normalize(payload.name) === normalize(preset.name));
          const presetId = previous?.id ?? makeId();
          changes.push({ kind: "workout_preset", id: presetId, payload: preset });
          undo.push(previous ?? { kind: "workout_preset", id: presetId, payload: null });
        }
        for (const favorite of new Map(savedExercises.map((item) => [item.exerciseId, item])).values()) {
          const id = favorite.exerciseId;
          const previous = strengthFavorites.find((item) => item.id === id);
          changes.push({ kind: "strength_exercise", id, payload: favorite });
          undo.push(previous ?? { kind: "strength_exercise", id, payload: null });
        }
        await saveRecords((rows) => {
          if (old && recordsOf(rows, "workout").find((row) => row.id === old.id)?.revision !== old.revision) {
            throw new Error(language === "en" ? "This workout has changed. Reopen it to edit the latest version." : "这条训练已更新，请重新打开最新版本编辑。");
          }
          return changes;
        });
        notify("训练已保存。", undo);
      }}/>}
    {dialog?.kind === "weight" && <WeightModal today={today} date={dialog.day} initial={dialog.row} close={close} save={async (day, kg) => {
      if (!isDay(day) || day > today || !Number.isFinite(kg) || kg < 25 || kg > 500) throw new Error("请检查日期和体重。");
      const before = weights.find(({ id }) => id === day);
      await saveRecords([{ kind: "weight", id: day, payload: { day, kg }, sample: dialog.row?.sample }]);
      close();
      notify("体重已保存。", [before ?? { kind: "weight", id: day, payload: null }]);
    }}/>}
    {toast && <div className="toast" role="status"><Icon name="info" size={17}/><span>{t(toast.text)}</span>
      {toast.undo && <button type="button" className="text-link" onClick={async () => {
        const undo = toast.undo;
        if (!undo) return;
        try { await saveRecords(undo); notify("已撤销。"); } catch (error) { notify((error as Error).message); }
      }}>{t("撤销")}</button>}
      <IconButton label={t("关闭提示")} icon="close" onClick={() => setToast(null)}/>
    </div>}
  </div>;
}
