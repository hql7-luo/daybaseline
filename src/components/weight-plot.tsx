import { useLanguage } from "./language";
import { chartAxis } from "../lib/chart-axis";
import { compactDay, dayIndex, shiftDay } from "../lib/dates";
import { rollingWeights, type WeighIn } from "../lib/trends";
import { Empty } from "./ui";
import { weightJumps } from "../lib/weight-jumps";

export function WeightPlot({ rows, today, days, large = false }: { rows: WeighIn[]; today: string; days: number; large?: boolean }) {
  const { t, language } = useLanguage();
  const first = shiftDay(today, -(days - 1));
  const points = rows.filter(({ day }) => day >= first && day <= today);
  if (points.length === 0) return <Empty icon="scale" title={t("记录体重后，这里会显示趋势。")}/>;
  const smooth = rollingWeights(rows).filter(({ day }) => day >= first && day <= today);
  const values = [...points, ...smooth].map((point) => point.kg);
  const { min: lo, max: hi, ticks } = chartAxis(Math.min(...values) - .2, Math.max(...values) + .2, .5, 3);
  const width = large ? 740 : 420;
  const height = large ? 225 : 143;
  const left = 0, right = width, top = 12, bottom = height - 13;
  const x = (day: string) => left + (right - left) * (dayIndex(day) - dayIndex(first)) / (days - 1);
  const y = (kg: number) => bottom - (bottom - top) * (kg - lo) / (hi - lo);
  const line = (list: WeighIn[]) => list.map(({ day, kg }, index) => `${index ? "L" : "M"}${x(day)},${y(kg)}`).join(" ");
  const dateMarks = [first, shiftDay(first, Math.round((days - 1) / 2)), today];
  const latest = points.at(-1)!;
  const jumps = weightJumps(rows);
  // Same rounding as the overview card: "3 kg", "2.4 kg".
  const kgText = (kg: number) => new Intl.NumberFormat(language === "en" ? "en-US" : "zh-CN", { maximumFractionDigits: 1 }).format(kg);
  const jump = [...jumps].filter(([day]) => day >= first && day <= today).at(-1);
  return <div className={`weight-plot ${large ? "plot-large" : ""}`}>
    <div className="weight-plot-y" aria-hidden="true">
      {ticks.map((kg) => <span key={kg} style={{ top: `${y(kg) / height * 100}%` }}>{kg}</span>)}
    </div>
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={t`过去 ${days} 天体重趋势，最新 ${latest.kg} 公斤`}>
      {ticks.map((kg) => <path key={kg} className="plot-grid" d={`M${left},${y(kg)}H${right}`}/>)}
      <path className="plot-actual" d={line(points)}/>
      {smooth.length > 1 && <path className="plot-average" d={line(smooth)}/>}
      {points.map(({ day, kg }) => <circle className="weight-plot-point" key={day} cx={x(day)} cy={y(kg)} r={3.5} fill={jumps.has(day) ? "var(--orange)" : "var(--blue)"}>
        <title>{compactDay(day, language)} · {kg} kg</title>
      </circle>)}
    </svg>
    <div className="weight-plot-dates" aria-hidden="true">{dateMarks.map((day) => <span key={day}>{compactDay(day, language)}</span>)}</div>
    {jump && <p className="fine weight-plot-jump">{language === "en"
      ? `${compactDay(jump[0], language)} is ${kgText(Math.abs(jump[1]))} kg ${jump[1] > 0 ? "above" : "below"} the previous weigh-in. Check that it was entered correctly.`
      : `${compactDay(jump[0], language)} 比前一次称重${jump[1] > 0 ? "多" : "少"} ${kgText(Math.abs(jump[1]))} kg，请核对是否记错。`}</p>}
    {smooth.length > 1 && <div className="chart-legend weight-plot-legend"><span>{t("实际体重")}</span><span>{t("7 日滚动平均")}</span></div>}
  </div>;
}
