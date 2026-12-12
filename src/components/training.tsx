"use client";

import type { SuggestedPlan } from "../lib/training-plan";
import { RestTimer } from "./rest-timer";
import { useLanguage } from "./language";
import { useEffect, useMemo, useState } from "react";
import { calendarDays } from "../lib/calendar";
import { clearLocalDraft, readLocalDraft, writeLocalDraft } from "../lib/local-draft";
import { compactDay, dateRangeLabel, dateTitle, isDay, shiftDay, weekStart } from "../lib/dates";
import { MUSCLES, MUSCLE_LABELS, WORKOUT_KINDS, WORKOUT_LABELS, workoutMuscles, type Exercise, type LogRow,
  type Muscle, type StrengthFavorite, type StrengthHistoryLink, type StrengthMove, type StrengthRole, type Workout, type WorkoutKind, type WorkoutPreset } from "../lib/model";
import { dualWeight, strengthCatalog, type StrengthEntry } from "../lib/strength";
import { MuscleVolume } from "./muscle-volume";
import { WorkoutAnalytics } from "./workout-analytics";
import { calendarWorkoutSummary, TRAINING_TYPES, TRAINING_TYPE_LABELS } from "../lib/calendar-training";
import { classifiedWorkouts, type TrainingCycleSettings } from "../lib/training-cycle";
import { MAIN_STRENGTH_MINUTES } from "../lib/training-load";
import { weeklyWorkouts } from "../lib/trends";
import { WorkoutList } from "./dashboard";
import { checkStrengthCounts, draftStrengthMove, fitsStrengthRecord, legacyStrengthDraft, saveStrengthDraft,
  StrengthEditor, strengthLimitText, type StrengthMoveDraft } from "./strength-editor";
import { StrengthInsights } from "./strength-insights";
import { Button, CardHead, Empty, ErrorText, Field, Icon, IconButton, Modal } from "./ui";
import { saveWorkoutMeasurements, workoutMeasurementDraft, WorkoutMeasurementFields,
  type WorkoutMeasurementDraft } from "./workout-measurements";

// Keep source records intact until the user changes the exercise details.
type StrengthWorkoutDraft = {
  legacy: Exercise[];
  saved?: StrengthMove[];
  moves: StrengthMoveDraft[];
  edited: boolean;
};

function workoutDraft(source?: Pick<Workout, "exercises" | "strengthDetails">): StrengthWorkoutDraft {
  return {
    legacy: source?.exercises ?? [], saved: source?.strengthDetails, edited: false,
    moves: source?.strengthDetails?.map((move) => draftStrengthMove(move)) ?? [],
  };
}

type LocalWorkoutDraft = {
  kind: WorkoutKind; day: string; minute: string; note: string; strength: StrengthWorkoutDraft; muscles: Muscle[];
  strengthRole?: StrengthRole;
  measurements: WorkoutMeasurementDraft; template: boolean; templateName: string; presetApplied: boolean;
  copiedDay: string; detailed: boolean; revision: number | null;
};

export function WorkoutModal({ today, date, initial, plan, presets, draftKey, history, favorites, historyLinks, workouts, save, close, onViewHistory }: {
  today: string; date?: string; initial?: LogRow<"workout">; plan?: SuggestedPlan; presets: LogRow<"workout_preset">[];
  draftKey: string; history: StrengthEntry[]; favorites: LogRow<"strength_exercise">[]; historyLinks?: StrengthHistoryLink[]; workouts?: LogRow<"workout">[];
  save: (workout: Workout, preset?: WorkoutPreset, favorites?: StrengthFavorite[]) => Promise<void>;
  close: () => void; onViewHistory: (exerciseId: string) => void;
}) {
  const { language, t } = useLanguage();
  const copy = (zh: string, en: string) => language === "en" ? en : zh;
  const existing = initial?.payload;
  const [restored] = useState(() => readLocalDraft<LocalWorkoutDraft>(draftKey));
  const [kind, setKind] = useState<WorkoutKind>(restored?.kind ?? existing?.kind ?? "strength");
  const [strengthRole, setStrengthRole] = useState<StrengthRole>(restored?.strengthRole ?? existing?.strengthRole ?? "auto");
  const [day, setDay] = useState(restored?.day ?? existing?.day ?? date ?? today);
  const [minute, setMinute] = useState(restored?.minute ?? (existing?.minutes ? String(existing.minutes) : ""));
  const [note, setNote] = useState(restored?.note ?? existing?.note ?? "");
  const [strength, setStrength] = useState(() => restored?.strength ?? (plan ? { legacy: [], edited: plan.moves.length > 0,
    moves: plan.moves.map(({ move }) => draftStrengthMove({ ...move, sets: move.sets.length ? move.sets : undefined })) } : workoutDraft(existing)));
  const [muscles, setMuscles] = useState<Muscle[]>(restored?.muscles ?? existing?.muscles ?? plan?.muscles ?? []);
  const [detailed, setDetailed] = useState(restored?.detailed ?? Boolean(existing?.strengthDetails?.length || plan?.moves.length));
  const initialMeasurements = useMemo(() => workoutMeasurementDraft(existing), [existing]);
  const [measurements, setMeasurements] = useState(restored?.measurements ?? initialMeasurements);
  const [measurementError, setMeasurementError] = useState("");
  const [template, setTemplate] = useState(restored?.template ?? false);
  const [templateName, setTemplateName] = useState(restored?.templateName ?? "");
  const [presetApplied, setPresetApplied] = useState(restored?.presetApplied ?? false);
  const [copiedDay, setCopiedDay] = useState(restored?.copiedDay ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [closePrompt, setClosePrompt] = useState(false);
  const [durable, setDurable] = useState(true);
  const revision = restored ? restored.revision : initial?.revision ?? null;
  const conflicted = Boolean(initial && revision !== initial.revision);

  const catalog = useMemo(() => detailed ? strengthCatalog(history, favorites) : [], [detailed, history, favorites]);
  const favoriteIds = useMemo(() => new Set(favorites.map(({ payload }) => payload.exerciseId)), [favorites]);
  const past = useMemo(() => detailed ? history.filter((entry) => entry.workoutId !== initial?.id
    && (entry.day < day || (entry.day === day && (!existing || entry.time < existing.time)))) : [],
    [day, detailed, existing, history, initial?.id]);
  const priorWorkout = useMemo(() => {
    if (!detailed || initial || !isDay(day)) return undefined;
    const source = workouts?.filter(({ payload }) => payload.kind === "strength" && payload.day <= day)
      .sort((a, b) => b.payload.day.localeCompare(a.payload.day) || b.payload.time - a.payload.time)[0]?.payload;
    if (source) return { ...source, fromHistory: false };
    const prior = past[0];
    if (!prior) return undefined;
    return {
      day: prior.day, exercises: [], muscles: [], fromHistory: true,
      strengthDetails: past.filter(({ workoutId }) => workoutId === prior.workoutId).map(({ move }) => move),
    };
  }, [day, detailed, initial, past, workouts]);
  const activeMoves = strength.edited ? strength.moves : strength.saved ?? [];
  const showLegacy = !strength.saved && !strength.edited && strength.legacy.length > 0;
  const draftChanged = Boolean(restored || plan) || strength.edited || template || presetApplied || copiedDay !== ""
    || kind !== (existing?.kind ?? "strength") || strengthRole !== (existing?.strengthRole ?? "auto")
    || day !== (existing?.day ?? date ?? today)
    || minute !== (existing?.minutes ? String(existing.minutes) : "") || note !== (existing?.note ?? "")
    || muscles.join(",") !== (existing?.muscles ?? []).join(",") || measurements !== initialMeasurements;

  const draft = useMemo<LocalWorkoutDraft>(() => ({
    kind, day, minute, note, strength, muscles, strengthRole, measurements, template, templateName, presetApplied, copiedDay, detailed, revision,
  }), [kind, day, minute, note, strength, muscles, strengthRole, measurements, template, templateName, presetApplied, copiedDay, detailed, revision]);

  // Save raw input strings and set edits before a reload or an accidental close.
  useEffect(() => {
    if (!draftChanged) return;
    const persist = () => writeLocalDraft(draftKey, draft);
    setDurable(persist());
    window.addEventListener("pagehide", persist);
    return () => window.removeEventListener("pagehide", persist);
  }, [draft, draftChanged, draftKey]);

  function requestClose() {
    if (busy) return;
    if (draftChanged) setClosePrompt(true);
    else close();
  }

  function keepDraft() {
    writeLocalDraft(draftKey, draft);
    close();
  }

  function usePreset(preset: WorkoutPreset) {
    setKind(preset.kind);
    setMinute(preset.minutes ? String(preset.minutes) : "");
    setNote(preset.note);
    setStrength(workoutDraft(preset));
    setMuscles(preset.muscles ?? []);
    setMeasurements((before) => ({
      ...workoutMeasurementDraft(preset), device: before.device, correction: before.correction,
    }));
    setMeasurementError("");
    setPresetApplied(true);
    setCopiedDay("");
    setError("");
  }

  function copyPreviousSession() {
    if (!priorWorkout) return;
    if (priorWorkout.strengthDetails && !checkStrengthCounts(priorWorkout.strengthDetails)) {
      setError(strengthLimitText(copy));
      return;
    }
    const copied = workoutDraft({ ...priorWorkout, strengthDetails: priorWorkout.strengthDetails?.map((move) =>
      ({ ...move, sets: move.sets.map(({ rir, ...set }) => set) })) });
    setStrength({ ...copied, edited: priorWorkout.fromHistory });
    setMuscles((before) => [...new Set([...before, ...(priorWorkout.muscles ?? [])])]);
    setCopiedDay(priorWorkout.day);
    setError("");
  }

  function detailLegacy() {
    const moves = legacyStrengthDraft(strength.legacy);
    if (!moves) {
      setError(copy("无法按组展开这条旧记录。请检查动作数量和旧组数。", "This older summary could not be opened as sets. Check the exercise and set counts."));
      return;
    }
    setStrength({ legacy: [], moves, edited: true });
    setError("");
  }

  function changeMoves(moves: StrengthMoveDraft[]) {
    if (!moves.length && strength.moves.length > 0 && !muscles.length) {
      const related = [...(strength.saved ?? []), ...strength.moves].map(({ muscle }) => muscle);
      setMuscles([...new Set(related)]);
    }
    setStrength({ ...strength, moves, edited: true });
    setError("");
  }

  // Keep validation feedback current as the workout fields change.
  function changeMeasurements(patch: Partial<WorkoutMeasurementDraft>) {
    setMeasurements((before) => ({ ...before, ...patch }));
    setMeasurementError("");
    setError("");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || conflicted || closePrompt) return;
    setError("");
    setMeasurementError("");
    if (!isDay(day) || day > today) { setError("请选择今天或过去的日期。"); return; }
    if (kind === "strength" && !activeMoves.length && !strength.legacy.length && !muscles.length) {
      setError("请选择肌群或添加一个动作。");
      return;
    }
    if (template && !templateName.trim()) { setError("给模板填一个名称。"); return; }
    const measurementResult = saveWorkoutMeasurements(measurements, t);
    if ("error" in measurementResult) { setMeasurementError(measurementResult.error); return; }
    let strengthDetails = strength.saved;
    if (kind !== "strength" && (strength.saved || strength.edited)) strengthDetails = [];
    let savedFavorites: StrengthFavorite[] = [];
    if (kind === "strength" && strength.edited) {
      const result = saveStrengthDraft(strength.moves, catalog, t, copy);
      if ("error" in result) { setError(result.error); return; }
      strengthDetails = result.moves;
      savedFavorites = result.favorites;
    }
    const details = {
      kind, exercises: kind === "strength" ? strength.legacy : [],
      minutes: minute ? Number(minute) : null, note: note.trim(),
      ...(kind === "strength" && muscles.length ? { muscles } : {}),
      ...(strengthDetails !== undefined ? { strengthDetails } : {}),
      ...measurementResult.measurements,
    };
    const workout = { ...details, ...measurementResult.session, ...(kind === "strength" ? { strengthRole } : {}),
      day, time: existing?.time ?? Date.now() };
    const preset = template ? { ...details, strengthDetails: strengthDetails?.map((move) =>
      ({ ...move, sets: move.sets.map(({ rir, ...set }) => set) })), name: templateName.trim() } : undefined;
    if (strengthDetails?.length && ((strength.edited || !initial) && !fitsStrengthRecord(workout)
      || (preset && !fitsStrengthRecord(preset)))) {
      setError(copy("逐组记录超过了单次容量。请缩短组备注或减少组数。", "This workout is too large. Shorten the set notes or remove some sets."));
      return;
    }
    setBusy(true);
    try {
      await save(workout, preset, savedFavorites.length ? savedFavorites : undefined);
      clearLocalDraft(draftKey);
      close();
    }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <Modal title={initial ? t("编辑训练") : t("记录训练")} close={requestClose} wide={detailed} footer={
    closePrompt ? <div className="workout-draft-close">
      <p role="status">{durable ? copy("训练草稿已保存在此设备。", "Your workout draft is saved on this device.") :
        copy("草稿暂存在此标签页，刷新后可能丢失。", "This draft is only kept in this tab and may be lost on reload.")}</p>
      <div className="inline-actions wrap">
        <Button variant="primary" onClick={() => setClosePrompt(false)}>{copy("继续编辑", "Keep editing")}</Button>
        <Button onClick={keepDraft}>{copy("保留草稿并关闭", "Keep draft and close")}</Button>
        <Button variant="quiet" onClick={() => { clearLocalDraft(draftKey); close(); }}>{copy("丢弃草稿", "Discard draft")}</Button>
      </div>
    </div> : <Button type="submit" form="workout-form" variant="primary" icon="check" disabled={busy || conflicted}>
      {busy ? t("正在保存…") : t("保存训练")}
    </Button>
  }>
    <form id="workout-form" className="form-stack" onSubmit={submit}>
      {restored && <p className="fine" role="status">{copy("已恢复训练草稿。", "Workout draft restored.")}</p>}
      {conflicted && <ErrorText>{copy("已保存的训练有更新。请核对后关闭并丢弃旧草稿，再重新编辑。", "The saved workout has changed. Review this draft, discard it, then reopen the latest record to edit.")}</ErrorText>}
      {detailed && presets.length > 0 && !initial && <Field label={t("套用训练模板")}><select value="" onChange={(event) => {
        const preset = presets.find(({ id }) => id === event.target.value);
        if (preset) usePreset(preset.payload);
      }}><option value="">{t("选择模板…")}</option>{presets.map(({ id, payload }) => <option key={id} value={id}>{t(payload.name)}</option>)}</select></Field>}
      <div className="form-grid workout-date-fields">
        <Field label={t("日期")}><input type="date" required max={today} value={day} onChange={(event) => setDay(event.target.value)}/></Field>
        <Field label={t("时长（分钟，选填）")}><input type="number" inputMode="numeric" min="1" max="600" value={minute}
          onChange={(event) => setMinute(event.target.value)} placeholder="45" aria-describedby="workout-duration-help"/></Field>
      </div>
      <p className="fine" id="workout-duration-help">{t("时长请扣除长时间等场或休息。")}</p>
      <div className="segments workout-kind-choices" role="group" aria-label={t("训练类型")}>{WORKOUT_KINDS.map((value) =>
        <button key={value} type="button" aria-pressed={kind === value}
          onClick={() => { setKind(value); setError(""); setMeasurementError(""); }}>{t(WORKOUT_LABELS[value])}</button>)}</div>
      {kind === "strength" && <>
        <div className="field">
          <span>{t("训练肌群")}</span>
          <div className="segments wrap" role="group" aria-label={t("训练肌群")}>
            {MUSCLES.map((muscle) => <button key={muscle} type="button" aria-pressed={muscles.includes(muscle)}
              onClick={() => setMuscles((before) => before.includes(muscle) ? before.filter((value) => value !== muscle) : [...before, muscle])}>
              {t(MUSCLE_LABELS[muscle])}
            </button>)}
          </div>
        </div>
        <Button icon={detailed ? "down" : "plus"} aria-expanded={detailed} onClick={() => setDetailed((value) => !value)}>
          {detailed ? copy("收起逐组记录", "Hide sets and reps") : copy("详细逐组记录", "Log sets and reps")}
        </Button>
        {detailed && priorWorkout && !copiedDay && !activeMoves.length && !strength.legacy.length &&
          <div className="strength-copy-session">
            <Button icon="copy" onClick={copyPreviousSession}>{copy("复制上次力量训练", "Copy last strength session")}</Button>
            <time className="fine" dateTime={priorWorkout.day}>{compactDay(priorWorkout.day, language, true)}</time>
          </div>}
        {copiedDay && <p className="fine" role="status">{copy(`已将 ${copiedDay} 的力量训练复制到草稿。`, `Copied the ${copiedDay} strength session into this draft.`)}</p>}
        {showLegacy && <div className="strength-legacy">
          <h3 className="minor-heading">{copy("旧版动作汇总", "Legacy exercise summary")}</h3>
          <p className="fine">{copy("旧记录的器械或重量口径未知。", "The equipment or load convention for these older entries is unknown.")}</p>
          <ul className="strength-last-sets">{strength.legacy.map((move, index) => <li key={index}>
            <strong>{t(move.name)}</strong><span>{move.weight > 0 ? dualWeight(move.weight, move.unit) : copy("重量未记录", "Weight unrecorded")}</span>
            <span>{t`${move.sets} 组 × ${move.reps} 次`}</span>
          </li>)}</ul>
          {detailed && <div className="strength-editor-actions">
            <Button icon="edit" onClick={detailLegacy}>{copy("按组编辑", "Edit individual sets")}</Button>
          </div>}
        </div>}
        {!detailed && activeMoves.length > 0 && <p className="fine">
          {copy(`当前有 ${activeMoves.length} 个动作。`, `${activeMoves.length} exercises in this workout.`)}
        </p>}
        {detailed && !showLegacy && <><RestTimer/><StrengthEditor moves={strength.moves} change={changeMoves} history={past} catalog={catalog}
          favoriteIds={favoriteIds} historyLinks={historyLinks} defaultMuscle={muscles[0]} draftChanged={draftChanged} onViewHistory={(id) => {
            if (draftChanged) writeLocalDraft(draftKey, draft);
            onViewHistory(id);
          }}/></>}
      </>}
      {kind === "strength" && <Field label={copy("训练用途", "Session role")}>
        <select value={strengthRole} onChange={(event) => setStrengthRole(event.target.value as StrengthRole)}
          aria-describedby="strength-role-help">
          <option value="auto">{MAIN_STRENGTH_MINUTES === null ? copy("自动（单练核心视为辅助）", "Automatic (core-only is accessory)")
            : copy(`自动（${MAIN_STRENGTH_MINUTES} 分钟起为主要训练）`, `Automatic (main strength from ${MAIN_STRENGTH_MINUTES} min)`)}</option>
          <option value="accessory">{copy("辅助训练（不推进轮转）", "Accessory training (does not advance rotation)")}</option>
          <option value="main">{copy("主要力量训练", "Main strength session")}</option>
        </select>
        <small className="fine" id="strength-role-help">{copy(MAIN_STRENGTH_MINUTES === null ? "仅影响轮转与连续天数，高负荷辅助训练仍计入恢复判断。"
            : `${MAIN_STRENGTH_MINUTES} 分钟是个人分类偏好。完成轮转加项时，可在备注开头写「轮转加项」。`,
          MAIN_STRENGTH_MINUTES === null ? "This controls rotation and the strength streak. Demanding accessory work still informs recovery."
            : "The duration is your personal preference. Start the notes with Rotation extra to identify a dedicated extra.")}</small>
      </Field>}
      <WorkoutMeasurementFields kind={kind} draft={measurements} change={changeMeasurements} error={measurementError}/>
      <Field label={t("训练备注（选填）")}><textarea rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)}
        placeholder={t("例如今天最后一组的感觉")}/></Field>
      {(detailed || template) && <label className="checkbox"><input type="checkbox" checked={template} onChange={(event) => setTemplate(event.target.checked)}/> {t("保存为训练模板")}</label>}
      {template && <Field label={t("模板名称")}><input value={templateName} required maxLength={65} placeholder={t("背部训练")}
        onChange={(event) => setTemplateName(event.target.value)}/></Field>}
      <ErrorText>{error}</ErrorText>
    </form>
  </Modal>;
}

const trainingWeekdays = { zh: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] };

// Use the most prominent session to color the day, while each tag keeps its own color.
const trainingCardOrder = ["main", "extra", "basketball", "cardio", "small"] as const;

export function TrainingPage({ today, day, selectDay, rows, presets, edit, remove, deletePreset, add, favorites, removeFavorite, focus, historyLinks, saveHistoryLink, draftBadge, trainingCycleSettings }: {
  today: string; day: string; selectDay: (day: string) => void; rows: LogRow<"workout">[]; presets: LogRow<"workout_preset">[];
  edit: (row: LogRow<"workout">) => void; remove: (row: LogRow<"workout">) => void;
  deletePreset: (row: LogRow<"workout_preset">) => void; add: (day: string) => void;
  favorites: LogRow<"strength_exercise">[]; removeFavorite: (row: LogRow<"strength_exercise">) => void; focus?: string;
  historyLinks?: StrengthHistoryLink[]; saveHistoryLink: (setup: string, ids: string[], unlink?: boolean) => Promise<void>;
  draftBadge?: React.ReactNode; trainingCycleSettings?: TrainingCycleSettings;
}) {
  const { language, t } = useLanguage();
  const ordered = useMemo(() => [...rows].sort((a, b) => b.payload.day.localeCompare(a.payload.day) || b.payload.time - a.payload.time), [rows]);
  const currentWeek = weekStart(today);
  const start = weekStart(day);
  const end = shiftDay(start, 6);
  const en = language === "en";
  const yesterday = shiftDay(today, -1);
  const dailyRows = ordered.filter(({ payload }) => payload.day === day);
  const classified = useMemo(() => classifiedWorkouts(rows, today, trainingCycleSettings), [rows, today, trainingCycleSettings]);
  const dateLabel = (date: string) => date === today ? t("今天") : date === yesterday ? t("昨天") : compactDay(date, language);
  const stats = weeklyWorkouts(classified.map(({ row }) => row.payload), today);
  const moveWeek = (direction: number) => {
    const next = shiftDay(day, direction * 7);
    selectDay(next > today ? today : next);
  };
  const returnToCurrentWeek = () => selectDay(today);

  return <div className="subpage-grid">
    <div className="dashboard-column">
      <section className="card padded">
        <CardHead title={en ? "Training calendar" : "训练周历"} icon="calendar">
          <input className="sleep-date" type="date" max={today} value={day} aria-label={en ? "Training date" : "训练日期"}
            onChange={(event) => { if (isDay(event.target.value) && event.target.value <= today) selectDay(event.target.value); }}/>
        </CardHead>
        <div className="workout-period training-week-toolbar">
          <div className="workout-week-navigation" role="group" aria-label={en ? "Select training week" : "切换训练周"}>
            <IconButton icon="arrow" label={en ? "Previous week" : "上一周"} className="workout-week-back"
              onClick={() => moveWeek(-1)}/>
            <strong aria-live="polite">{dateRangeLabel(start, end, language)}</strong>
            <IconButton icon="arrow" label={en ? "Next week" : "下一周"} disabled={start >= currentWeek}
              onClick={() => moveWeek(1)}/>
          </div>
          {start === currentWeek ? <span>{en ? "This week" : "本周"}</span> :
            <button type="button" className="text-link" onClick={returnToCurrentWeek}>{en ? "Back to this week" : "回到本周"}</button>}
        </div>
        <div className="calendar-grid training-dates" role="group" aria-label={en ? "Monday to Sunday training" : "周一至周日训练"}>
          {calendarDays(start, end).map((date, index) => {
            const future = date > today;
            const { tags } = calendarWorkoutSummary(classified.filter(({ row }) => row.payload.day === date), language);
            const cardType = trainingCardOrder.find((type) => tags.some((tag) => tag.type === type));
            const description = future ? (en ? "Future date" : "未来日期")
              : tags.map(({ label }) => label).join(en ? ", " : "、") || (en ? "No workout logged" : "未记训练");
            return <button key={date} type="button" className="calendar-day training-week-day" data-training-type={cardType} disabled={future}
              aria-pressed={date === day} aria-current={date === today ? "date" : undefined}
              aria-label={`${dateTitle(date, language)} · ${description}`} onClick={() => selectDay(date)}>
              <small>{trainingWeekdays[language][index]}</small>
              <strong>{en ? compactDay(date, language) : `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`}</strong>
              {tags.map(({ type, label }) => <span key={`${type}:${label}`} className="training-tag" data-training-type={type}>
                {(type === "basketball" || type === "cardio") && <Icon name={type === "basketball" ? "ball" : "bolt"} size={13}/>}
                {en && type === "basketball" ? <><span className="training-basketball-full">{label}</span>
                  <span className="training-basketball-short" aria-hidden="true">B-ball</span></> : <span>{label}</span>}
              </span>)}
            </button>;
          })}
        </div>
        <ul className="training-week-legend" aria-label={en ? "Training types" : "训练类型"}>
          {TRAINING_TYPES.filter((type) => type !== "extra").map((type) => <li key={type} className="training-tag" data-training-type={type}>
            {type === "main" ? (en ? "Main strength / extra" : "主要训练／加练") : TRAINING_TYPE_LABELS[language][type]}
          </li>)}
        </ul>
        <section className="training-day-records" aria-labelledby="training-day-heading">
          <h3 id="training-day-heading">{t`${dateLabel(day)}的训练`}</h3>
          {dailyRows.length ? <WorkoutList rows={dailyRows} onEdit={edit} onDelete={remove} showDetails showStrengthDetails/> :
            <Empty icon="lift" title={t("当天没有训练记录。")} action={<Button icon="plus" onClick={() => add(day)}>{t("添加当天训练")}{draftBadge}</Button>}/>}
        </section>
      </section>
      <section className="card padded">
        <CardHead title={t("本周训练")} icon="lift"><span className="fine">{dateRangeLabel(stats.start, stats.end, language)}</span></CardHead>
        <div className="training-stats">
          <div><span>{language === "en" ? "Main strength" : "主要力量训练"}</span><strong>{stats.strength} <small>{t("/ 4–5 天")}</small></strong><progress aria-label={language === "en" ? "Main strength days this week" : "本周主要力量训练天数"} max={5} value={Math.min(5, stats.strength)}/></div>
          <div><span>{t("篮球")}</span><strong>{stats.basketball} <small>{t("/ 2 天")}</small></strong><progress aria-label={t("本周篮球天数")} max={2} value={Math.min(2, stats.basketball)}/></div>
          <div><span>{t("腿部")}</span><strong className="leg-status">{stats.muscles.legs.size ? t("已训练") : t("待训练")}</strong><small>{t("每周至少 1 天")}</small></div>
        </div>
        <WorkoutAnalytics rows={rows} today={today} classified={classified} dailyStart={start}
          moveWeek={moveWeek} resetWeek={returnToCurrentWeek}/>
        <MuscleVolume rows={rows} today={today} links={historyLinks}/>
      </section>
    </div>
    <div className="dashboard-column">
      <StrengthInsights rows={rows} today={today} focus={focus} favorites={favorites} historyLinks={historyLinks} saveHistoryLink={saveHistoryLink}/>
      <section className="card padded">
        <CardHead title={t("训练模板")} icon="star"/>
        {presets.length ? presets.map((preset) => <div className="history-row" key={preset.id}>
          <span>{t(preset.payload.name)}</span><IconButton icon="trash" label={t`删除模板 ${t(preset.payload.name)}`} onClick={() => deletePreset(preset)}/>
        </div>) : <p className="muted">{t("记录训练时可保存常做动作，之后一键套用。")}</p>}
      </section>
      {favorites.length > 0 && <section className="card padded">
        <CardHead title={language === "en" ? "Favorite exercises" : "常用动作"} icon="star"/>
        {favorites.map((favorite) => <div className="history-row" key={favorite.id}>
          <span>{[t(favorite.payload.name), t(favorite.payload.variant)].filter(Boolean).join(" · ")}</span>
          <IconButton icon="trash" label={language === "en" ? `Remove ${t(favorite.payload.name)} from favorites` : `移除常用动作 ${favorite.payload.name}`}
            onClick={() => removeFavorite(favorite)}/>
        </div>)}
      </section>}
    </div>
  </div>;
}
