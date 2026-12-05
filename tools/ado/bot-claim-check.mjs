#!/usr/bin/env node
// node tools/ado/bot-claim-check.mjs <organizationUrl> <project> <keychain-service>
// Shows what Azure DevOps really does with the calls a bot's claim rests on, on two work items it
// creates and closes again (tagged `bot-claim-check`):
//   F1 two json-patches with the same `test /rev` at once: exactly one may win; how the loser is told
//   F2 whether a comment moves the item's revision
//   F3 whether WIQL can leave out items by tag
//   F4 whether WIQL filters on creation time to the minute
//   F5 how the last tag comes off: `add` with an empty value, or `replace`
//   F6 whether `add` on the tags replaces them or only adds to them
// Exits 0 only when F1 had exactly one winner.
import { execFileSync } from 'node:child_process';

const [orgUrl, project, service] = process.argv.slice(2);
if (!orgUrl || !project || !service) {
  console.error(
    'Usage: node tools/ado/bot-claim-check.mjs <organizationUrl> <project> <keychain-service>',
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

/** The status and parsed body of a call; never throws on an HTTP error. */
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
const patch = (id, ops) =>
  call(`/_apis/wit/workitems/${id}?api-version=7.1`, {
    method: 'PATCH',
    headers: { 'content-type': PATCH },
    body: JSON.stringify(ops),
  });
const create = (title, tags) =>
  ok(`/${p}/_apis/wit/workitems/$Issue?api-version=7.1`, {
    method: 'POST',
    headers: { 'content-type': PATCH },
    body: JSON.stringify([
      { op: 'add', path: '/fields/System.Title', value: title },
      ...(tags
        ? [{ op: 'add', path: '/fields/System.Tags', value: tags }]
        : []),
    ]),
  });
const read = (id) => ok(`/_apis/wit/workitems/${id}?api-version=7.1`);
const wiql = async (query, precise = false) => {
  const r = await call(
    `/${p}/_apis/wit/wiql?${precise ? 'timePrecision=true&' : ''}api-version=7.1`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    },
  );
  return r.status === 200
    ? (r.body.workItems ?? []).map((w) => w.id)
    : `refused: ${r.status} ${String(r.body.message ?? '').slice(0, 200)}`;
};
const tagsOps = (rev, tags) => [
  { op: 'test', path: '/rev', value: rev },
  { op: 'add', path: '/fields/System.Tags', value: tags },
];

const stamp = new Date().toISOString();
const a = await create(`Bot claim check ${stamp}`);
console.log(`Created #${a.id}, rev ${a.rev}`);

// F1
const race = await Promise.all([
  patch(a.id, tagsOps(a.rev, 'triaging')),
  patch(a.id, tagsOps(a.rev, 'triaging')),
]);
const winners = race.filter((r) => r.status === 200).length;
console.log(`F1 statuses: ${race.map((r) => r.status).join(', ')}`);
for (const r of race.filter((x) => x.status !== 200))
  console.log(
    `F1 loser: ${JSON.stringify({ message: r.body.message, typeKey: r.body.typeKey, typeName: r.body.typeName })}`,
  );
// A late patch against the old revision, with nothing racing.
const late = await patch(a.id, tagsOps(a.rev, 'triaging'));
console.log(
  `F1 late patch on an old rev: ${late.status} ${JSON.stringify({ message: late.body.message, typeKey: late.body.typeKey })}`,
);

// F2
const before = (await read(a.id)).rev;
await ok(
  `/${p}/_apis/wit/workItems/${a.id}/comments?format=markdown&api-version=7.1-preview.4`,
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Bot claim check: a comment.' }),
  },
);
const after = (await read(a.id)).rev;
console.log(`F2 rev before the comment ${before}, after ${after}`);

// F3
const done = await patch(a.id, tagsOps(after, 'triaged; size-s; risk-low'));
console.log(
  `Tags after the comment, with the rev read after it: ${done.status}`,
);
const b = await create(`Bot claim check ${stamp} (other)`, 'not-triaged-yet');
const ids = `[System.Id] IN (${a.id}, ${b.id})`;
console.log(
  `F3 NOT [System.Tags] CONTAINS 'triaged' (want only ${b.id}): ${JSON.stringify(await wiql(`SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${ids} AND NOT [System.Tags] CONTAINS 'triaged'`))}`,
);
console.log(
  `F3 [System.Tags] NOT CONTAINS 'triaged': ${JSON.stringify(await wiql(`SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${ids} AND [System.Tags] NOT CONTAINS 'triaged'`))}`,
);
console.log(
  `F3 [System.Tags] CONTAINS 'triaged' (want only ${a.id}): ${JSON.stringify(await wiql(`SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${ids} AND [System.Tags] CONTAINS 'triaged'`))}`,
);

// F4
const created = new Date((await read(a.id)).fields['System.CreatedDate']);
const at = (ms) => new Date(created.getTime() + ms).toISOString();
const since = (iso) =>
  `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] = ${a.id} AND [System.CreatedDate] >= '${iso}'`;
console.log(
  `F4 created ${created.toISOString()}; since a minute before (want ${a.id}): ${JSON.stringify(await wiql(since(at(-60000)), true))}; since a minute after (want none): ${JSON.stringify(await wiql(since(at(60000)), true))}`,
);
console.log(
  `F4 without timePrecision: ${JSON.stringify(await wiql(since(at(-60000))))}`,
);

// F5
const c = await create(`Bot claim check ${stamp} (last tag)`, 'triaging');
const emptied = await patch(c.id, tagsOps(c.rev, ''));
const afterAdd = await read(c.id);
const replaced = await patch(c.id, [
  { op: 'test', path: '/rev', value: afterAdd.rev },
  { op: 'replace', path: '/fields/System.Tags', value: '' },
]);
console.log(
  `F5 add '' answered ${emptied.status}, tags then: ${JSON.stringify(afterAdd.fields['System.Tags'] ?? '')} (rev ${c.rev} -> ${afterAdd.rev}); replace '' answered ${replaced.status}, tags then: ${JSON.stringify((await read(c.id)).fields['System.Tags'] ?? '')}`,
);

// F6
const d = await create(
  `Bot claim check ${stamp} (tags replaced)`,
  'keep; triaging',
);
const added = await patch(d.id, tagsOps(d.rev, 'keep; triaged'));
const afterAdded = await read(d.id);
const swapped = await patch(d.id, [
  { op: 'test', path: '/rev', value: afterAdded.rev },
  { op: 'replace', path: '/fields/System.Tags', value: 'keep; triaged' },
]);
console.log(
  `F6 add 'keep; triaged' over 'keep; triaging' answered ${added.status}, tags then: ${JSON.stringify(afterAdded.fields['System.Tags'] ?? '')}; replace answered ${swapped.status}, tags then: ${JSON.stringify((await read(d.id)).fields['System.Tags'] ?? '')}`,
);

// Leave nothing a bot would pick up.
for (const id of [a.id, b.id, c.id, d.id]) {
  const item = await read(id);
  const r = await patch(id, [
    { op: 'add', path: '/fields/System.State', value: 'Done' },
    {
      op: 'add',
      path: '/fields/System.Tags',
      value: `${item.fields['System.Tags'] ?? ''}; bot-claim-check`,
    },
  ]);
  console.log(`Closed #${id}: ${r.status}`);
}
console.log(winners === 1 ? 'One winner.' : `${winners} winners: NOT SAFE`);
process.exit(winners === 1 ? 0 : 1);
