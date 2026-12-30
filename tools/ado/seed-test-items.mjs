#!/usr/bin/env node
// node tools/ado/seed-test-items.mjs <organizationUrl> <project> <keychain-service>
// Creates three Issues, one Task and one child Task (under the first Issue, with remaining work) in the
// project's current sprint. Idempotent: skips titles that already exist.
import { connect } from './client.mjs';

const { ok, orgUrl, p } = connect();
const iterations = await ok(
  `/${p}/_apis/work/teamsettings/iterations?$timeframe=current&api-version=7.1`,
);
const sprint = iterations.value?.[0]?.path ?? null;
const wanted = [
  ['Issue', 'Checkout: allow saving a delivery address'],
  ['Issue', 'Show estimated delivery date on product page'],
  ['Issue', "Coupon field ignores O'Brien style names"],
  ['Task', 'Upgrade payment SDK to v5'],
  // A child, so the sprint page shows nesting: [type, title, parent title, remaining work].
  [
    'Task',
    'Store the address on the customer profile',
    'Checkout: allow saving a delivery address',
    3,
  ],
];
const existing = await ok(`/${p}/_apis/wit/wiql?api-version=7.1`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    query:
      'SELECT [System.Title] FROM WorkItems WHERE [System.TeamProject] = @project',
  }),
});
const ids = (existing.workItems ?? []).map((w) => w.id);
const titles = new Map();
if (ids.length) {
  const got = await ok(
    `/_apis/wit/workitems?ids=${ids.slice(0, 200).join(',')}&fields=System.Title&api-version=7.1`,
  );
  for (const w of got.value ?? []) titles.set(w.fields['System.Title'], w);
}
for (const [type, title, parentTitle, remaining] of wanted) {
  if (titles.has(title)) {
    console.log(`skip  ${type}: ${title}`);
    continue;
  }
  const ops = [{ op: 'add', path: '/fields/System.Title', value: title }];
  if (sprint)
    ops.push({
      op: 'add',
      path: '/fields/System.IterationPath',
      value: sprint,
    });
  const parent = parentTitle ? titles.get(parentTitle) : null;
  if (parent)
    ops.push({
      op: 'add',
      path: '/relations/-',
      value: {
        rel: 'System.LinkTypes.Hierarchy-Reverse',
        url: `${orgUrl}/_apis/wit/workItems/${parent.id}`,
      },
    });
  if (remaining !== undefined)
    ops.push({
      op: 'add',
      path: '/fields/Microsoft.VSTS.Scheduling.RemainingWork',
      value: remaining,
    });
  const created = await ok(
    `/${p}/_apis/wit/workitems/$${encodeURIComponent(type)}?api-version=7.1`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json-patch+json' },
      body: JSON.stringify(ops),
    },
  );
  titles.set(title, created);
  console.log(`made  ${type} ${created.id}: ${title}`);
}
