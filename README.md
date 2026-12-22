# DayBaseline 2.0

DayBaseline is a personal health and fitness analytics platform. It brings nutrition, sleep, strength training, and weight together so a daily log can inform longer-term decisions.

[Live demo](https://hql7-luo.github.io/demos/daybaseline/) · [Portfolio case study](https://hql7-luo.github.io/projects/daybaseline.html) · [Deployment guide](docs/deployment.md)

![DayBaseline 2.0 overview with fictional nutrition, training and sleep data](https://hql7-luo.github.io/assets/projects/daybaseline/overview.webp)

## Reading the dashboard

The ring shows the remaining intake budget. The adjacent estimate compares the full day’s projected expenditure with intake logged so far. A larger deficit can exceed the configured range. Select a nutrient to inspect food sources, or select the energy summary for the live comparison and coverage. The seven-day and thirty-day estimates exclude the current partial day. Missing weigh-ins use dashed connections and never create measurements.

## Training rotation

A strength day and a completed muscle group are counted separately. Automatic classification starts with 40 minutes of eligible strength training across the day. A short session can qualify a muscle through sufficient working sets, exercise coverage, recorded effort and its recent history. Explicit training roles take precedence. A mixed workout never assigns its full duration to each tag. The calendar keeps all trained groups, while the rotation credits supported primary groups and picks the next unfinished one. The rules are diary conventions. Editing or deleting a workout replays the rotation without rewriting the log.

## Features

The Training page can open suggested workouts as editable local drafts. Food supports reusable meal combinations, previews of historical meals, and bilingual offline entry. The Calendar records optional dated health events as context for trends. Saved combinations and events are part of account sync and version 3 JSON backups.


| Area | What it does |
| --- | --- |
| Daily overview | See sleep, nutrition, weight and training in one view. Compare burn so far and projected full-day burn with logged intake. Browse earlier dates and see coverage in 7- and 30-day estimates. |
| Nutrition | Enter meals in natural language or by hand, review portions and nutrition, and reuse saved foods. A completed food log is optional and can support 14- or 30-day calibration in a personal journal. |
| Sleep | Browse duration, estimated stages, timing, and 7- and 30-day trends. An optional private deployment can import authorized Apple Health summaries through Muse. |
| Training | Log a session with its duration, intensity or pace. See estimated extra burn by workout, track strength sets across lb and kg, and review personal records, volume and frequency. |
| Progress | Review weight trends, compare the estimated loss pace with targets, and see a goal range when logging coverage supports it. |
| Settings | Export CSV or try the JSON backup and safe restore for editable local demo records. |
| Trends | Review logged nutrition against daily targets, sleep timing and measured recovery, weekly calorie balance beside weight, and activity duration by workout type. Optional waist and body fat readings use their recorded measurement source. |
| Health insights | Compare the records available for 1, 7, and 30 days. Explore a sample strength rotation and see how completed workouts and recovery shape suggestions. |

The public demo opens in English with fictional records. Work you enter in the demo stays in your browser. Use Settings to clear the sample records and try an empty journal. Calorie burn and sleep stages are estimates.

Workout energy combines the recorded duration and available measurements with [2024 Adult Compendium MET references](https://pacompendium.com/adult-compendium/) and [ACSM treadmill equations](https://bmjopensem.bmj.com/content/bmjosem/suppl/2021/06/08/7.2.e001106.DC1/bmjsem-2021-001106supp001_data_supplement.pdf). A device reading is saved as reference. A separately confirmed active-calorie correction can replace the estimate for that session.

Switch the health calendar between calories, workouts, sleep duration and weigh-ins across week, month and quarter views. On the Food page, next-meal ideas use logged intake, current targets and familiar foods. Review and edit portions before saving. Training includes a rest timer and compares matched strength sessions with available recovery data. The Progress page compares nutrition, workout, weight and sleep records across adjacent months.

On the Food page, tag any saved meal as a Flexible Meal. The expandable Flexible eating panel shows recent tags, Monday–Sunday calorie balance and rolling 7- and 30-day views. Tags sync with existing records and are included in JSON backups and CSV.

Smart food logging uses your notes, familiar portions, and training context to offer a Flexible Meal tag. Completed past days can be inferred from the saved food log. A manual override is available in Food, and both smart features can be turned off in Settings.

The Food page offers day, week and month views. Optional automatic Flexible Meal labels use meal context, comparable portions, recent workouts and an optional single-meal trigger. An orange ring indicates an automatic label, and a solid orange dot indicates a manual tag. A user correction stays with the meal and informs later suggestions.

Sleep trends show recorded stages, awake time and unclassified time over 7, 30 or 90 days. Findings use the personal sleep target and the last 7 nights against the preceding 23 when records are sufficient. Wearable stages are estimates used for trend tracking. See the [AASM position statement](https://aasm.org/consumer-sleep-technology-position-statement/) and [NIH sleep stages](https://www.nhlbi.nih.gov/health/sleep/stages-of-sleep).

## Run locally

Use Node.js 22 or later.

```sh
npm install
npm run dev
```

Open [localhost:3000](http://localhost:3000/) for the browser app. Run `npm run build:demo` to build the self-contained `demo.html`.

## Verify changes

```sh
npm run check
npm test
npm run build
```

App code lives in `src/`. The optional private Supabase deployment uses the migrations in `supabase/`. [.env.example](.env.example) documents configuration fields. Keep real deployment settings and connector credentials in their respective private environments.

[Deployment and maintenance](docs/deployment.md) · [Muse sleep integration](docs/sleep-sync.md) · [Food and workout API](docs/agent-api.md)

[Apple Health daily steps setup](docs/steps-sync.md)

Independent project by Haoqi Luo. I chose the question, checked the data and results, and decided the conclusions. AI coding tools helped with the implementation.
