"use client";

import type { StepIndex } from "../lib/steps";
import { useMemo, useState } from "react";
import { compactDay, dateRangeLabel, shiftDay, weekStart } from "../lib/dates";
import { makeId, type BodyMeasurement, type Profile, type Row } from "../lib/model";
import { number } from "../lib/nutrition";
import { BODY_SOURCES, measuredTrend, validBodyMeasurement, weeklyProgress, type ProgressRange } from "../lib/progress-analytics";
import { AnalyticsPlot, AnalyticsSelect } from "./analytics-plot";
import { balanceAmount } from "./energy-balance";
import { useLanguage } from "./language";
import { Button, CardHead, ErrorText, Field, Modal } from "./ui";

export function ProgressAnalytics({ rows, profile, today, steps }: { rows: Row[]; profile: Profile; today: string; steps: StepIndex }) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [range, setRange] = useState<ProgressRange>(30);
  const [selected, setSelected] = useState<string>();
  const data = useMemo(() => weeklyProgress(rows, profile, today, range, steps), [rows, profile, today, range, steps]);
  const balanceLabel = en ? "Estimated daily balance" : "日均估算热量差";
  const weightLabel = en ? "Average weight" : "周平均体重";
  // A leading partial week makes the axis jump (11/14, then 11/16). Chart full weeks; the totals above still count every day.
  const weeks = data.weeks.length > 1 && data.weeks[0].days < 7 ? data.weeks.slice(1) : data.weeks;
  const points = weeks.map((week) => ({
    // The current week is still running (the chart stops at yesterday), so name it instead of showing a short range.
    day: week.start, label: week.start === weekStart(today) ? en ? `This week (from ${compactDay(week.start, language)})` : `本周（${compactDay(week.start, language)}起）`
      : dateRangeLabel(week.start, week.end, language), details: en
      ? `Intake ${week.foodDays}/${week.days} · complete ${week.completeFood}/${week.days} · balance ${week.balanceDays}/${week.days} · weight ${week.weightDays}/${week.days}`
      : `饮食 ${week.foodDays}/${week.days} · 记全 ${week.completeFood}/${week.days} · 缺口 ${week.balanceDays}/${week.days} · 称重 ${week.weightDays}/${week.days}`,
  }));
  const selectedWeek = points.some((point) => point.day === selected) ? selected :
    weeks.findLast((week) => week.deficit !== null || week.kg !== null)?.start;
  return <section className="card padded analytics-card">
    <CardHead title={en ? "Energy balance & weight" : "热量缺口与体重"} icon="chart"/>
    <AnalyticsSelect value={range} onChange={setRange} label={en ? "Period" : "范围"} options={[
      [30, en ? "30 days" : "30 天"], [90, en ? "90 days" : "90 天"], ["all", en ? "All history" : "全部历史"],
    ]}/>
    <div className="analytics-stats">
      <div><span>{en ? "Food coverage" : "饮食覆盖率"}</span><strong>{data.foodDays}/{data.days}</strong></div>
      <div><span>{en ? "Weigh-in coverage" : "称重覆盖率"}</span><strong>{data.weightDays}/{data.days}</strong></div>
      <div><span>{en ? "Change across comparable weeks" : "可比周均重变化"}</span><strong>{data.change === null ? "—" :
        `${data.change > 0 ? "+" : ""}${number.format(data.change)} kg`}</strong></div>
    </div>
    <div className="analytics-group"><h3>{balanceLabel} · kcal</h3>
      {/* Same convention as the overview: intake minus burn, so a deficit sits below zero in blue. */}
      <AnalyticsPlot unit="kcal" label={balanceLabel} kind="bars" zero magnitude exclusive selectedDay={selectedWeek} onSelectDay={setSelected}
        series={[{ label: en ? "Deficit" : "缺口", color: "var(--blue)" },
          { label: en ? "Surplus" : "盈余", color: "var(--orange)" }]}
        points={points.map((point, i) => {
          const value = weeks[i].deficit;
          return { ...point, valueLabel: balanceAmount(value, t), values: [value != null && value >= 0 ? -value : null, value != null && value < 0 ? -value : null] };
        })}/>
    </div>
    <div className="analytics-group"><h3>{weightLabel} · kg</h3>
      <AnalyticsPlot unit="kg" label={weightLabel} showLegend={false} selectedDay={selectedWeek} onSelectDay={setSelected}
        series={[{ label: weightLabel, color: "var(--blue)" }]}
        emptyText={(point) => point.day === weekStart(today)
          ? en ? "No weigh-ins this week (today not counted)" : "本周暂无称重（不含今天）" : en ? "No weigh-ins that week" : "这周暂无称重"} points={points.map((point, i) => ({ ...point, values: [weeks[i].kg] }))}/>
    </div>
    <p className="fine">{data.matchedWeeks < 2
      ? en ? "Too few weeks have both sufficient weigh-ins and estimable energy balance for a meaningful comparison." : "同时具备足够称重和可估算缺口的周数不足，暂不判断两者是否一致。"
      : en ? `${data.matchedWeeks} full weeks have at least three spread-out weigh-ins and three estimable balance days. Use the two plots as context for TDEE calibration.` :
      `有 ${data.matchedWeeks} 个完整周同时达到分布足够的三次称重和三个可估算缺口日，可结合两图复核 TDEE 校准。`}</p>
    <details className="analytics-food-sources">
      <summary>{en ? "How to read these charts" : "图表阅读说明"}</summary>
      <p className="fine">{en ? "Weeks end by yesterday. Bars below zero are deficits and bars above zero are surpluses. Partial food logs can overstate deficits, and water can affect short-term weight."
        : "统计截至昨天，0 以下的蓝柱是缺口，0 以上的橙柱是盈余。饮食未记全可能高估缺口，短期体重也会受水分影响。"}</p>
    </details>
  </section>;
}

// Sample readings are kept out of the saved profile.
function exampleMeasurements(today: string): BodyMeasurement[] {
  return [56, 42, 28, 14, 0].flatMap((offset, index) => {
    const day = shiftDay(today, -offset);
    return [
      { id: `example-waist-${index}`, day, source: "tape", waist: 91 - index * .7 },
      { id: `example-fat-${index}`, day, source: "scale", fat: 24 - index * .3 },
    ];
  });
}

export type SaveMeasurement = (id: string, value: BodyMeasurement | null) => Promise<void>;

export function BodyMetrics({ items, today, demo, save }: {
  items: BodyMeasurement[] | undefined; today: string; demo: boolean; save: SaveMeasurement;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const example = demo && items === undefined;
  const values = useMemo(() => (example ? exampleMeasurements(today) : items ?? []).filter((item) => validBodyMeasurement(item, today)),
    [example, items, today]);
  const [metric, setMetric] = useState<"waist" | "fat">("waist");
  const [pickedSource, setSource] = useState<BodyMeasurement["source"]>();
  const [editor, setEditor] = useState<BodyMeasurement | "new">();
  const [history, setHistory] = useState(false);
  const sources = { tape: en ? "Tape measure" : "软尺", scale: en ? "Body composition scale" : "体脂秤",
    clinic: en ? "Clinic or lab" : "诊所或实验室", other: en ? "Other manual measurement" : "其他手动测量" };
  const sourceOptions = BODY_SOURCES.filter((source) => values.some((item) => item.source === source && item[metric] !== undefined));
  const source = pickedSource && sourceOptions.includes(pickedSource) ? pickedSource : sourceOptions[0];
  const points = source ? measuredTrend(values, metric, source, today) : [];
  const unit = metric === "waist" ? "cm" : "%";
  const metricLabel = metric === "waist" ? en ? "Waist" : "腰围" : en ? "Body fat" : "体脂率";
  return <section className="card padded analytics-card">
    <CardHead title={en ? "Body measurements" : "身体指标"} icon="scale">
      <Button icon="plus" onClick={() => setEditor("new")}>{en ? "Add measurement" : "添加测量"}</Button>
    </CardHead>
    <p className="fine">{en ? "Optional measurements. Compare readings from the same source." : "选填腰围和体脂率。同一测量来源的数据单独对比。"}
      {example && (en ? " Fictional example." : " 当前为虚构示例。")}</p>
    <div className="analytics-controls">
      <AnalyticsSelect value={metric} onChange={setMetric} label={en ? "Measure" : "指标"}
        options={[["waist", en ? "Waist" : "腰围"], ["fat", en ? "Body fat" : "体脂率"]]}/>
      {source && <AnalyticsSelect value={source} onChange={setSource} label={en ? "Source" : "来源"} options={sourceOptions.map((key) => [key, sources[key]])}/>}
    </div>
    {points.length > 1 ? <AnalyticsPlot label={metricLabel} unit={unit} series={[{ label: metricLabel, color: "var(--blue)" }]}
      calendar connect points={points.map(({ day, value }) => ({ day, values: [value] }))}/> :
      <p className="analytics-empty">{points.length ? `${number.format(points[0].value)} ${unit} · ${compactDay(points[0].day, language)}. ` : ""}
        {en ? "A trend appears after two measured dates from the same source." : "同一来源至少记录两个测量日后显示趋势。"}</p>}
    {!example && values.length > 0 && <details className="analytics-food-sources" open={history} onToggle={(event) => setHistory(event.currentTarget.open)}>
      <summary>{en ? "Measurement history" : "测量历史"}</summary>
      {history && [...values].sort((a, b) => b.day.localeCompare(a.day)).map((item) => <div className="history-row body-history" key={item.id}>
        <span>{compactDay(item.day, language, true)} · {sources[item.source]}</span>
        <strong>{[item.waist === undefined ? "" : `${number.format(item.waist)} cm`, item.fat === undefined ? "" : `${number.format(item.fat)}%`].filter(Boolean).join(" · ")}</strong>
        <button className="text-link" onClick={() => setEditor(item)}>{en ? "Edit" : "编辑"}</button>
      </div>)}</details>}
    {editor && <BodyEditor initial={editor === "new" ? undefined : editor} today={today} sources={sources} close={() => setEditor(undefined)} save={save}/>}
  </section>;
}

function BodyEditor({ initial, today, sources, close, save }: {
  initial?: BodyMeasurement; today: string; sources: Record<BodyMeasurement["source"], string>; close: () => void; save: SaveMeasurement;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const [day, setDay] = useState(initial?.day ?? today);
  const [waist, setWaist] = useState(initial?.waist?.toString() ?? "");
  const [fat, setFat] = useState(initial?.fat?.toString() ?? "");
  const [source, setSource] = useState<BodyMeasurement["source"]>(initial?.source ?? "tape");
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(removeRecord = false) {
    if (busy) return;
    const id = initial?.id ?? makeId();
    const value = { id, day, source, waist: waist === "" ? undefined : Number(waist), fat: fat === "" ? undefined : Number(fat) };
    if (!removeRecord && !validBodyMeasurement(value, today)) {
      setError(en ? "Enter a date and at least one valid measurement." : "请填写有效日期及至少一项测量值。");
      return;
    }
    setBusy(true);
    setError("");
    try { await save(id, removeRecord ? null : value); close(); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal title={en ? "Body measurement" : "身体测量"} close={close} footer={<>
    {initial && <Button variant="quiet" type="button" disabled={busy} onClick={() => remove ? void submit(true) : setRemove(true)}>
      {remove ? en ? "Confirm delete" : "确认删除" : en ? "Delete" : "删除"}</Button>}
    <Button variant="primary" type="submit" form="body-metrics-form" disabled={busy}>{en ? "Save measurement" : "保存测量"}</Button>
  </>}>
    <form id="body-metrics-form" className="form-stack" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Field label={en ? "Date" : "日期"}><input type="date" required max={today} value={day} onChange={(event) => setDay(event.target.value)}/></Field>
      <Field label={en ? "Measurement source" : "测量来源"}><select value={source} onChange={(event) => setSource(event.target.value as typeof source)}>
        {BODY_SOURCES.map((key) => <option key={key} value={key}>{sources[key]}</option>)}
      </select></Field>
      <Field label={en ? "Waist (cm)" : "腰围（cm）"}><input type="number" inputMode="decimal" min="20" max="350" step=".1" value={waist} onChange={(event) => setWaist(event.target.value)}/></Field>
      <Field label={en ? "Body fat (%)" : "体脂率（%）"}><input type="number" inputMode="decimal" min="1" max="80" step=".1" value={fat} onChange={(event) => setFat(event.target.value)}/></Field>
      <ErrorText>{error}</ErrorText>
    </form>
  </Modal>;
}
