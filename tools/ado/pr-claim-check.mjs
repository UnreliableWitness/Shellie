#!/usr/bin/env node
// node tools/ado/pr-claim-check.mjs <organizationUrl> <project> <keychain-service> [repository]
// Shows what Azure DevOps really does with the calls a bot's claim on a pull request rests on. It makes a
// branch (`bot-pr-claim-check-<random>`) and a pull request in the project's first (or the named) repository,
// and abandons the pull request and deletes the branch again.
//   G1 six writers post a status with the same context at once, then each reads the list: every one must see
//      its own status and all must name the same winner (the lowest status id). Five rounds.
//   G2 whether a status keeps the iteration it was posted for
//   G3 whether a status can be taken away again (a claim given back)
//   G4 what a push does: a new iteration, and the earlier iteration's statuses stay as they were
//   G5 whether a comment thread can be put on a line of the diff of an iteration, and how it reads back
// Exits 0 only when G1 had one winner in every round, seen by all.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const [orgUrl, project, service, repoName] = process.argv.slice(2);
if (!orgUrl || !project || !service) {
  console.error(
    'Usage: node tools/ado/pr-claim-check.mjs <organizationUrl> <project> <keychain-service> [repository]',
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
const API = 'api-version=7.1';

const call = async (path, init = {}) => {
  const res = await fetch(`${orgUrl}${path}`, {
    ...init,
    headers: {
      authorization: auth,
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  let text = await res.text();
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let body = null;
  try {
    body = text === '' ? null : JSON.parse(text);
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
const json = (method, body) => ({ method, body: JSON.stringify(body) });
const say = (id, text) => console.log(`${id}  ${text}`);

const repos = (await ok(`/${p}/_apis/git/repositories?${API}`)).value;
const repo = repoName ? repos.find((r) => r.name === repoName) : repos[0];
if (!repo) throw new Error('No such repository in the project');
const R = `/${p}/_apis/git/repositories/${repo.id}`;
const target = repo.defaultBranch;
const main = (
  await ok(
    `${R}/refs?filter=${encodeURIComponent(target.replace('refs/', ''))}&${API}`,
  )
).value[0].objectId;

const mark = randomBytes(4).toString('hex');
const branch = `refs/heads/bot-pr-claim-check-${mark}`;
const push = (old, n) =>
  ok(
    `${R}/pushes?${API}`,
    json('POST', {
      refUpdates: [{ name: branch, oldObjectId: old }],
      commits: [
        {
          comment: `bot-pr-claim-check ${mark} ${n}`,
          changes: [
            {
              changeType: 'add',
              item: { path: `/bot-pr-claim-check/${mark}-${n}.txt` },
              newContent: {
                content: `line one\nline two ${n}\nline three\n`,
                contentType: 'rawtext',
              },
            },
          ],
        },
      ],
    }),
  );
const first = await push(main, 1);
let tip = first.commits[0].commitId;
const pr = await ok(
  `${R}/pullrequests?${API}`,
  json('POST', {
    sourceRefName: branch,
    targetRefName: target,
    title: `bot-pr-claim-check ${mark}`,
    description: 'Made by tools/ado/pr-claim-check.mjs; abandoned again by it.',
  }),
);
const PR = `${R}/pullRequests/${pr.pullRequestId}`;
say('--', `pull request ${pr.pullRequestId} in ${repo.name}, branch ${branch}`);

let failed = false;
try {
  const statuses = async () => (await ok(`${PR}/statuses?${API}`)).value;
  const post = (name, description, iterationId) =>
    call(
      `${PR}/statuses?${API}`,
      json('POST', {
        state: 'pending',
        description,
        context: { genre: 'shellie-check', name },
        ...(iterationId ? { iterationId } : {}),
      }),
    );

  // G1
  for (let round = 1; round <= 5; round += 1) {
    const name = `claim-${mark}-${round}`;
    const racers = await Promise.all(
      Array.from({ length: 6 }, async (_, i) => {
        const mine = `racer ${i}`;
        const posted = await post(name, mine, 1);
        const list = (await statuses()).filter((s) => s.context.name === name);
        const winner = list.reduce((a, b) => (a.id < b.id ? a : b), list[0]);
        return {
          status: posted.status,
          id: posted.body?.id,
          sawOwn: list.some((s) => s.id === posted.body?.id),
          saw: list.length,
          winner: winner?.id,
        };
      }),
    );
    const winners = new Set(racers.map((r) => r.winner));
    const all = (await statuses()).filter((s) => s.context.name === name);
    const lowest = Math.min(...all.map((s) => s.id));
    const good =
      racers.every((r) => r.status < 300 && r.sawOwn) &&
      winners.size === 1 &&
      winners.has(lowest);
    if (!good) failed = true;
    say(
      'G1',
      `round ${round}: posts ${racers.map((r) => r.status).join(' ')}; each saw ${racers.map((r) => r.saw).join(' ')} of ${all.length}; own seen ${racers.filter((r) => r.sawOwn).length}/6; winners named ${[...winners].join(',')}; lowest id ${lowest} -> ${good ? 'ONE WINNER' : 'NOT SAFE'}`,
    );
  }

  // G2
  const g2 = await post(`iter-${mark}`, 'for iteration 1', 1);
  const g2none = await post(`iter-${mark}`, 'for no iteration');
  const read2 = (await statuses()).filter(
    (s) => s.context.name === `iter-${mark}`,
  );
  say(
    'G2',
    `posted ${g2.status}/${g2none.status}; read back iterationId ${read2.map((s) => JSON.stringify(s.iterationId ?? null)).join(', ')}; fields: ${Object.keys(read2[0] ?? {}).join(' ')}`,
  );

  // G3
  const del = await call(`${PR}/statuses/${g2.body.id}?${API}`, {
    method: 'DELETE',
  });
  const left = (await statuses()).some((s) => s.id === g2.body.id);
  say('G3', `delete ${del.status}; still listed: ${left}`);

  // G4
  const before = (await ok(`${PR}/iterations?${API}`)).value.length;
  const second = await push(tip, 2);
  tip = second.commits[0].commitId;
  let after = before;
  for (let i = 0; i < 20 && after === before; i += 1) {
    await new Promise((r) => setTimeout(r, 500));
    after = (await ok(`${PR}/iterations?${API}`)).value.length;
  }
  const kept = (await statuses()).filter((s) =>
    s.context.name.startsWith(`claim-${mark}`),
  );
  say(
    'G4',
    `iterations ${before} -> ${after}; ${kept.length} earlier claim statuses still listed, iterationId ${[...new Set(kept.map((s) => s.iterationId ?? null))].join(',')}`,
  );
  const g4 = await post(`claim-${mark}-1`, 'iteration 2', after);
  say(
    'G4',
    `a status for iteration ${after}: ${g4.status}, read back iterationId ${g4.body?.iterationId ?? null}; for an iteration that is not there: ${(await post(`claim-${mark}-1`, 'iteration 99', 99)).status}`,
  );

  // G5
  const thread = await call(
    `${PR}/threads?${API}`,
    json('POST', {
      comments: [
        {
          parentCommentId: 0,
          content: 'bot-pr-claim-check: a line',
          commentType: 1,
        },
      ],
      status: 1,
      threadContext: {
        filePath: `/bot-pr-claim-check/${mark}-2.txt`,
        rightFileStart: { line: 2, offset: 1 },
        rightFileEnd: { line: 2, offset: 1 },
      },
      pullRequestThreadContext: {
        iterationContext: {
          firstComparingIteration: 1,
          secondComparingIteration: after,
        },
        changeTrackingId: 0,
      },
    }),
  );
  say(
    'G5',
    `thread on a line: ${thread.status}; id ${thread.body?.id}; file ${thread.body?.threadContext?.filePath}; line ${thread.body?.threadContext?.rightFileStart?.line}; iteration context ${JSON.stringify(thread.body?.pullRequestThreadContext?.iterationContext ?? null)}`,
  );
  const off = await call(
    `${PR}/threads?${API}`,
    json('POST', {
      comments: [
        {
          parentCommentId: 0,
          content: 'bot-pr-claim-check: no such file',
          commentType: 1,
        },
      ],
      status: 1,
      threadContext: {
        filePath: '/no/such/file.txt',
        rightFileStart: { line: 400, offset: 1 },
        rightFileEnd: { line: 400, offset: 1 },
      },
    }),
  );
  say('G5', `thread on a file that is not in the pull request: ${off.status}`);
  const changes = await call(`${PR}/iterations/${after}/changes?${API}`);
  say(
    'G5',
    `changes of iteration ${after}: ${changes.status}; ${(changes.body?.changeEntries ?? []).map((c) => `${c.changeTrackingId}:${c.item?.path}`).join(' ')}`,
  );
} finally {
  await call(`${PR}?${API}`, json('PATCH', { status: 'abandoned' }));
  const gone = await call(
    `${R}/refs?${API}`,
    json('POST', [
      {
        name: branch,
        oldObjectId: tip,
        newObjectId: '0000000000000000000000000000000000000000',
      },
    ]),
  );
  say('--', `pull request abandoned; branch deleted: ${gone.status}`);
}
process.exit(failed ? 1 : 0);
