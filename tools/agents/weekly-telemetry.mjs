// The weekly agent's telemetry (docs/superpowers/specs/2026-12-27-agents-improve-themselves-design.md): what creeps
// up over weeks, which the nightly run's day against 13 days cannot see, and how the app is used. Aggregates only.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  appIdFrom,
  azureQuery,
  collectTelemetry,
  OS,
  SLEEP_MS,
} from './nightly-telemetry.mjs';

const PRELUDE =
  'let week = (t: datetime) { toint((now() - t) / 7d) };\nlet recent = ago(28d);\n';
const WINDOW =
  'the 56 days before generatedAt; week 0 = the last 7 days, week 1 = the 7 before that, and so on; in usage, last28 = the last 28 days and before = the 28 before those';

export const PERFORMANCE_QUERIES = [
  {
    name: 'weight',
    about:
      'sessions and versions per week, to weigh the other numbers: a week with few sessions proves little',
    kql: `customEvents | summarize sessions = dcount(session_Id), versions = dcount(application_Version) by week = week(timestamp)
| order by week asc`,
  },
  {
    name: 'operations-by-week',
    about:
      'the 25 ipc.ms, git.ms and git.wait.ms operations (git.wait.ms: a git call waiting for its turn, which git.ms does not hold) that took most time in all: calls, mean ms and total seconds per week (10-minute buckets that held a sleep are left out)',
    kql: `let ops = customMetrics | where name in ("ipc.ms", "git.ms", "git.wait.ms") and valueMax <= ${SLEEP_MS}
| extend op = tostring(customDimensions.op), week = week(timestamp);
let top25 = ops | summarize total = sum(valueSum) by name, op | top 25 by total | project name, op;
ops | join kind=inner top25 on name, op
| summarize calls = sum(valueCount), ms = sum(valueSum) by name, op, week
| extend meanMs = round(ms / calls), totalS = round(ms / 1000)
| order by name asc, op asc, week asc
| summarize weeks = make_list(week), calls = make_list(calls), meanMs = make_list(meanMs), totalS = make_list(totalS) by name, op`,
  },
  {
    name: 'startup-by-week',
    about:
      'app.started per week and OS: ready and visible (ms), median and p95',
    kql: `customEvents | where name == "app.started"
| extend ready = todouble(customMeasurements.readyMs), visible = todouble(customMeasurements.visibleMs), ${OS}
| summarize n = count(), readyP50 = percentile(ready, 50), readyP95 = percentile(ready, 95),
    visibleP50 = percentile(visible, 50), visibleP95 = percentile(visible, 95) by os, week = week(timestamp)
| order by os asc, week asc`,
  },
  {
    name: 'memory-and-stalls-by-week',
    about:
      'app.health (every 10 min) per week and OS: memory (MB), and the share of reports with a main-process stall of 1 s or more',
    kql: `customEvents | where name == "app.health"
| extend maxMs = todouble(customMeasurements.loopDelayMaxMs), mem = todouble(customMeasurements.appMemoryMb),
    rss = todouble(customMeasurements.mainRssMb), ${OS}
| summarize reports = count(), sessions = dcount(session_Id), appMemoryP50 = percentile(mem, 50), appMemoryP95 = percentile(mem, 95),
    mainRssP95 = percentile(rss, 95), stallPercent = 100.0 * countif(maxMs between (1000 .. ${SLEEP_MS})) / count()
    by os, week = week(timestamp)
| order by os asc, week asc`,
  },
  {
    name: 'setup-steps-by-week',
    about: 'setup.step.* per week: runs, median and p95 (ms)',
    kql: `customMetrics | where name startswith "setup.step."
| summarize n = count(), p50 = percentile(value, 50), p95 = percentile(value, 95) by name, week = week(timestamp)
| order by name asc, week asc`,
  },
  {
    name: 'long-tasks-by-week',
    about:
      'renderer.longTasks per week: tasks over 200 ms per 100 reports and the longest (ms)',
    kql: `customEvents | where name == "renderer.longTasks"
| summarize reports = count(), over200 = sum(todouble(customMeasurements.over200)), worstMs = max(todouble(customMeasurements.maxMs))
    by week = week(timestamp)
| extend per100Reports = 100.0 * over200 / reports
| order by week asc`,
  },
];

export const PRODUCT_QUERIES = [
  {
    name: 'screens',
    about: 'page views per screen: sessions that opened it and views',
    kql: `pageViews | summarize last28 = countif(timestamp > recent), sessionsLast28 = dcountif(session_Id, timestamp > recent),
    before = countif(timestamp <= recent), sessionsBefore = dcountif(session_Id, timestamp <= recent) by name
| order by sessionsLast28 desc | take 60`,
  },
  {
    name: 'events',
    about:
      'every usage event that was sent, with sessions; an event of docs/telemetry.md that is missing here was not sent in 56 days',
    kql: `customEvents | summarize last28 = countif(timestamp > recent), sessionsLast28 = dcountif(session_Id, timestamp > recent),
    before = countif(timestamp <= recent), sessionsBefore = dcountif(session_Id, timestamp <= recent), lastSeen = max(timestamp) by name
| order by sessionsLast28 desc | take 250`,
  },
  {
    name: 'actions',
    about:
      'what was pressed on Home, the brain, the line and Overview, by action',
    kql: `customEvents | where name in ("home.clicked", "brain.screen.action", "line.stage", "project.fact")
| extend what = coalesce(tostring(customDimensions.action), tostring(customDimensions.band), tostring(customDimensions.stage), tostring(customDimensions.fact))
| summarize last28 = countif(timestamp > recent), sessionsLast28 = dcountif(session_Id, timestamp > recent), before = countif(timestamp <= recent) by name, what
| order by name asc, last28 desc | take 80`,
  },
  {
    name: 'first-seen',
    about:
      'per event, the first version that sent it, to tell a new feature from one nobody uses',
    kql: `customEvents | summarize arg_min(timestamp, application_Version) by name | project name, firstVersion = application_Version, firstSeen = timestamp
| where firstSeen > ago(42d) | order by firstSeen desc | take 80`,
  },
];

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const appId = appIdFrom(process.env.APPINSIGHTS_CONNECTION_STRING);
  const out = process.argv[2];
  if (!appId || !out) {
    console.error(
      'usage: APPINSIGHTS_CONNECTION_STRING=… node tools/agents/weekly-telemetry.mjs <out.json>',
    );
    process.exit(2);
  }
  const query = azureQuery(appId, 'P56D');
  const collect = (list) =>
    collectTelemetry({
      query,
      now: new Date(),
      list,
      prelude: PRELUDE,
      window: WINDOW,
    });
  const [performance, product] = await Promise.all([
    collect(PERFORMANCE_QUERIES),
    collect(PRODUCT_QUERIES),
  ]);
  writeFileSync(out, JSON.stringify({ performance, product }, null, 1));
  for (const q of [...performance.queries, ...product.queries])
    console.log(
      `${q.name}: ${q.error ? `failed (${q.error})` : `${q.rows.length} rows`}`,
    );
}
