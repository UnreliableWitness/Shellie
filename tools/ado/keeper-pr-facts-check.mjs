#!/usr/bin/env node
// node tools/ado/keeper-pr-facts-check.mjs <organizationUrl> <project> <keychain-service>
// Shows what Azure DevOps really answers about a merged pull request that is linked to a work item: the facts the
// Brain keeper rests on. It makes two throwaway branches (`keeper-facts-base-*`, `keeper-facts-head-*`), one Issue
// tagged `keeper-facts-check`, and a pull request between the two branches, and completes it. The default branch
// is never touched. It removes nothing: the branches and the item stay until someone takes them away.
//   K5 what a pull request answers before and after it is completed (status, closedDate, the merge commits)
//   K6 how the pull request shows on the work item (the relation), and whether completing it closes the item
import { execFileSync } from 'node:child_process';

const [orgUrl, project, service] = process.argv.slice(2);
if (!orgUrl || !project || !service) {
  console.error(
    'Usage: node tools/ado/keeper-pr-facts-check.mjs <organizationUrl> <project> <keychain-service>',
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
const V = 'api-version=7.1';

const ok = async (path, init = {}) => {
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
  if (res.status >= 300)
    throw new Error(
      `${res.status} ${path.split('?')[0]}: ${text.slice(0, 300)}`,
    );
  return JSON.parse(text);
};
const json = (method, body, type = 'application/json') => ({
  method,
  headers: { 'content-type': type },
  body: JSON.stringify(body),
});
const say = (k, v) =>
  console.log(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const repos = await ok(`/${p}/_apis/git/repositories?${V}`);
const repo = repos.value[0];
if (!repo) throw new Error('The project has no repository');
const api = `/${p}/_apis/git/repositories/${repo.id}`;
const ZERO = '0'.repeat(40);
const stamp = Date.now().toString(36);
const base = `refs/heads/keeper-facts-base-${stamp}`;
const head = `refs/heads/keeper-facts-head-${stamp}`;
const tip = (
  await ok(
    `${api}/refs?filter=${repo.defaultBranch.replace('refs/', '')}&${V}`,
  )
).value[0].objectId;

const item = await ok(
  `/${p}/_apis/wit/workitems/$Issue?${V}`,
  json(
    'POST',
    [
      {
        op: 'add',
        path: '/fields/System.Title',
        value: 'keeper facts check: linked',
      },
      { op: 'add', path: '/fields/System.Tags', value: 'keeper-facts-check' },
    ],
    'application/json-patch+json',
  ),
);
await ok(
  `${api}/refs?${V}`,
  json('POST', [{ name: base, oldObjectId: ZERO, newObjectId: tip }]),
);
const push = await ok(
  `${api}/pushes?${V}`,
  json('POST', {
    refUpdates: [{ name: head, oldObjectId: tip }],
    commits: [
      {
        comment: 'keeper facts check',
        changes: [
          {
            changeType: 'add',
            item: { path: `/keeper-facts-${stamp}.txt` },
            newContent: { content: 'one line\n', contentType: 'rawtext' },
          },
        ],
      },
    ],
  }),
);
const headTip = push.refUpdates[0].newObjectId;
const pr = await ok(
  `${api}/pullrequests?${V}`,
  json('POST', {
    sourceRefName: head,
    targetRefName: base,
    title: 'keeper facts check',
    description: 'Made and completed by tools/ado/keeper-pr-facts-check.mjs.',
    workItemRefs: [{ id: String(item.id) }],
  }),
);
const read = () => ok(`${api}/pullrequests/${pr.pullRequestId}?${V}`);
const show = (label, x) =>
  say(label, {
    status: x.status,
    mergeStatus: x.mergeStatus,
    closedDate: x.closedDate ?? null,
    source: x.lastMergeSourceCommit?.commitId?.slice(0, 8) ?? null,
    target: x.lastMergeTargetCommit?.commitId?.slice(0, 8) ?? null,
    merge: x.lastMergeCommit?.commitId?.slice(0, 8) ?? null,
    headTip: headTip.slice(0, 8),
    baseTip: tip.slice(0, 8),
  });
// The merge check runs after creation: completing waits for it.
for (let i = 0; i < 30 && (await read()).mergeStatus !== 'succeeded'; i += 1)
  await pause(1000);
show('K5 active', await read());
await ok(
  `${api}/pullrequests/${pr.pullRequestId}?${V}`,
  json('PATCH', {
    status: 'completed',
    lastMergeSourceCommit: { commitId: headTip },
    completionOptions: { deleteSourceBranch: false, mergeStrategy: 'squash' },
  }),
);
for (let i = 0; i < 30 && (await read()).status !== 'completed'; i += 1)
  await pause(1000);
show('K5 completed (squash)', await read());

const linked = await ok(
  `/_apis/wit/workitems/${item.id}?$expand=relations&${V}`,
);
say(
  'K6 relations on the linked item',
  (linked.relations ?? []).map((r) => ({
    rel: r.rel,
    name: r.attributes?.name,
    url: r.url,
  })),
);
say('K6 ids', {
  project: repo.project.id,
  repo: repo.id,
  pr: pr.pullRequestId,
  item: item.id,
});
say('K6 item state after the merge', linked.fields['System.State']);
const items = await ok(
  `${api}/pullRequests/${pr.pullRequestId}/workitems?${V}`,
);
say(
  'K6 items the pull request gives',
  items.value.map((w) => w.id),
);
say('left behind', { branches: [base, head], item: item.id });
