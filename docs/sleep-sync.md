# DayBaseline sleep sync with Muse

The private deployment imports nightly Apple Health summaries and Muse reports. The public demo uses synthetic data and works without an account. Food budgets and training logs continue to follow the user's settings and records.

For an active integration, keep using the existing connector credential and scheduled reports. The setup below is for a new connection.

## Connect a private account

1. In the existing Supabase project, apply `supabase/sleep.sql` after `schema.sql` and `agent.sql`.
2. Deploy the app with its current account settings and `FITNESS_AGENT_ENABLED=1`.
3. In the signed-in app, open Settings and create a Muse sleep sync key. Paste it into Muse’s secure credential prompt. Treat the key like a password. It expires after 180 days and can be revoked in Settings.
4. Add a separate Muse connector using `public/sleep-sync.openapi.json`. Set the server to the private site origin. Keep the existing food connector and weekly Muse chat report in place.

## Send sleep and reports

POST JSON to `/api/v1/sleep-sync` with the sleep Bearer key. Begin with an empty batch to verify credentials. Read up to the last 30 wake dates for the first import. For a daily run, recheck three wake dates with a single batch. Widen the batch if the cadence falls to every two or three days or weekly.

Send one main sleep window per wake date in Pacific Time. Put sleep duration excluding awakenings in `asleep_minutes`. Keep an unknown stage blank and omit a night with no sample. Resting heart rate is in bpm. HRV is in milliseconds. Only include these values if Apple Health provides a reliable sample for that date.

Set `observed_at` once per snapshot, using the date and time the data was read. Reuse it on a network retry. A newer read can update the same wake date. A repeated or older read leaves the current version in place. A missing night does not delete a recorded night.

A daily report uses the sleep wake date. A weekly report uses the date it was written. When the existing Muse chat report can be accessed from the sync task, send its summary and suggestion. Otherwise send a separately generated summary of the same date range. Give the actual number of covered nights and a 30-day trend only when the data supports it. Keep suggestions practical and use sleep stage estimates for tracking. No other logs are sent to Muse by the sleep integration.

The sleep page shows the latest site receipt, the latest source read and the latest covered wake date. An older backfill can update the receipt time while the latest wake date stays the same.


## DayBaseline daily sleep score

The daily score summarizes recorded sleep and personal trends. The weights and cutoffs are DayBaseline product rules. The score is intended for personal reference, and cannot be used for diagnosis or substituted for a source-provided score.

| Component | Points | Evidence used |
| --- | ---: | --- |
| Duration | 40 | Measured main sleep against the personal goal, with a 10-minute allowance. Nonoverlapping naps and catch-up sleep earn half their minutes, up to 60 minutes of credit. |
| Continuity and efficiency | 25 | Actual time-in-bed efficiency or recorded awake time. When both are available, their contributions are averaged. Gaps between sleep sessions are excluded. |
| Regularity | 20 | Sleep onset and wake times against medians from at least 7 prior nights in the last 30 days. Times are compared across midnight with a 30–60 minute tolerance. |
| Sleep stages | 15 | Core, deep, and REM relative to the personal baseline. Each stage can deduct up to 2 points when minutes and share both remain lower over several nights. A single low estimate does not deduct points. |

The score divides earned points by the available component weights. It is shown only with a known main sleep duration and at least 65% coverage. Ratings are good at 85 or higher, fair from 70 to 84, and low below 70. Compare scores alongside their coverage. Resting heart rate and HRV remain separate recovery signals. The current Apple Health import carries sleep measurements and stages, with no source-provided score field.

References: [AASM/SRS adult sleep duration consensus](https://pmc.ncbi.nlm.nih.gov/articles/PMC4434546/), [NIH healthy sleep habits](https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits), [AASM consumer sleep technology statement](https://pmc.ncbi.nlm.nih.gov/articles/PMC5940440/), [consumer wearable stage validation against polysomnography](https://pmc.ncbi.nlm.nih.gov/articles/PMC11511193/).
