#!/usr/bin/env node
// node tools/ado/comment-moves-item-check.mjs <organizationUrl> <project> <keychain-service>
// Shows whether a comment on a work item moves its System.ChangedDate (and its revision), on an Issue it creates and
// closes again (tagged `comment-moves-item-check`). A bot that remembers an item as not for it until the item
// changes would miss an answer in a comment if it did not.
// Exits 0 only when the comment moved System.ChangedDate.
import { connect } from './client.mjs';

const { ok, p } = connect();
const PATCH = 'application/json-patch+json';

const read = (id) => ok(`/_apis/wit/workitems/${id}?api-version=7.1`);
const show = (item) =>
  `ChangedDate ${item.fields['System.ChangedDate']}, rev ${item.rev}`;

const { id } = await ok(`/${p}/_apis/wit/workitems/$Issue?api-version=7.1`, {
  method: 'POST',
  headers: { 'content-type': PATCH },
  body: JSON.stringify([
    {
      op: 'add',
      path: '/fields/System.Title',
      value: `Comment moves item check ${new Date().toISOString()}`,
    },
  ]),
});
console.log(`Created #${id}`);
let moved = false;
try {
  const before = await read(id);
  console.log(`Before the comment: ${show(before)}`);
  await ok(
    `/${p}/_apis/wit/workItems/${id}/comments?format=markdown&api-version=7.1-preview.4`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Comment moves item check: a comment.' }),
    },
  );
  const after = await read(id);
  console.log(`After the comment: ${show(after)}`);
  moved =
    Date.parse(after.fields['System.ChangedDate']) >
    Date.parse(before.fields['System.ChangedDate']);
} finally {
  // Also after a failed step: leave nothing a bot would pick up.
  await ok(`/_apis/wit/workitems/${id}?api-version=7.1`, {
    method: 'PATCH',
    headers: { 'content-type': PATCH },
    body: JSON.stringify([
      { op: 'add', path: '/fields/System.State', value: 'Done' },
      {
        op: 'add',
        path: '/fields/System.Tags',
        value: 'comment-moves-item-check',
      },
    ]),
  });
  console.log(`Closed #${id}`);
}
console.log(
  moved
    ? 'A comment moves the item.'
    : 'A comment does NOT move System.ChangedDate.',
);
process.exit(moved ? 0 : 1);
