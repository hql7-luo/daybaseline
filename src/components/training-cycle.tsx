"use client";

import type { StepIndex } from "../lib/steps";
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { MUSCLES, MUSCLE_LABELS, type Profile, type Row } from "../lib/model";
import { DEMO_EDITION } from "../lib/public-config";
import { sleepDuration, type Night } from "../lib/sleep";
import { MAX_CHECK_IN_MINUTES, normalizeTrainingCycleSettings, recommendTraining, trainingCycle,
  type SaveTrainingCycle, type TrainingAdvice, type TrainingCheckIn, type TrainingCycle, type TrainingCycleAction,
  type TrainingCycleSettings, type TrainingCycleSlot } from "../lib/training-cycle";
import { compactDay } from "../lib/dates";
import { useLanguage } from "./language";
import { Button, CardHead, ErrorText, Field, Icon, Modal } from "./ui";

export type { SaveTrainingCycle } from "../lib/training-cycle";

// Use the same muscle labels as the training log and keep a custom extra label intact.
function useCycleLabels() {
  const { language, t } = useLanguage();
  const en = language === "en";
  const copy = (zh: string, english: string) => en ? english : zh;
  const label = (slot: TrainingCycleSlot, custom?: string) => slot === "extra" ? custom || copy("加项", "Extra") : t(MUSCLE_LABELS[slot]);
  const muscles = (values: TrainingCycle["extraMuscles"], separator = en ? ", " : "、") =>
    values.map((muscle) => t(MUSCLE_LABELS[muscle])).join(separator);
  return { en, copy, label, muscles };
}

// Edit the order in a draft so a partial reorder never changes the live rotation.
function CycleOrderDialog({ cycle, onSave, close }: { cycle: TrainingCycle; onSave: SaveTrainingCycle; close: () => void }) {
  const { copy, label, muscles } = useCycleLabels();
  const formId = useId();
  const [order, setOrder] = useState(cycle.order);
  const [extraLabel, setExtraLabel] = useState(cycle.extraLabel ?? "");
  const [extraMuscles, setExtraMuscles] = useState(cycle.extraMuscles);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function move(index: number, offset: number) {
    setOrder((before) => {
      const next = [...before];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !extraMuscles.length) return;
    setBusy(true);
    setError("");
    try {
      await onSave((current) => ({ ...current, order, extraMuscles, extraLabel: extraLabel.trim() || undefined }));
      close();
    } catch { setError(copy("顺序保存失败，请重试。", "The order could not be saved. Try again.")); }
    finally { setBusy(false); }
  }

  return <Modal title={copy("编辑轮转", "Edit rotation")} close={close} footer={
    <Button type="submit" form={formId} variant="primary" icon="check" disabled={busy || !extraMuscles.length}>
      {busy ? copy("正在保存…", "Saving…") : copy("保存顺序", "Save order")}
    </Button>
  }>
    <form id={formId} className="form-stack" onSubmit={submit}>
      <ol className="cycle-editor-order" role="list">
        {order.map((slot, index) => <li key={slot}>
          <strong>{label(slot, extraLabel.trim())}</strong>
          <div className="inline-actions">
            <Button aria-label={copy(`上移${label(slot, extraLabel)}`, `Move ${label(slot, extraLabel)} up`)}
              disabled={busy || index === 0} onClick={() => move(index, -1)}>{copy("上移", "Up")}</Button>
            <Button aria-label={copy(`下移${label(slot, extraLabel)}`, `Move ${label(slot, extraLabel)} down`)}
              disabled={busy || index === order.length - 1} onClick={() => move(index, 1)}>{copy("下移", "Down")}</Button>
          </div>
        </li>)}
      </ol>
      <Field label={copy("加项名称（选填）", "Extra name (optional)")}>
        <input value={extraLabel} maxLength={48} onChange={(event) => setExtraLabel(event.target.value)}
          placeholder={copy("例如手臂与核心", "For example, arms and core")}/>
      </Field>
      <fieldset className="cycle-editor-muscles">
        <legend className="field">{copy("算作加项的肌群", "Muscles that count as extra work")}</legend>
        <div className="cycle-muscle-options">
          {MUSCLES.map((muscle) => <label className="checkbox" key={muscle}>
            <input type="checkbox" checked={extraMuscles.includes(muscle)} onChange={(event) => {
              const checked = event.target.checked;
              setExtraMuscles((before) => checked ? [...before, muscle] : before.filter((value) => value !== muscle));
            }}/>{muscles([muscle])}
          </label>)}
        </div>
        {!extraMuscles.length && <p className="fine">{copy("请选择至少一个肌群。", "Choose at least one muscle group.")}</p>}
        {extraMuscles.some((muscle) => muscle !== "arms" && muscle !== "core") && <p className="fine">
          {copy("与主项重叠的肌群会先计入主项。轮到加项时可单独练这组肌群。",
            "A muscle shared with a main slot counts toward that slot first. Train it on its own when the extra is due.")}
        </p>}
      </fieldset>
      <ErrorText>{error}</ErrorText>
    </form>
  </Modal>;
}

// The Training page exposes the live rotation and private controls.
export function TrainingCyclePanel({ rows, today, settings, onSave }: {
  rows: Row[]; today: string; settings?: TrainingCycleSettings; onSave?: SaveTrainingCycle;
}) {
  const { copy, label, muscles } = useCycleLabels();
  const { language } = useLanguage();
  const save = DEMO_EDITION ? undefined : onSave;
  const cycle = useMemo(() => trainingCycle(rows, today, DEMO_EDITION ? undefined : settings), [rows, settings, today]);
  const [dialog, setDialog] = useState<"edit" | "reset" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const next = label(cycle.next, cycle.extraLabel);

  async function act(kind: "skip" | "reset") {
    if (!save || busy) return;
    const base = { day: today, time: Date.now() };
    const action: TrainingCycleAction = kind === "skip" ? { ...base, kind, slot: cycle.next } : { ...base, kind };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await save((current) => normalizeTrainingCycleSettings({ ...current, actions: [...(current?.actions ?? []), action] }) ?? {});
      setDialog(null);
      setNotice(kind === "skip" ? copy(`已跳过${next}。`, `Skipped ${next}.`) : copy("新一轮已开始。", "Started a new round."));
    } catch { setError(copy("轮转保存失败，请重试。", "The rotation could not be saved. Try again.")); }
    finally { setBusy(false); }
  }

  return <section className="card padded cycle-panel">
    <CardHead title={copy("力量训练轮转", "Strength rotation")} icon="lift"/>
    <div className="cycle-next" aria-live="polite">
      <div><p className="fine">{cycle.roundComplete ? copy("本轮结束 · 下轮第一项", "Round finished · next up") : copy("下一项", "Next up")}</p>
        <strong>{next}</strong>{cycle.next === "extra" && <small>{copy("可选", "Optional")}</small>}</div>
      {cycle.example && <span className="fine">{copy("根据示例训练", "Based on sample workouts")}</span>}
    </div>
    <ol className="cycle-slots" role="list" aria-label={copy("轮转进度", "Rotation progress")}>
      {cycle.slots.map(({ slot, progress }) => {
        const current = cycle.next === slot;
        const status = progress?.status === "done" ? copy("已练", "Done") : progress?.status === "skipped" ? copy("已跳过", "Skipped")
          : current ? copy("下一项", "Next") : copy("待练", "Pending");
        return <li key={slot} aria-current={current && !cycle.roundComplete ? "step" : undefined}>
          <strong>{label(slot, cycle.extraLabel)}</strong>
          <small>{status}{progress && <> · <time dateTime={progress.day}>{compactDay(progress.day, language)}</time></>}</small>
        </li>;
      })}
    </ol>
    <p className="fine cycle-help">{copy(`按力量记录推进。休息、篮球和有氧可穿插安排。加项为 ${muscles(cycle.extraMuscles)}。`,
      `Strength logs move the rotation forward. Fit rest, basketball and cardio between sessions. Extra work covers ${muscles(cycle.extraMuscles)}.`)}</p>
    {save && <div className="inline-actions wrap cycle-actions">
      <Button icon="edit" onClick={() => setDialog("edit")} disabled={busy}>{copy("编辑轮转", "Edit rotation")}</Button>
      <Button onClick={() => void act("skip")} disabled={busy}>{copy("跳过本项", "Skip next")}</Button>
      <Button variant="quiet" onClick={() => { setError(""); setDialog("reset"); }} disabled={busy}>{copy("重开一轮", "Start a new round")}</Button>
    </div>}
    {notice && <p className="fine" role="status">{notice}</p>}
    {dialog !== "reset" && <ErrorText>{error}</ErrorText>}
    {dialog === "edit" && save && <CycleOrderDialog cycle={cycle} onSave={save} close={() => setDialog(null)}/>}
    {dialog === "reset" && <Modal title={copy("重开一轮", "Start a new round")} close={() => setDialog(null)} footer={
      <Button variant="primary" disabled={busy} onClick={() => void act("reset")}>
        {busy ? copy("正在保存…", "Saving…") : copy("确认重开", "Start round")}
      </Button>
    }>
      <p>{copy(`从${label(cycle.order[0], cycle.extraLabel)}重新开始轮转。`, `The rotation restarts with ${label(cycle.order[0], cycle.extraLabel)}.`)}</p>
      <ErrorText>{error}</ErrorText>
    </Modal>}
  </section>;
}

// Store each optional check-in on its selected date alongside the private profile.
function CheckInForm({ day, before, onSave, close }: { day: string; before: TrainingCheckIn; onSave: SaveTrainingCycle; close: () => void }) {
  const { copy } = useCycleLabels();
  const [fatigue, setFatigue] = useState<NonNullable<TrainingCheckIn["fatigue"]> | "">(before.fatigue ?? "");
  const [condition, setCondition] = useState<NonNullable<TrainingCheckIn["condition"]> | "">(before.condition ?? "");
  const [minutes, setMinutes] = useState(before.minutes?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const checkIn: TrainingCheckIn = { fatigue: fatigue || undefined, condition: condition || undefined,
      minutes: minutes === "" ? undefined : Number(minutes) };
    setBusy(true);
    setError("");
    try {
      await onSave((current) => {
        const checkIns = { ...current?.checkIns };
        if (checkIn.fatigue || checkIn.condition || checkIn.minutes !== undefined) checkIns[day] = checkIn;
        else delete checkIns[day];
        return normalizeTrainingCycleSettings({ ...current, checkIns }) ?? {};
      });
      close();
    } catch { setError(copy("状态保存失败，请重试。", "Your check-in could not be saved. Try again.")); }
    finally { setBusy(false); }
  }

  return <form className="cycle-check-in" onSubmit={submit}>
    <div className="form-grid">
      <Field label={copy("疲劳程度（选填）", "Fatigue (optional)")}>
        <select value={fatigue} onChange={(event) => setFatigue(event.target.value as typeof fatigue)}>
          <option value="">{copy("未填写", "Unspecified")}</option>
          <option value="low">{copy("低", "Low")}</option>
          <option value="moderate">{copy("中", "Moderate")}</option>
          <option value="high">{copy("高", "High")}</option>
        </select>
      </Field>
      <Field label={copy("身体状态（选填）", "How you feel (optional)")}>
        <select value={condition} onChange={(event) => setCondition(event.target.value as typeof condition)}>
          <option value="">{copy("未填写", "Unspecified")}</option>
          <option value="normal">{copy("状态正常", "Feeling normal")}</option>
          <option value="sore">{copy("有些酸痛", "Some soreness")}</option>
          <option value="unwell">{copy("身体不适", "Feeling unwell")}</option>
        </select>
      </Field>
      <Field label={copy("可用时间（分钟，选填）", "Time available (minutes, optional)")}>
        <input type="number" min={0} max={MAX_CHECK_IN_MINUTES} step={1} inputMode="numeric" value={minutes}
          placeholder={copy("例如 40", "For example, 40")} onChange={(event) => setMinutes(event.target.value)}/>
      </Field>
    </div>
    <div className="inline-actions wrap">
      <Button type="submit" variant="primary" disabled={busy}>{busy ? copy("正在保存…", "Saving…") : copy("保存状态", "Save check-in")}</Button>
      <Button variant="quiet" disabled={busy} onClick={close}>{copy("取消", "Cancel")}</Button>
      <span className="fine">{copy("0 分钟表示当天没时间。", "Use 0 for a day with no time to train.")}</span>
    </div>
    <ErrorText>{error}</ErrorText>
  </form>;
}

// Show dates and sample coverage behind the short recommendation.
function RecommendationEvidence({ result }: { result: TrainingAdvice }) {
  const { en, copy, muscles } = useCycleLabels();
  const { t } = useLanguage();
  const { week, month, consecutive, muscleDates, basketball, cardio, workload, sleep, nutrition } = result.evidence;
  const fmt = new Intl.NumberFormat(en ? "en-US" : "zh-CN", { maximumFractionDigits: 1 });
  const strengthDays = copy(`近 7 天 ${week} 天 · 近 30 天 ${month} 天`, `${week} days in the last 7 · ${month} in the last 30`);
  const metric = (name: string, value: ReactNode) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>;
  const date = (value: string | null) => value ? <time dateTime={value}>{value}</time> : copy("暂无记录", "No log");
  const vital = (entry: TrainingAdvice["evidence"]["sleep"]["heartRate"], unit: string) => entry
    ? copy(`${fmt.format(entry.value)} ${unit} · 个人基线 ${fmt.format(entry.baseline)}（${entry.nights} 晚）`,
      `${fmt.format(entry.value)} ${unit} · baseline ${fmt.format(entry.baseline)} (${entry.nights} nights)`)
    : copy("对比数据不足", "Too few readings to compare");
  const food = nutrition.selected;
  const amount = (intake: number, target?: number) => `${intake.toFixed(0)}${target === undefined ? "" : ` / ${target.toFixed(0)}`}`;

  return <details className="health-disclosure cycle-evidence">
    <summary><Icon name="down" size={14}/>{copy("训练建议依据", "Training evidence")}</summary>
    <dl className="cycle-evidence-grid">
      {metric(copy("主要力量训练日", "Main strength days"), strengthDays)}
      {metric(copy("此前连续主要力量训练", "Consecutive main strength days before today"), consecutive)}
      {[...new Set([...result.target, ...(result.alternate ? [result.alternate] : [])])].map((muscle) => {
        const recorded = muscleDates[muscle];
        return metric(copy(`${muscles([muscle])}上次训练`, `Last ${muscles([muscle]).toLowerCase()} session`),
          <>{date(recorded.last)}<small>{copy(`近 7 天 ${recorded.week} 天 · 近 30 天 ${recorded.month} 天`,
            `${recorded.week} days in the last 7 · ${recorded.month} in the last 30`)}</small></>);
      })}
      {metric(copy("近 7 天计入恢复判断的工作组", "Working sets used for recovery in the last 7 days"), workload.recent.sets === null
        ? copy("暂无记录", "No log") : <>{workload.recent.sets}{workload.recent.volume !== null &&
          <small>{copy("已记录负重训练量", "Logged load volume")} {fmt.format(workload.recent.volume)} kg × {copy("次数", "reps")}</small>}</>)}
      {workload.weaker && metric(copy("近期同动作表现下降", "Recent dip on the same exercise"), t(workload.weaker))}
      {metric(copy("当天睡眠", "Sleep that day"), <>{sleep.minutes === null ? copy("暂无记录", "No log") : sleepDuration(Math.round(sleep.minutes), en)}
        <small>{copy(`近 7 天记录 ${sleep.recorded} 晚`, `${sleep.recorded} nights logged in the last 7`)}</small></>)}
      {metric(copy("静息心率", "Resting heart rate"), vital(sleep.heartRate, "bpm"))}
      {metric("HRV", vital(sleep.hrv, "ms"))}
      {metric(copy("最近篮球", "Last basketball"), date(basketball))}
      {metric(copy("最近有氧", "Last cardio"), date(cardio))}
      {metric(copy("可对照的饮食", "Food logged against a saved target"), <>{copy(`近 7 天 ${nutrition.count} 天`, `${nutrition.count} days in the last 7`)}
        {food && <small>{food.complete ? copy("当日已确认", "Confirmed that day") : copy("当天已记录", "Logged that day")} ·
          {` ${amount(food.intake.kcal, food.target?.kcal)} kcal · ${copy("蛋白质", "protein")} ${amount(food.intake.protein, food.target?.protein)} g`}</small>}</>)}
    </dl>
  </details>;
}

// Keep the recommendation inside the existing Health advice card.
export function TrainingRecommendation({ steps, rows, profile, nights, day, today, demoSleep, sleepCurrent, onSave }: { steps: StepIndex;
  rows: Row[]; profile: Profile; nights: Night[]; day: string; today: string; demoSleep?: boolean; sleepCurrent?: boolean; onSave?: SaveTrainingCycle;
}) {
  const { copy, label, muscles } = useCycleLabels();
  const { language } = useLanguage();
  const checkInId = useId();
  const [editing, setEditing] = useState(false);
  const result = useMemo(() => recommendTraining({ steps, rows, profile, nights, day, today, demoSleep, sleepCurrent }),
    [steps, rows, profile, nights, day, today, demoSleep, sleepCurrent]);
  const next = label(result.cycle.next, result.cycle.extraLabel);
  const extraMuscles = muscles(result.target);
  const nextLabel = result.cycle.next === "extra" ? copy(`${next}（${extraMuscles}）`, `${next} (${extraMuscles})`) : next;
  const recovery = result.advice === "rest" || result.advice === "light";
  // Render what was logged, while leaving the next recommendation independent.
  const completedExtra = result.extraCompleted && result.completed.muscles.length > 0;
  const completedGroups = muscles(result.completed.muscles, completedExtra ? undefined : copy("＋", " + "));
  const completedTitle = completedExtra ? copy("加练已完成", "Extra training complete")
    : copy("力量训练已完成", "Strength training complete");
  const accessoryGroups = result.accessoryMuscles && muscles(result.accessoryMuscles);
  const title = {
    completed: completedGroups ? `${completedTitle} · ${completedGroups}` : completedTitle,
    rest: result.checkIn.minutes === 0 || result.checkIn.condition === "unwell"
      ? copy("休息", "Rest") : copy("休息 / 轻量有氧", "Rest or light cardio"),
    light: copy("轻量训练 / 轻量有氧", "Light training or easy cardio"),
    conditional: copy(`${nextLabel}训练`, `${nextLabel} training`),
    strength: result.alternate ? copy("腿部训练", "Leg training") : copy(`${nextLabel}训练`, `${nextLabel} training`),
  }[result.advice];
  const streak = result.evidence.consecutive;
  const details = result.advice === "completed" && result.optionalCardio
    ? copy("还有精力的话，可以轻松步行或骑车。", "An easy walk or ride is optional.")
    : result.advice === "rest" && result.evidence.loadedStreak
      ? copy(`已连续完成 ${streak} 天主要力量训练，今天优先恢复。`, `${streak} consecutive main strength days. Prioritize recovery today.`)
      : recovery && result.reasons.includes("sleep")
        ? copy("近期睡眠偏短，今天适当降低训练强度。", "Recent sleep was short. Ease the intensity today.")
        : recovery && result.reasons.includes("vigorous-basketball")
          ? copy("近期有高强度篮球，给恢复留点时间。", "Allow recovery time after recent vigorous basketball.")
          : recovery && result.reasons.includes("accessory-load")
            ? copy("近期辅助训练负荷较高，今天可减少组数或降低强度。", "Recent accessory work was demanding. Consider fewer sets or lower intensity today.")
            : recovery && streak >= 2
              ? copy("近期连续进行了主要力量训练，今天可以减少训练量。", "After consecutive main strength days, consider easing your training load.")
              : result.advice === "light" ? copy("可减少组数或负荷。", "Reduce sets or load.")
                : (result.advice === "conditional" || result.advice === "strength") &&
                  (result.reasons.includes("resting-heart-rate") || result.reasons.includes("hrv"))
                  ? copy("有一项恢复指标偏离近期基线，建议热身后再决定强度。", "One recovery metric differs from your recent baseline. Warm up before deciding how hard to train.")
                  : "";
  const checkInAvailable = !!onSave && !DEMO_EDITION && !demoSleep;

  return <section className="cycle-recommendation">
    <div className="cycle-recommendation-head">
      <div><h3>{result.day === today ? copy("今日训练建议", "Today’s training advice") : copy("当日训练建议", "Training advice for this day")}</h3>
        {result.day !== today && <time className="fine" dateTime={result.day}>{compactDay(result.day, language, true)}</time>}</div>
      {checkInAvailable && <Button variant="quiet" className="cycle-check-in-toggle" aria-expanded={editing} aria-controls={checkInId}
        onClick={() => setEditing((open) => !open)}>{copy("更新状态", "Update check-in")}</Button>}
    </div>
    <div aria-live="polite" className="cycle-advice-summary" data-recovery={recovery}
      data-training-type={result.advice === "completed" ? (completedExtra ? "extra" : "main") : undefined}>
      <strong>{title}</strong>
      {details && <p className="cycle-advice-reason">{details}</p>}
      {result.accessoryMuscles && <p className="cycle-advice-reason training-tag" data-training-type="small">
        {result.lightPractice ? copy("轻练已完成", "Light practice complete") : copy("辅助训练已记录", "Accessory work logged")}{accessoryGroups && ` · ${accessoryGroups}`}
      </p>}
      <p className="cycle-advice-next">{copy("下一次力量训练", "Next in rotation")} · <b>{nextLabel}</b></p>
    </div>
    {checkInAvailable && <div id={checkInId} hidden={!editing}>
      {editing && <CheckInForm key={`${result.day}:${result.checkIn.fatigue}:${result.checkIn.condition}:${result.checkIn.minutes}`} day={result.day}
        before={result.checkIn} onSave={onSave} close={() => setEditing(false)}/>}
    </div>}
    <RecommendationEvidence result={result}/>
  </section>;
}
