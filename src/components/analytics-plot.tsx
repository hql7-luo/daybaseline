"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { chartAxis } from "../lib/chart-axis";
import { compactDay, dateTitle, dayIndex } from "../lib/dates";
import { useLanguage } from "./language";

export type PlotPoint = {
  day: string; values: (number | null)[]; details?: string; label?: string; valueLabel?: string;
  marker?: boolean | "manual" | "automatic";
  pointColor?: string; pointStatus?: "manual" | "smart" | "review" | "live";
  axisCaption?: string; barLabel?: string; segmentLabel?: string; partial?: boolean; state?: "missing" | "future";
};
export type PlotKey = { label: string; color: string; dashed?: boolean; endLabel?: string };
type DurationDisplay = { format: (value: number, compact?: boolean) => string; ticks: (peak: number) => number[] };
const width = 720;
const height = 160;

// All points get the same time slot. Unrecorded values interrupt lines and leave bars empty.
export function AnalyticsPlot({ points, series, unit, kind = "line", reference, label, zero = false, showLegend = true, calendar = false, connect = false, selectedDay, onSelectDay, duration, barLabels = false, onOpenDay, showEmptyAxis = false, axisUnit = false, valueLabels = false, onPan, magnitude = false, signWords, exclusive = false, emptyText }: {
  points: PlotPoint[]; series: PlotKey[]; unit: string; kind?: "line" | "stack" | "bars";
  reference?: number | null; label: string; zero?: boolean; showLegend?: boolean; calendar?: boolean; connect?: boolean; selectedDay?: string; onSelectDay?: (day: string) => void;
  duration?: DurationDisplay; barLabels?: boolean; onOpenDay?: (day: string) => void; showEmptyAxis?: boolean;
  axisUnit?: boolean; valueLabels?: boolean; onPan?: (days: number) => void;
  /** Replace the generic "no record" line when a point has no values at all. */
  emptyText?: (point: PlotPoint) => string;
  /** Show values without their sign; the series label already says deficit or surplus. */
  magnitude?: boolean;
  // Names the sign when magnitude hides it, e.g. deficit below zero and surplus above.
  signWords?: { negative: string; positive: string };
  /** The series never overlap (deficit or surplus), so the readout names only the one with a value. */
  exclusive?: boolean;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const id = useId();
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [plotWidth, setPlotWidth] = useState(0);
  const drag = useRef<{ id: number; x: number; y: number; slots: number; moved: number; horizontal: boolean } | null>(null);
  const skipClick = useRef(false);
  useEffect(() => {
    const element = plot.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setPlotWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [points.length]);
  const fallback = points.findLastIndex((point) => point.values[0] !== null);
  // Pannable charts use the parent selection so switching range or resetting clears both plots.
  const previewDay = onPan ? selectedDay : (points[hover ?? -1]?.day ?? selectedDay ?? active);
  const selected = points.find((point) => point.day === previewDay) ??
    (fallback >= 0 ? points[fallback] : points.findLast((point) => point.state !== "future") ?? points.at(-1));
  const values = points.flatMap((point) => kind === "stack" ? point.values.some((value) => value !== null) ? [point.values.reduce<number>((sum, value) => sum + (value ?? 0), 0)] : []
    : point.values.filter((value): value is number => value !== null));
  if (reference != null) values.push(reference);
  if (showEmptyAxis && !values.length) values.push(0);
  if (!selected || (!values.length && !duration)) return <p className="analytics-empty">{en ? "No recorded data for this view." : "这段时间暂无可用记录。"}</p>;
  const lo = Math.min(...values, ...(zero || kind !== "line" ? [0] : []));
  const hi = Math.max(...values, ...(zero || kind !== "line" || duration ? [0] : []));
  const pad = Math.max((hi - lo) * .05, hi === lo ? Math.max(Math.abs(hi) * .025, .5) : 0.01);
  const axis = chartAxis(lo === 0 && (zero || kind !== "line") ? 0 : lo - pad, hi + pad,
    unit === "kg" || unit === "%" ? .5 : 1);
  const durationTicks = duration?.ticks(hi);
  const { min, max, ticks } = durationTicks ? { min: 0, max: durationTicks.at(-1)!, ticks: durationTicks } : axis;
  const span = dayIndex(points.at(-1)!.day) - dayIndex(points[0].day);
  const x = (index: number) => calendar && span > 0
    ? 12 + (width - 24) * (dayIndex(points[index].day) - dayIndex(points[0].day)) / span
    : width * (index + .5) / points.length;
  const indexAt = (relative: number) => {
    const here = relative * width;
    if (!calendar) return Math.min(points.length - 1, Math.max(0, Math.floor(relative * points.length)));
    return points.reduce((nearest, _, index) => Math.abs(x(index) - here) < Math.abs(x(nearest) - here) ? index : nearest, 0);
  };
  const top = duration ? 24 : barLabels ? 28 : valueLabels ? 23 : 4;
  const y = (value: number) => top + (height - top - 4) * (max - value) / (max - min);
  const index = points.indexOf(selected);
  const formatter = new Intl.NumberFormat(en ? "en-US" : "zh-CN", { maximumFractionDigits: ["kcal", "steps", "步"].includes(unit) ? 0 : 1 });
  const fmt = (value: number) => formatter.format(magnitude ? Math.abs(value) : value);
  // Axis ticks keep the sign so a deficit (below zero) and a surplus (above) never read the same.
  const tick = (value: number) => magnitude && value !== 0 ? (value > 0 ? "+" : "−") + formatter.format(Math.abs(value)) : fmt(value);
  const noData = en ? "No record" : "暂无记录";
  const describe = (point: PlotPoint) => point.state ? point.details : point.valueLabel ?? (emptyText && point.values.every((value) => value === null) ? emptyText(point)
    : exclusive && point.values.every((value) => value === null) ? noData
    : point.values.map((value, i) => exclusive && value === null ? null :
    `${signWords && value !== null && value !== 0 ? (value < 0 ? signWords.negative : signWords.positive) : series[i].label} ${value === null ? noData : duration ? duration.format(value) : `${fmt(value)} ${unit}`}`).filter((part) => part !== null).join(" · "));
  const dateText = (point: PlotPoint) => compactDay(point.day, language);
  const slotWidth = plotWidth / points.length;
  const minimumDateWidth = 49;
  // Keep labels large and omit some ticks when the chart cannot fit them all.
  const rawDates = points.length <= 7 && (!plotWidth || slotWidth >= minimumDateWidth)
    ? points.map((_, i) => i)
    : [...new Set([0, 1, 2, 3, 4].map((i) => Math.round(i * (points.length - 1) / 4)))];
  // Label only the selected day and the highest and lowest values so the line stays readable.
  const labelled = points.map((point) => point.values[0]).filter((value): value is number => value !== null);
  const peakAt = labelled.length ? points.findIndex((point) => point.values[0] === Math.max(...labelled)) : -1;
  const lowAt = labelled.length ? points.findIndex((point) => point.values[0] === Math.min(...labelled)) : -1;
  const labelCandidates = valueLabels && plotWidth > 0
    ? points.flatMap((point, i) => point.values[0] === null || (i !== index && i !== peakAt && i !== lowAt) ? []
      : [{ i, label: fmt(point.values[0]), position: x(i) / width * plotWidth }]) : [];
  const packedLabels: typeof labelCandidates = [];
  for (const item of [...labelCandidates].sort((a, b) => Number(b.i === index) - Number(a.i === index))) {
    const room = item.label.length * 3.2 + 2;
    if (item.position < room || item.position > plotWidth - room) continue;
    const gap = points.length <= 7 ? 2 : 19;
    if (packedLabels.every((placed) => Math.abs(item.position - placed.position) >= room + placed.label.length * 3.2 + gap)) packedLabels.push(item);
  }

  function beginPointer(event: PointerEvent<HTMLButtonElement>) {
    skipClick.current = false;
    if (!onPan || !event.isPrimary || event.button !== 0) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, slots: points.length, moved: 0, horizontal: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function movePointer(event: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current;
    const box = event.currentTarget.getBoundingClientRect();
    if (gesture && gesture.id === event.pointerId && onPan) {
      const x = gesture.x - event.clientX;
      const y = gesture.y - event.clientY;
      if (!gesture.horizontal && Math.abs(x) < 7) return;
      if (!gesture.horizontal && Math.abs(y) > Math.abs(x)) return;
      gesture.horizontal = true;
      skipClick.current = true;
      const moved = Math.round(x / box.width * gesture.slots);
      if (moved !== gesture.moved) {
        setHover(null);
        onPan(moved - gesture.moved);
        gesture.moved = moved;
      }
      return;
    }
    if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
    const i = indexAt((event.clientX - box.left) / box.width);
    setHover(i);
    if (!onOpenDay) onSelectDay?.(points[i].day);
  }

  const dateTicks: number[] = [];
  for (const i of rawDates) {
    const spacing = (x(i) - x(dateTicks.at(-1) ?? 0)) / width * plotWidth;
    const beforeEnd = (x(points.length - 1) - x(i)) / width * plotWidth;
    if (i === 0 || i === points.length - 1 || spacing >= minimumDateWidth && beforeEnd >= minimumDateWidth) dateTicks.push(i);
  }
  const sparseSlots = plotWidth > 0 && slotWidth < minimumDateWidth;
  return <div className="analytics-chart">
    <div className="analytics-readout" aria-live="polite">
      <strong>{selected.label ?? dateTitle(selected.day, language)}</strong>
      <span>{describe(selected)}</span>
      {!selected.state && selected.details && <small>{selected.details}</small>}
    </div>
    <div className="analytics-plot-frame">
      <div className="analytics-y" aria-hidden="true">
        {axisUnit && <b className="analytics-axis-unit">{unit}</b>}
        {ticks.map((value) => <span key={value} style={{ top: `${y(value) / height * 100}%` }}>{duration ? duration.format(value) : tick(value)}</span>)}
      </div>
      <div className="analytics-plot" ref={plot}>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
          {ticks.map((value) => <line className="analytics-grid-line" data-zero={value === 0} key={value} x1={0} x2={width} y1={y(value)} y2={y(value)}/>)}
          {reference != null && <line className="analytics-reference-line" x1={0} x2={width} y1={y(reference)} y2={y(reference)}/>}
          <line className="analytics-cursor-line" x1={x(index)} x2={x(index)} y1={0} y2={height}/>
          {kind !== "line" ? points.map((point, i) => {
            let offset = 0;
            const barWidth = Math.min(duration ? 48 : 38, width / points.length * (duration ? .68 : .62));
            return point.values.map((value, j) => {
              if (value === null || (kind === "stack" && value === 0)) return null;
              const bottom = kind === "stack" ? offset : 0;
              offset += value;
              return <rect key={`${point.day}-${j}`} x={x(i) - barWidth / 2} y={Math.min(y(bottom), y(bottom + value))}
                width={barWidth} height={Math.max(value === 0 ? 1 : 0, Math.abs(y(bottom) - y(bottom + value)))}
                className="analytics-mark-bar" data-selected={i === index} data-partial={point.partial || undefined} fill={series[j].color}/>;
            });
          }) : series.map((key, j) => {
            let started = false;
            const path = points.map((point, i) => {
              const value = point.values[j];
              if (value === null) return "";
              if (!key.dashed && point.partial) return "";
              const previous = points[i - 1];
              const continues = started && previous && (connect || previous.values[j] !== null) && (key.dashed || !previous.partial);
              started = true;
              return `${continues ? "L" : "M"}${x(i)} ${y(value)}`;
            }).join(" ");
            return <g key={key.label}>
              <path className="analytics-series-line" d={path} stroke={key.color} strokeDasharray={key.dashed ? "4 5" : undefined}/>
              {!key.dashed && points.map((point, i) => {
                const value = point.values[j];
                const previous = points[i - 1]?.values[j];
                return point.partial && value !== null && previous != null &&
                  <path key={point.day} className="analytics-series-line analytics-live-line"
                    d={`M${x(i - 1)} ${y(previous)} L${x(i)} ${y(value)}`} stroke={key.color}/>;
              })}
              {points.map((point, i) => point.values[j] !== null && (!key.dashed && points.length <= 32 ||
                i === index || point.pointStatus || (points[i - 1]?.values[j] == null && points[i + 1]?.values[j] == null))
                ? <circle key={point.day} className="analytics-mark-point" data-selected={i === index} cx={x(i)} cy={y(point.values[j]!)} r={i === index ? 4.5 : 2.7} fill={point.pointColor ?? key.color} style={point.pointStatus && !key.dashed ? { stroke: point.pointColor ?? key.color } : undefined} data-point-status={!key.dashed ? point.pointStatus : undefined}/> : null)}
            </g>;
          })}
        </svg>
        {packedLabels.map(({ i, label }) =>
          <span className="analytics-value-label" key={points[i].day} aria-hidden="true" data-partial={points[i].partial || undefined}
            style={{ left: `${x(i) / width * 100}%`, top: `${y(points[i].values[0]!) / height * 100}%` }}>{label}</span>)}
        {series.map((key, j) => {
          const target = key.endLabel ? points.findLast((point) => point.values[j] !== null) : undefined;
          return target && <span key={key.label} className="analytics-target-label"
            style={{ top: `${y(target.values[j]!) / height * 100}%` }}>{key.endLabel}</span>;
        })}
        {kind === "stack" && points.map((point, i) => {
          const value = point.values[0];
          if (!point.segmentLabel || value === null || y(0) - y(value) < 27 ||
            plotWidth * Math.min(.068, .68 / points.length) < point.segmentLabel.length * (en ? 6.7 : 12) + 7) return null;
          return <span className="analytics-segment-label" key={point.day} aria-hidden="true"
            style={{ left: `${x(i) / width * 100}%`, top: `${y(value / 2) / height * 100}%` }}>{point.segmentLabel}</span>;
        })}
        {points.map((point, i) => {
          const value = point.values.find((entry) => entry !== null);
          return point.marker && value != null && <i key={point.day} aria-hidden="true" className="flexible-dot analytics-flexible-point"
            data-source={point.marker === "automatic" ? "automatic" : "manual"}
            style={{ left: `${x(i) / width * 100}%`, top: `${y(value) / height * 100}%`, ...(point.pointColor ? { marginBlockStart: "-9px" } : {}) }}/>;
        })}
        {(duration || barLabels) && <div className="analytics-bar-labels" aria-hidden="true">{points.map((point, i) => {
          if (!point.barLabel) return null;
          const total = point.values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
          return <span key={point.day} data-state={point.state} style={{ left: `${x(i) / width * 100}%`, top: `${y(total) / height * 100}%` }}>{point.barLabel}</span>;
        })}</div>}
        <button type="button" className="analytics-hit" data-pan={Boolean(onPan)}
          aria-label={`${label} · ${selected.label ?? dateTitle(selected.day, language)} · ${describe(selected)}`}
          aria-describedby={id} onPointerDown={beginPointer} onPointerMove={movePointer}
          onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
          onLostPointerCapture={() => { drag.current = null; }} onPointerLeave={() => setHover(null)} onClick={(event) => {
            if (event.detail && skipClick.current) { skipClick.current = false; return; }
            if (!event.detail) {
              onOpenDay?.(selected.day);
              return;
            }
            const box = event.currentTarget.getBoundingClientRect();
            const i = indexAt((event.clientX - box.left) / box.width);
            setActive(points[i].day);
            onSelectDay?.(points[i].day);
            onOpenDay?.(points[i].day);
          }} onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            setHover(null);
            const i = event.key === "Home" ? 0 : event.key === "End" ? points.length - 1 :
              Math.max(0, Math.min(points.length - 1, index + (event.key === "ArrowLeft" ? -1 : 1)));
            setActive(points[i].day);
            onSelectDay?.(points[i].day);
          }}/>
        {(duration || barLabels) ? <div className="analytics-slot-labels" aria-hidden="true">{points.map((point, i) =>
          <span key={point.day} data-state={point.state} style={{ left: `${x(i) / width * 100}%` }}>
            {(!sparseSlots || i === points.length - 1 || (i % 2 === 0 && i < points.length - 2)) && dateText(point)}
            {point.marker && <i className="flexible-dot" data-source={point.marker === "automatic" ? "automatic" : "manual"}/>}
            {point.axisCaption && <small>{point.axisCaption}</small>}
          </span>)}</div> : <div className="analytics-x" aria-hidden="true">{dateTicks.map((i) =>
          <span key={i} data-edge={i === dateTicks[0] || i === dateTicks.at(-1)} style={{ left: `${x(i) / width * 100}%` }}>{dateText(points[i])}</span>)}</div>}
      </div>
    </div>
    <div className={showLegend ? "analytics-plot-foot" : "analytics-a11y"} id={id}>
      {showLegend && series.map((key) => <span key={key.label}><i data-dashed={key.dashed} style={{ "--series-color": key.color } as CSSProperties}/>{key.label}</span>)}
      <span className="analytics-a11y">{en ? "Use left and right arrows to browse dates." : "用左右方向键逐日查看。"}</span>
    </div>
  </div>;
}

export function AnalyticsSelect<T extends string | number>({ value, onChange, label, options }: {
  value: T; onChange: (value: T) => void; label: string; options: readonly (readonly [T, string])[];
}) {
  return <label className="analytics-select"><span>{label}</span><select value={value} onChange={(event) => {
    const chosen = options.find(([key]) => String(key) === event.target.value);
    if (chosen) onChange(chosen[0]);
  }}>{options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>;
}
