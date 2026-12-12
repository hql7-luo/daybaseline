import type { SleepScore } from "../lib/sleep-score";

// Keep the score's name, coverage and component labels consistent across the two sleep views.
export function SleepScoreSummary({ score, en }: { score: SleepScore; en: boolean }) {
  const rating = {
    good: en ? "Good" : "良好",
    fair: en ? "Fair" : "一般",
    low: en ? "Low" : "偏低",
  };
  return <p className="sleep-caption" data-sleep-score={score.value ?? "unavailable"}>
    {en ? "DayBaseline sleep score" : "日衡睡眠评分"}{" · "}
    {score.value === null || score.rating === null ? (en ? "Insufficient data" : "数据不足") :
      <><strong>{score.value}/100</strong>{" · "}{rating[score.rating]}</>}
    {" · "}{en ? `${score.covered_weight}% coverage` : `覆盖 ${score.covered_weight}%`}
  </p>;
}

export function SleepScoreBasis({ score, en }: { score: SleepScore; en: boolean }) {
  const labels = {
    duration: en ? "Duration" : "总时长",
    continuity: en ? "Continuity and efficiency" : "连续性与效率",
    regularity: en ? "Regularity" : "规律性",
    stages: en ? "Stages vs. personal baseline" : "各阶段与个人基线",
  };
  const continuity = {
    efficiency_and_awake: en ? "Measured time in bed and recorded awake time" : "实际卧床时间与已记录清醒时间",
    efficiency: en ? "Measured time in bed" : "实际卧床时间",
    awake: en ? "Recorded awake time" : "已记录清醒时间",
  };
  return <>
    <SleepScoreSummary score={score} en={en}/>
    <dl className="sleep-vitals">{score.components.map(({ dimension, points, max }) => <div key={dimension}>
      <dt>{labels[dimension]}</dt><dd>{points ?? (en ? "Unknown" : "未知")} / {max}</dd>
    </div>)}</dl>
    {score.duration_shortfall_minutes !== null && score.duration_shortfall_minutes > 0 && <p className="fine">{en
      ? `Duration used for scoring was ${Math.round(score.duration_shortfall_minutes)} min below the goal.`
      : `计入评分的睡眠时长比目标少 ${Math.round(score.duration_shortfall_minutes)} 分钟。`}</p>}
    {score.continuity_source && <p className="fine">{en ? "Continuity data" : "连续性依据"} · {continuity[score.continuity_source]}</p>}
    {score.supplement_credit_minutes > 0 && <p className="fine">{en
      ? `An additional ${Math.round(score.supplement_credit_minutes)} min counted toward duration.`
      : `午睡和补觉折算 ${Math.round(score.supplement_credit_minutes)} 分钟计入总时长项。`}</p>}
    <p className="fine">{en
      ? "DayBaseline reference metric, not a medical diagnosis. At least 65% of the scoring weight and a main sleep duration are required. The score is scaled using available components. HR and HRV are separate recovery signals."
      : "日衡自定义参考指标，不能用于医学诊断。至少需要主要睡眠时长及 65% 指标覆盖。按已有项目折算总分，心率和 HRV 单独用于恢复参考。"}</p>
  </>;
}
