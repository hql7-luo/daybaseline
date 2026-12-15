"use client";

import { useState } from "react";
import { TZ } from "../lib/dates";
import { effectiveSteps, stepHistory, type StepDay } from "../lib/steps";
import type { StepHistoryView } from "../lib/use-sleep";
import { AnalyticsPlot } from "./analytics-plot";
import { useLanguage } from "./language";

export function stepOrigin(row: StepDay, language: "zh" | "en", today: string) {
  const en = language === "en";
  const source = row.override_steps !== null ? (en ? "Manual correction" : "人工修正") : en ? "Apple Health" : "Apple 健康";
  const period = row.is_final ? (en ? "Full day" : "全天")
    : row.day === today ? (en ? "Today so far" : "今日累计") : (en ? "Partial day" : "部分日");
  return `${source} · ${period}`;
}

export function StepsPanel({ today, history }: {
  today: string; history: StepHistoryView;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const [expanded, setExpanded] = useState(false);
  const [range, setRange] = useState<7 | 30 | 90>(30);
  const { rows, status } = history;
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  const chart = expanded ? stepHistory(rows, today, range) : null;
  const receipt = rows.reduce((latest, row) => row.received_at > latest ? row.received_at : latest, "");
  const stamp = receipt ? new Intl.DateTimeFormat(language, { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(receipt)) : null;
  return <details className="card padded feature-disclosure step-trend" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{en ? "Daily steps" : "每日步数"}</summary>
    {chart && <div className="analytics-group">
      <div className="segments compact" role="group" aria-label={en ? "Step history range" : "步数范围"}>
        {([7, 30, 90] as const).map((value) => <button type="button" key={value} aria-pressed={range === value}
          onClick={() => setRange(value)}>{en ? `${value} days` : `${value} 天`}</button>)}
      </div>
      {status !== "ready" ? <p className="fine" role="status">{status === "loading" ? (en ? "Reading step history…" : "正在读取步数…")
        : status === "signedOut" ? (en ? "Sign in to see synced steps." : "登录后查看同步的步数。")
          : (en ? "Step history is currently unavailable." : "暂无法读取步数。")}</p> : <>
        <p className="fine">{en ? `Average ${chart.average === null ? "—" : format.format(chart.average)} steps · ${chart.recorded}/${range} days recorded`
          : `平均 ${chart.average === null ? "—" : format.format(chart.average)} 步 · 有记录 ${chart.recorded}/${range} 天`}</p>
        <AnalyticsPlot points={chart.slots.map(({ day, record }) => ({ day, values: [record ? effectiveSteps(record) : null],
          state: record ? undefined : "missing", partial: Boolean(record && !record.is_final),
          barLabel: range === 7 ? record ? format.format(effectiveSteps(record)) : "—" : undefined,
          details: record ? stepOrigin(record, language, today) : en ? "No step record" : "未记录步数" }))}
          series={[{ label: en ? "Steps" : "步数", color: "var(--accent)" }]} kind="bars" unit={en ? "steps" : "步"}
          showLegend={false} barLabels={range === 7} label={en ? "Daily steps" : "每日步数"} />
        <p className="fine"><span className="steps-partial-key" aria-hidden="true"/> {en ? "Partial day" : "部分日"}
          {en ? " · 0 Recorded zero · — Missing" : " · 0 明确零步 · — 无记录"}</p>
        <p className="fine">{en ? "Average uses full days." : "平均值基于全天记录。"}
          {stamp && (en ? ` Latest update ${stamp} PT.` : `最近更新 ${stamp}。`)}</p>
      </>}
    </div>}
  </details>;
}
