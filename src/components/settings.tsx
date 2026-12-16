"use client";

import type { StepIndex } from "../lib/steps";
import { flexibleThresholdReference } from "../lib/meal-intent";
import { BackupPanel } from "./backup-panel";
import { SleepConnection } from "./sleep-connection";
import { useLanguage } from "./language";
import { useMemo, useState } from "react";
import { compactDay } from "../lib/dates";
import { calendarStats } from "../lib/calendar";
import { deficitGoal, intakeSafetyFloor, validDeficit, weeklyLossGoal } from "../lib/energy";
import { ACTIVITY_LEVELS, energyEstimate, MEAL_LABELS, type FoodLog, type Profile, type Row } from "../lib/model";
import { foodTotals, number, portionText, whole } from "../lib/nutrition";
import { CLOUD_ENABLED } from "../lib/public-config";
import type { useCloudAuth, useTracker } from "../lib/use-tracker";
import { Button, CardHead, ErrorText, Field, Icon, Modal } from "./ui";
import type { Providers } from "./food-modal";

export type Theme = "dark" | "light";

function AccountForm({ auth }: { auth: ReturnType<typeof useCloudAuth> }) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<"signin" | "signup" | "recover">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (auth.recovery) await auth.updatePassword(password);
      else await auth.submit(mode, email, password);
      setPassword("");
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  if (auth.session && !auth.recovery) return null;
  return <form className="form-stack" onSubmit={submit}>
    {!auth.recovery && <>
      <div className="segments compact" role="group" aria-label={t("账号操作")}>
        <button type="button" aria-pressed={mode === "signin"} onClick={() => { setMode("signin"); setError(""); }}>{t("登录")}</button>
        <button type="button" aria-pressed={mode === "signup"} onClick={() => { setMode("signup"); setError(""); }}>{t("注册")}</button>
        <button type="button" aria-pressed={mode === "recover"} onClick={() => { setMode("recover"); setError(""); }}>{t("重设密码")}</button>
      </div>
      <Field label={t("邮箱")}><input type="email" autoComplete="email" maxLength={255} required value={email}
        onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com"/></Field>
    </>}
    {(mode !== "recover" || auth.recovery) && <Field label={auth.recovery ? t("新密码") : t("密码")}>
      <input type="password" required minLength={mode === "signin" && !auth.recovery ? 1 : 8} maxLength={128}
        autoComplete={mode === "signin" && !auth.recovery ? "current-password" : "new-password"}
        value={password} onChange={(e) => setPassword(e.target.value)}/></Field>}
    <ErrorText>{error}</ErrorText>
    <Button type="submit" variant="primary" disabled={busy}>{busy ? t("处理中…") :
      auth.recovery ? t("保存新密码") : { signin: t("登录并同步"), signup: t("创建账号"), recover: t("发送重设邮件") }[mode]}</Button>
  </form>;
}

function ProfileForm({ profile, latest, records, today, save, steps }: {
  profile: Profile; latest?: number; records: Row[]; today: string; steps: StepIndex; save: (profile: Profile) => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const en = language === "en";
  const savedDeficit = deficitGoal(profile);
  const [draft, setDraft] = useState(profile);
  const [deficitLower, setDeficitLower] = useState(String(savedDeficit.min));
  const [deficitUpper, setDeficitUpper] = useState(String(savedDeficit.max));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Profile | null>(null);
  const update = (change: Partial<Profile>) => setDraft((before) => ({ ...before, ...change }));
  const energy = energyEstimate({ ...draft, weight: latest ?? draft.weight });
  const macroWeight = latest ?? draft.weight;
  const macroWeightLabel = latest !== undefined ? (en ? "latest weigh-in" : "最新称重") : (en ? "profile weight" : "资料体重");
  const savedBudget = useMemo(() => calendarStats(records, profile, today, today, today, undefined, steps).days[0].target,
    [records, profile, today, steps]);
  const perKg = (grams: number) => macroWeight > 0 ? `${number.format(grams / macroWeight)} g/kg` : "—";
  const fatEnergyShare = savedBudget && savedBudget > 0 ? whole.format(draft.fat * 9 / savedBudget * 100) + "%" : null;
  const lower = Number(deficitLower);
  const upper = Number(deficitUpper);
  const weeklyGoal = deficitLower !== "" && deficitUpper !== "" && validDeficit(lower, upper)
    ? weeklyLossGoal({ min: lower, max: upper }) : null;
  const weeklyText = weeklyGoal ? `${weeklyGoal.min.toFixed(2)}–${weeklyGoal.max.toFixed(2)} kg/${en ? "week" : "周"}` : "—";
  const estimates = review && [profile, review].map((candidate) => calendarStats(records, candidate, today, today, today, undefined, steps).days[0]);
  const formatted = (range: { min: number; max: number } | null) => !range ? "—" :
    `${whole.format(range.min)}${range.min === range.max ? "" : `–${whole.format(range.max)}`} kcal`;
  async function persist(next: Profile) {
    setBusy(true);
    setError("");
    try { await save(next); setReview(null); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const min = Number(deficitLower);
    const max = Number(deficitUpper);
    if (!deficitLower || !deficitUpper || !validDeficit(min, max)) {
      setError(en ? "Enter a deficit range with the lower value first." : "请输入有效的缺口区间，下限应小于或等于上限。");
      return;
    }
    const pace = weeklyLossGoal({ min, max });
    const next = { ...draft, deficitLower: min, deficitUpper: max, paceMin: pace.min, paceMax: pace.max };
    const goalChanges = min !== savedDeficit.min || max !== savedDeficit.max ||
      (["age", "sex", "height", "weight", "protein", "fat"] as const).some((key) => profile[key] !== draft[key]);
    if (goalChanges) setReview(next);
    else await persist(next);
  }
  return <form className="dashboard-column" onSubmit={submit}>
    <section className="card padded form-stack">
      <CardHead title={t("个人资料")} icon="settings"/>
      <div className="form-grid">
        <Field label={t("年龄（岁）")}><input type="number" inputMode="numeric" min="18" max="120" value={draft.age ?? ""}
          placeholder={t("待填写")} onChange={(e) => update({ age: e.target.value ? Number(e.target.value) : null })}/></Field>
        <Field label={t("性别")}><select value={draft.sex} onChange={(e) => update({ sex: e.target.value as Profile["sex"] })}>
          <option value="male">{t("男")}</option><option value="female">{t("女")}</option>
        </select></Field>
        <Field label={t("身高（cm）")}><input type="number" inputMode="decimal" step="any" min="100" max="250" required value={draft.height || ""}
          onChange={(e) => update({ height: Number(e.target.value) })}/></Field>
        <Field label={t("初始体重（kg）")}><input type="number" inputMode="decimal" step="any" min="25" max="500" required value={draft.weight || ""}
          onChange={(e) => update({ weight: Number(e.target.value) })}/>
          {latest !== undefined && Math.abs(latest - draft.weight) >= .05 && <small className="fine">{en
            ? `Latest weigh-in ${number.format(latest)} kg. Daily energy uses the latest weigh-in.`
            : `最新称重 ${number.format(latest)} kg，每日热量按最新称重计算。`}</small>}</Field>
        <Field label={t("目标体重（kg）")}><input type="number" inputMode="decimal" step="any" min="25" max="500" required value={draft.goalWeight || ""}
          onChange={(e) => update({ goalWeight: Number(e.target.value) })}/></Field>
        <Field label={t("目标日期")}><input type="date" required value={draft.goalDay} onChange={(e) => update({ goalDay: e.target.value })}/></Field>
      </div>
      <details className="energy-breakdown">
        <summary>{en ? "Advanced · Metabolic estimates" : "高级 · 代谢估算参考"}</summary>
        <Field label={t("日常活动水平")}><select value={draft.level} onChange={(e) => update({ level: e.target.value as Profile["level"] })}>
          {Object.entries(ACTIVITY_LEVELS).map(([value, level]) => <option key={value} value={value}>{t(level.label)}</option>)}
        </select></Field>
        <div className="source-box">
          {energy ? <>
            <p>{t("基础代谢")} <strong>{whole.format(energy.bmr)}</strong> {t("kcal/日 · 日均消耗参考")} <strong>{whole.format(energy.tdee)}</strong> {t("kcal/日")}</p>
            <p>{t("Mifflin–St Jeor 初始估算")}{latest !== undefined ? t` · 使用最新实测 ${number.format(latest)} kg` : ""}{t("。长期调整参考体重趋势。")}</p>
          </> : <p>{t("填入年龄后，显示 Mifflin–St Jeor 的 BMR 和 TDEE 初始估算。")}</p>}
          <p>{en ? "Activity level is for the reference above. The overview uses a low-activity or calibrated baseline plus extra burn from completed workouts." :
            "活动水平用于上方日均参考。总览按低活动或已校准的日常消耗，加上已完成训练的额外消耗。"}</p>
        </div>
      </details>
    </section>
    <section className="card padded form-stack">
      <CardHead title={t("营养与减脂目标")} icon="bolt"/>
      <details className="energy-breakdown">
        <summary>{en ? "Smart food logging" : "智能饮食记录"}</summary>
        <label className="inline-actions"><input type="checkbox" checked={draft.smartFlexibleMeals !== false}
          onChange={(event) => update({ smartFlexibleMeals: event.target.checked })}/>{en ? "Recognize Flexible Meal intent" : "识别放纵餐意图"}</label>
        <label className="inline-actions"><input type="checkbox" checked={draft.flexibleAuto !== false} disabled={draft.smartFlexibleMeals === false}
          onChange={(event) => update({ flexibleAuto: event.target.checked })}/>{en ? "Automatically mark likely Flexible Meals" : "自动标记可能的放纵餐"}</label>
        <Field label={en ? "Optional meal threshold (kcal)" : "可选单餐热量阈值（kcal）"}>
          <input type="number" min="300" max="6000" step="1" value={draft.flexibleThresholdKcal ?? ""}
            placeholder={String(flexibleThresholdReference(records, today))}
            onChange={(event) => update({ flexibleThresholdKcal: event.target.value ? Number(event.target.value) : null })}/>
        </Field>
        <p className="fine">{en ? `Personal reference ${flexibleThresholdReference(records, today)} kcal. Context and usual portions also matter.` :
          `近期饮食参考 ${flexibleThresholdReference(records, today)} kcal。还会参考历史份量、全天热量与运动。`}</p>
        <label className="inline-actions"><input type="checkbox" checked={draft.smartFoodCompletion !== false}
          onChange={(event) => update({ smartFoodCompletion: event.target.checked })}/>{en ? "Infer completeness for past days" : "智能确认饮食记全"}</label>
        <p className="fine">{en ? "Smart completion is inferred after the day ends. Burn calibration uses manually confirmed days." :
          "智能确认在当天结束后推断完整性。消耗校准使用手动确认的日期。"}</p>
      </details>
      <div className="goal-fields" role="group" aria-labelledby="deficit-goal-heading">
        <h3 id="deficit-goal-heading">{en ? "Daily deficit goal" : "每日热量缺口目标"}</h3>
        <p className="fine">{en ? "The suggested intake uses this range and your estimated burn for the day." :
          "建议摄入按这一区间和当天估算消耗计算。"}</p>
        <div className="form-grid">
          <Field label={en ? "Lower limit (kcal)" : "缺口下限（kcal）"}><input type="number" inputMode="numeric" min="0"
            required value={deficitLower} onChange={(e) => setDeficitLower(e.target.value)}/></Field>
          <Field label={en ? "Upper limit (kcal)" : "缺口上限（kcal）"}><input type="number" inputMode="numeric" min="0"
            required value={deficitUpper} onChange={(e) => setDeficitUpper(e.target.value)}/></Field>
        </div>
        {weeklyGoal && <p className="fine">{en ? "Approximate weekly loss" : "对应每周减重参考"} <strong>{weeklyText}</strong></p>}
      </div>
      <div className="goal-fields" role="group" aria-labelledby="intake-goal-heading">
        <h3 id="intake-goal-heading">{en ? "Nutrition targets" : "宏量营养目标"}</h3>
        <p className="fine">{en ? "Carbs use the calories left after the protein and fat goals." : "碳水按建议热量扣除蛋白质和脂肪后计算。"}</p>
        <div className="form-grid">
          <Field label={t("蛋白质目标（g/天）")}><input type="number" inputMode="decimal" min="0" max="500" step="any" required value={draft.protein}
            onChange={(e) => update({ protein: Number(e.target.value) })}/>
            <small className="fine">{perKg(draft.protein)} · {macroWeightLabel} {macroWeight > 0 ? `${number.format(macroWeight)} kg` : "—"}</small></Field>
          <Field label={t("脂肪目标（g/天）")}><input type="number" inputMode="decimal" min="0" max="500" step="any" required value={draft.fat}
            onChange={(e) => update({ fat: Number(e.target.value) })}/>
            <small className="fine">{perKg(draft.fat)}{fatEnergyShare && (en ? ` · about ${fatEnergyShare} of today’s calorie budget` : ` · 约占今日摄入预算 ${fatEnergyShare}`)}</small></Field>
        </div>
      </div>
      <Field label={language === "en" ? "Sleep goal (hours, optional)" : "睡眠目标（小时，可选）"}>
        <input type="number" inputMode="decimal" min="4" max="14" step="0.25" placeholder={language === "en" ? "Default 7 hours" : "默认 7 小时"}
          value={draft.sleepGoalMinutes === undefined ? "" : draft.sleepGoalMinutes / 60}
          onChange={(e) => update({ sleepGoalMinutes: e.target.value ? Math.round(Number(e.target.value) * 60) : undefined })}/>
        {draft.sleepGoalMinutes === undefined && <small className="fine">{language === "en"
          ? "Left empty, sleep pages and tips use 7 hours."
          : "未填时按 7 小时计算，睡眠页和建议都用这个目标。"}</small>}
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button variant="primary" type="submit" icon="check" disabled={busy}>{busy ? t("正在保存…") : t("保存设置")}</Button>
    </section>
    {review && estimates && <Modal title={en ? "Review nutrition targets" : "确认营养目标调整"} close={() => { if (!busy) setReview(null); }} footer={
      <><Button type="button" disabled={busy} onClick={() => setReview(null)}>{t("取消")}</Button>
        <Button type="button" variant="primary" disabled={busy} onClick={() => persist(review)}>
          {busy ? t("正在保存…") : t("确认新目标")}</Button></>
    }>
      <dl className="energy-reference">
        <div><dt>{en ? "Suggested intake today" : "今日建议摄入"}</dt>
          <dd>{formatted(estimates[0].intakeRange)} → {formatted(estimates[1].intakeRange)}</dd></div>
        <div><dt>{en ? "Daily burn estimate" : "今日估算消耗"}</dt>
          <dd>{estimates[1].expenditure === null ? "—" : `${whole.format(estimates[1].expenditure)} kcal`}</dd></div>
        <div><dt>{en ? "New deficit goal" : "新缺口目标"}</dt><dd>{formatted(deficitGoal(review))}</dd></div>
        <div><dt>{en ? "Minimum suggested intake" : "最低建议摄入限制"}</dt><dd>{whole.format(intakeSafetyFloor(review))} kcal</dd></div>
        <div><dt>{t("蛋白质目标（g/天）")}</dt><dd>{number.format(review.protein)} g</dd></div>
      </dl>
      <p className="fine">{en ? "The intake range uses today's daily baseline plus extra burn from completed workouts, minus the deficit range." :
        "摄入范围按今日日常消耗加已完成训练的额外消耗，再减目标缺口计算。"}</p>
      {!estimates[1].intakeRange && <p className="fine">{en ? "No intake range is available with the current inputs." : "当前资料或目标条件无法给出建议摄入范围。"}</p>}
      <ErrorText>{error}</ErrorText>
    </Modal>}
  </form>;
}

export function SettingsPage({ profile, latest, today, auth, store, steps, providers, save, exportData, clearSamples, hasSamples,
  message, refreshSleep }: {
  profile: Profile; latest?: number; today: string; auth: ReturnType<typeof useCloudAuth>;
  store: ReturnType<typeof useTracker>; steps: StepIndex; providers: Providers; save: (profile: Profile) => Promise<void>;
  refreshSleep?: () => void; exportData: () => Promise<void>; clearSamples: () => Promise<void>; hasSamples: boolean; message: (text: string) => void;
}) {
  const { language, t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  async function act(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setFailure("");
    try { await action(); } catch (error) { setFailure((error as Error).message); }
    finally { setBusy(false); }
  }
  const describe = (row: Row | null | undefined) => {
    if (!row || !row.payload) return "已移除";
    if (row.kind === "food") {
      const food = row.payload as FoodLog;
      const total = foodTotals(food)?.total;
      return [t(food.name), portionText(food, language), food.day, t(MEAL_LABELS[food.meal]),
        total && `${whole.format(total.kcal)} kcal`,
        total && `${t("蛋白质")} ${number.format(total.protein)} g / ${t("碳水")} ${number.format(total.carbs)} g / ${t("脂肪")} ${number.format(total.fat)} g`]
        .filter(Boolean).join(" · ");
    }
    const data = row.payload as { name?: string; day?: string; kg?: number };
    const date = data.day ? compactDay(data.day, language, true) : null;
    return data.name ?? (date && data.kg ? `${date} · ${data.kg} kg` : date ?? t("个人设置或模板"));
  };
  return <div className="subpage-grid">
    <ProfileForm key={JSON.stringify(profile)} profile={profile} latest={latest} today={today} records={store.rows} steps={steps} save={save}/>
    <div className="dashboard-column">
      <section className="card padded form-stack">
        <CardHead title={t("账号与同步")} icon="cloud"/>
        {CLOUD_ENABLED ? <>
          {auth.session && !auth.recovery && <>
            <p className="user-email">{auth.session.user.email}</p>
            <p className="fine">{store.running ? t("正在同步…") : store.snapshot.pending.length ? t`${store.snapshot.pending.length} 条待同步` :
              store.snapshot.pulled ? t("已同步") : t("等待首次同步")}</p>
            <div className="inline-actions wrap">
              <Button onClick={() => store.sync()} disabled={store.running}>{t("立即同步")}</Button>
              <Button variant="quiet" onClick={() => act(auth.signOut)} disabled={busy}>{t("退出登录")}</Button>
            </div>
            <details className="guest-import">
              <summary>{t("导入此设备上的记录")}</summary>
              <p className="fine">{language === "en"
                ? "Adds records saved on this device before you signed in to your account. Records already in your account stay as they are."
                : "把登录前记在这台设备上的记录合并到账号里。账号里已有的记录不会被改动。"}</p>
              <Button variant="quiet" disabled={busy || !store.snapshot.pulled} onClick={() => act(async () => {
                const count = await store.importGuest();
                message(count ? t`已导入 ${count} 条本机记录。` : "没有新的本机记录可导入。");
              })}>{language === "en" ? "Import now" : "确认导入"}</Button>
            </details>
          </>}
          {auth.message && <p className="notice" role="status">{t(auth.message)}</p>}
          <AccountForm auth={auth}/>
        </> : <p className="muted">{t("当前记录保存在此设备。配置 Supabase 后可登录，在手机和电脑之间同步。")}</p>}
        <ErrorText>{store.problem || failure}</ErrorText>
        {Object.entries(store.snapshot.conflicts).map(([key, remote]) =>
          <div className="source-box" key={key}>
            <p>{t("两个设备修改了同一条记录")}</p>
            <p><strong>{t("此设备")}</strong> · {t(describe(store.rows.find((row) => `${row.kind}:${row.id}` === key)))}</p>
            <p><strong>{t("云端")}</strong> · {t(describe(remote))}</p>
            <div className="inline-actions wrap">
              <Button onClick={() => act(() => store.resolveConflict(key, true))}>{t("保留此设备版本")}</Button>
              <Button variant="quiet" onClick={() => act(() => store.resolveConflict(key, false))}>{t("采用云端版本")}</Button>
            </div>
          </div>)}
      </section>
      {auth.session && !auth.recovery && <SleepConnection key={auth.session.user.id} auth={auth}/>}
      <section className="card padded form-stack">
        <CardHead title={t("显示与数据")} icon="device"/>
        <Button icon="download" disabled={busy} onClick={() => act(exportData)}>{t("导出 CSV")}</Button>
        <BackupPanel key={auth.session?.user.id ?? "guest"} auth={auth} store={store} refreshSleep={refreshSleep}/>
        {hasSamples && <>
          <p className="fine">{t("示例仅用于体验。开始空白记录会移除示例，保留你已填写的数据。")}</p>
          <Button icon="check" disabled={busy} onClick={() => act(clearSamples)}>{t("移除示例，开始记录")}</Button>
        </>}
        <p className="fine">{t("记录日期以洛杉矶时间为准。")}</p>
      </section>
      <section className="card padded form-stack">
        <CardHead title={t("在线识别与安装")} icon="sparkle"/>
        <div className="capability-line"><span>{t("AI 文字解析")}</span><span>{providers.ai ? t("已启用") : t("本地解析可用")}</span></div>
        <div className="capability-line"><span>{t("AI 照片识别")}</span><span>{providers.vision ? t("已启用") : t("待配置")}</span></div>
        <div className="capability-line"><span>{t("在线 USDA")}</span><span>{providers.usda ? t("已启用") : t("本地食物库可用")}</span></div>
        {!providers.vision && <p className="fine">{language === "en" ? "Foods marked “Image estimate” come from outside imports and are not affected by this setting."
          : "饮食里标为「图片识别估算」的条目来自外部导入，不受这项设置影响。"}</p>}
        <p className="fine">{t("iPhone 用 Safari 打开，点「分享」，再选择「添加到主屏幕」。")}</p>
      </section>
    </div>
  </div>;
}
