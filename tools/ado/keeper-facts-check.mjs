#!/usr/bin/env node
// node tools/ado/keeper-facts-check.mjs <organizationUrl> <project> <keychain-service>
// Shows what Azure DevOps really answers for the calls the Brain keeper rests on. It creates one Issue (tagged
// `keeper-facts-check`), closes it, and reads; nothing else is changed.
//   K1 which states of the item's type are "closed" (category Completed), and their names
//   K2 whether a closed item has Microsoft.VSTS.Common.ClosedDate
//   K3 whether WIQL filters on ClosedDate to the minute, and can order by it
//   K4 whether WIQL can leave out an item by tag (as the keeper's three tags)
//   K5 what a completed pull request answers (status, closedDate, the merge commits)
//   K6 how a pull request shows on a work item (the relation), and the item ids a pull request gives
import { execFileSync } from 'node:child_process';

const [orgUrl, project, service] = process.argv.slice(2);
if (!orgUrl || !project || !service) {
  console.error(
    'Usage: node tools/ado/keeper-facts-check.mjs <organizationUrl> <project> <keychain-service>',
  );
  process.exit(64);
}
const pat = execFileSync(
  'security',
  ['find-generic-password', '-a', 'shellie', '-s', service, '-w'],
  { encoding: 'utf8' },
).trim();
const auth = `Basic ${Buffer.from(`:${pat}`).toString('base64')}`;
const p = encodeURIComponent(project);
const PATCH = 'application/json-patch+json';
const V = 'api-version=7.1';

const call = async (path, init = {}) => {
  const res = await fetch(`${orgUrl}${path}`, {
    ...init,
    headers: {
      authorization: auth,
      accept: 'application/json',
      ...init.headers,
    },
  });
  let text = await res.text();
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { unreadable: text.slice(0, 200) };
  }
  return { status: res.status, body };
};
const ok = async (path, init) => {
  const r = await call(path, init);
  if (r.status >= 300)
    throw new Error(
      `${r.status} ${path.split('?')[0]}: ${JSON.stringify(r.body).slice(0, 300)}`,
    );
  return r.body;
};
const wiql = (query, extra = '') =>
  call(`/${p}/_apis/wit/wiql?${V}${extra}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  });
const say = (k, v) =>
  console.log(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

const TYPE = 'Issue';
const states = await ok(`/${p}/_apis/wit/workitemtypes/${TYPE}/states?${V}`);
const closed = states.value
  .filter((s) => s.category === 'Completed')
  .map((s) => s.name);
say('K1 states', states.value.map((s) => `${s.name}=${s.category}`).join(', '));
if (closed.length === 0) throw new Error('No Completed state');

const made = await ok(`/${p}/_apis/wit/workitems/$${TYPE}?${V}`, {
  method: 'POST',
  headers: { 'content-type': PATCH },
  body: JSON.stringify([
    { op: 'add', path: '/fields/System.Title', value: 'keeper facts check' },
    { op: 'add', path: '/fields/System.Tags', value: 'keeper-facts-check' },
  ]),
});
const id = made.id;
try {
  const before = new Date(Date.now() - 60_000).toISOString();
  await ok(`/_apis/wit/workitems/${id}?${V}`, {
    method: 'PATCH',
    headers: { 'content-type': PATCH },
    body: JSON.stringify([
      { op: 'add', path: '/fields/System.State', value: closed[0] },
    ]),
  });
  const item = await ok(`/_apis/wit/workitems/${id}?$expand=relations&${V}`);
  say('K2 ClosedDate', item.fields['Microsoft.VSTS.Common.ClosedDate'] ?? null);
  say('K2 ChangedDate', item.fields['System.ChangedDate']);

  const after = new Date(Date.now() + 60_000).toISOString();
  const q = (cond) =>
    `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] = ${id} AND ${cond}`;
  for (const [name, cond] of [
    ['since a minute ago', `[Microsoft.VSTS.Common.ClosedDate] >= '${before}'`],
    [
      'since a minute from now',
      `[Microsoft.VSTS.Common.ClosedDate] >= '${after}'`,
    ],
  ]) {
    const r = await wiql(q(cond), '&timePrecision=true');
    say(
      `K3 ClosedDate ${name}`,
      r.status === 200
        ? r.body.workItems.map((w) => w.id)
        : `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`,
    );
  }
  const ordered = await wiql(
    `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [Microsoft.VSTS.Common.ClosedDate] >= '${before}' ORDER BY [Microsoft.VSTS.Common.ClosedDate] ASC`,
    '&timePrecision=true&$top=5',
  );
  say('K3 order by ClosedDate', ordered.status);
  const cat = await wiql(
    q(`[System.State] IN (${closed.map((s) => `'${s}'`).join(', ')})`),
  );
  say(
    'K3 state in closed names',
    cat.status === 200 ? cat.body.workItems.map((w) => w.id) : cat.status,
  );
  for (const [name, cond] of [
    ['a tag it has', `NOT [System.Tags] CONTAINS 'keeper-facts-check'`],
    ['a tag it has not', `NOT [System.Tags] CONTAINS 'brain-checked'`],
  ]) {
    const r = await wiql(q(cond));
    say(
      `K4 leaving out ${name}`,
      r.status === 200 ? r.body.workItems.map((w) => w.id) : r.status,
    );
  }
  say('K6 relations of the new item', item.relations ?? null);
} finally {
  await call(`/_apis/wit/workitems/${id}?${V}`, { method: 'DELETE' });
}

const repos = await ok(`/${p}/_apis/git/repositories?${V}`);
say(
  'K5 repos',
  repos.value.map((r) => r.name),
);
let seen = false;
for (const repo of repos.value) {
  const prs = await ok(
    `/${p}/_apis/git/repositories/${repo.id}/pullrequests?searchCriteria.status=completed&$top=3&${V}`,
  );
  for (const pr of prs.value) {
    seen = true;
    say(`K5 pull request ${pr.pullRequestId}`, {
      status: pr.status,
      mergeStatus: pr.mergeStatus,
      closedDate: pr.closedDate,
      source: pr.lastMergeSourceCommit?.commitId?.slice(0, 8) ?? null,
      target: pr.lastMergeTargetCommit?.commitId?.slice(0, 8) ?? null,
      merge: pr.lastMergeCommit?.commitId?.slice(0, 8) ?? null,
      targetRef: pr.targetRefName,
    });
    const items = await ok(
      `/${p}/_apis/git/repositories/${repo.id}/pullRequests/${pr.pullRequestId}/workitems?${V}`,
    );
    say(
      `K6 items of pull request ${pr.pullRequestId}`,
      items.value.map((w) => w.id),
    );
    const first = items.value[0];
    if (first) {
      const linked = await ok(
        `/_apis/wit/workitems/${first.id}?$expand=relations&${V}`,
      );
      say(
        `K6 relations on item ${first.id}`,
        (linked.relations ?? []).map((r) => ({
          rel: r.rel,
          name: r.attributes?.name,
          url: r.url,
        })),
      );
    }
  }
}
if (!seen) say('K5', 'no completed pull request in the project');
