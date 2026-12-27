// One read-only agent run that ends in issues: what the nightly and the weekly agent share.
import { canRunAgent, recordPause, recordRun } from './activity.mjs';
import { budgetFor } from './activityStore.mjs';
import { planIssues, validateNightly } from './nightly-io.mjs';

/**
 * @param {{ gh: any, runAgent: (prompt: string) => Promise<any>, config: any, store: any, acc: { own: any },
 *   known: any[], live: boolean, now: Date, summary: (l: string) => void, source: any, prompt: string,
 *   context: string, max: number }} o
 *   `acc.own`: the poller's activity block, replaced as runs and pauses are counted; `known` grows with what is opened
 * @returns {Promise<'done' | 'skipped' | 'failed' | 'limited'>}
 */
export async function issuePass({
  gh,
  runAgent,
  config,
  store,
  acc,
  known,
  live,
  now,
  summary,
  source,
  prompt,
  context,
  max,
}) {
  const can = canRunAgent(
    budgetFor(store, acc.own),
    now,
    config.maxAgentRunsPerDay,
  );
  if (!can.ok) {
    summary(`${source}: no run (${can.reason}).`);
    return 'skipped';
  }
  acc.own = recordRun(acc.own, now);
  const r = await runAgent(prompt);
  if (r.limited) {
    acc.own = recordPause(acc.own, now, config.pauseMinutes);
    summary(
      `${source}: usage limit; agents paused until ${acc.own.pausedUntil}`,
    );
    return 'limited';
  }
  if (!r.ok) {
    summary(`${source}: the agent failed: ${r.error}`);
    return 'failed';
  }
  const v = validateNightly(r.output, max);
  if (!v.ok) {
    summary(`${source}: invalid answer (${v.error}), nothing filed`);
    return 'failed';
  }
  summary(
    `${source}: ${v.value.summary.replace(/\s+/g, ' ')} (${r.tokens.toLocaleString('en')} tokens)`,
  );
  const plan = planIssues(v.value.issues, {
    source,
    known,
    max,
    now,
    context,
  });
  for (const s of plan.skipped)
    summary(`${source}: not filed \`${s.signature}\` (${s.why})`);
  for (const i of plan.file) {
    if (!live) {
      summary(`${source}: would open "${i.title}" \`${i.signature}\``);
      continue;
    }
    try {
      const created = await gh.createIssue(i.title, i.body, i.labels);
      known.push({
        number: created.number,
        state: 'open',
        title: i.title,
        source,
        signature: i.signature,
        closedAt: null,
      });
      summary(`${source}: opened #${created.number} "${i.title}"`);
    } catch (e) {
      summary(`${source}: opening "${i.title}" failed: ${e.message}`);
    }
  }
  return 'done';
}
