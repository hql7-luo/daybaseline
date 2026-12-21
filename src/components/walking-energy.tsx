"use client";

import { useState } from "react";
import type { CalendarDayStats } from "../lib/calendar";
import { TZ } from "../lib/dates";
import { DEMO_EDITION } from "../lib/public-config";
import { effectiveSteps, MAX_DAILY_STEPS, validStepCount, type StepDay } from "../lib/steps";
import { BASAL_STEPS, MAX_COUNTED_STEPS } from "../lib/walking-energy";
import type { StepHistoryView } from "../lib/use-sleep";
import { useLanguage } from "./language";
import { stepOrigin } from "./steps";
import { Button, ErrorText } from "./ui";

// Show the source snapshot independently of the workout log.
export function WalkingEnergy({ row, day, today, status, onCorrect }: {
  row?: StepDay; day: CalendarDayStats; today: string; status: StepHistoryView["status"];
  onCorrect: (row: StepDay, value: number | null) => Promise<void>;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const amount = new Intl.NumberFormat(language);
  const count = row ? amount.format(effectiveSteps(row)) : "—";
  const observed = row ? Date.parse(row.observed_at) : NaN;
  const stamp = Number.isFinite(observed) ? new Intl.DateTimeFormat(language, {
    timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(observed) : null;
  const estimate = day.energy?.walking;
  const detail = estimate && "detail" in estimate ? estimate.detail : undefined;
  const explanation = {
    missing: en ? "No step record." : "暂无步数记录。",
    partial: en ? "Partial historical record." : "这一天只有部分步数记录。",
    overlap: en ? "A logged workout has no duration, so its steps can't be separated. Add the duration to count walking."
      : "这天有运动没填时长，步数没法和运动分开。补上时长后才会计入步行消耗。",
    reserve: detail?.sessionSteps
      ? en ? `After about ${amount.format(detail.sessionSteps)} workout steps, the rest is within basal activity (${amount.format(BASAL_STEPS)} steps).`
        : `扣除训练期间约 ${amount.format(detail.sessionSteps)} 步后，未超过基础活动 ${amount.format(BASAL_STEPS)} 步，不另加。`
      : en ? `Within basal activity (${amount.format(BASAL_STEPS)} steps), already in the daily baseline.`
        : `未超过基础活动 ${amount.format(BASAL_STEPS)} 步，已含在日常消耗里。`,
    weight: en ? "A valid weight is needed." : "需要有效体重才能估算。",
    baseline: en ? "Daily baseline unavailable." : "基础日常消耗待设置。",
    calibration: en ? "Walking is already included in the calibrated baseline." : "当前校准的基础消耗已包含步行。",
    estimated: "",
  };
  const unavailable = {
    loading: en ? "Reading steps…" : "正在读取步数…",
    error: en ? "Step sync data could not be refreshed." : "暂时无法刷新同步步数。",
    signedOut: en ? "Sign in to see synced steps." : "登录后查看同步步数。",
    ready: "",
  }[status];
  const formula = estimate?.reason === "estimated" && detail ? (en
    ? `(${amount.format(detail.steps)}${detail.sessionSteps ? ` − ${amount.format(detail.sessionSteps)} workout` : ""} − ${amount.format(BASAL_STEPS)} basal) steps × about ${detail.kcalPer1000} kcal per 1,000 ≈ ${amount.format(estimate.kcal!)} kcal`
    : `（${amount.format(detail.steps)} 步${detail.sessionSteps ? ` − 训练期间约 ${amount.format(detail.sessionSteps)} 步` : ""} − 基础 ${amount.format(BASAL_STEPS)} 步）× 每千步约 ${detail.kcalPer1000} kcal ≈ ${amount.format(estimate.kcal!)} kcal`)
    + (detail.capped ? (en ? `. Steps above ${amount.format(MAX_COUNTED_STEPS)} are not counted.` : `。超过 ${amount.format(MAX_COUNTED_STEPS)} 步的部分不计。`) : "")
    : "";
  const basis = detail && estimate?.reason === "estimated" ? (en
    ? `Step length ${detail.stepMetres.toFixed(2)} m from height; net walking cost 0.5 kcal/kg/km above rest.`
    : `步长按身高估约 ${detail.stepMetres.toFixed(2)} 米，步行净消耗按每公斤每公里 0.5 kcal（已扣除静息）。`) : "";
  const note = [estimate && (estimate.reason === "estimated" ? formula : explanation[estimate.reason]), unavailable].filter(Boolean).join(" ");
  const value = draft !== null && /^\d+$/.test(draft) ? Number(draft) : NaN;

  async function save(correction: number | null) {
    if (!row || busy) return;
    setBusy(true);
    setError("");
    try {
      await onCorrect(row, correction);
      setDraft(null);
    } catch {
      setError(en ? "Could not save the correction. Refresh and try again." : "未能保存步数修正，请刷新后重试。");
    } finally { setBusy(false); }
  }

  return <div className="walking-energy">
    <dl className="energy-measures walking-energy-metrics">
      <div><dt>{day.day === today ? en ? "Steps today" : "今日步数" : en ? "Daily steps" : "当天步数"}</dt>
        <dd>{count}</dd></div>
      <div><dt>{en ? "Extra walking · est." : "额外步行消耗 · 估算"}</dt>
        <dd>{estimate?.kcal == null ? "—" : <>{amount.format(estimate.kcal)} <small>kcal</small></>}</dd></div>
    </dl>
    <div className="walking-energy-foot">
      <p className="fine">{row ? `${DEMO_EDITION ? (en ? "Sample data · " : "模拟数据 · ") : ""}${stepOrigin(row, language, today)}` :
        unavailable || explanation.missing}
        {row && stamp && <>{en ? ` · Last sync ${stamp} PT` : ` · 最近同步 ${stamp}`}</>}</p>
      {row && draft === null && <button type="button" className="text-link" onClick={() => { setDraft(String(effectiveSteps(row))); setError(""); }}>
        {en ? "Correct steps" : "修正步数"}</button>}
    </div>
    {row && note && <p className="fine">{note}</p>}
    {row && basis && <p className="fine">{basis}</p>}
    {row && draft !== null && <form className="walking-energy-edit" onSubmit={(event) => {
      event.preventDefault(); if (validStepCount(value)) void save(value);
    }}>
      <label className="field">{en ? "Corrected steps" : "修正后的步数"}
        <input type="number" inputMode="numeric" min={0} max={MAX_DAILY_STEPS} step={1} required
          value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy}/>
      </label>
      <p className="fine">{en ? `Original snapshot: ${amount.format(row.steps)}` : `原始同步步数：${amount.format(row.steps)}`}</p>
      <div className="walking-energy-actions">
        <Button variant="primary" disabled={busy || !validStepCount(value)} type="submit">{en ? "Save" : "保存"}</Button>
        <Button variant="quiet" disabled={busy} onClick={() => { setDraft(null); setError(""); }}>{en ? "Cancel" : "取消"}</Button>
        {row.override_steps !== null && <Button variant="quiet" disabled={busy} onClick={() => void save(null)}>
          {en ? "Restore original" : "恢复原始步数"}</Button>}
      </div>
      <ErrorText>{error}</ErrorText>
    </form>}
  </div>;
}
