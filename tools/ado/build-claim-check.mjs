#!/usr/bin/env node
// node tools/ado/build-claim-check.mjs <organizationUrl> <project> <keychain-service> [--pipeline]
// Shows what Azure DevOps really does with the calls a bot's claim on a failed build rests on.
//   G1 six writers create the same git ref at once (old id all zeros): exactly one must be answered `succeeded`,
//      and every one must read the same commit on it afterwards. Five rounds. The refs are deleted again.
//   G2 whether the token can read builds (Build, read).
//   G3 (only with --pipeline) makes a branch `bot-build-check-<random>` with a pipeline file whose one step fails,
//      a pipeline definition for it, and queues a build: how a failed build, its timeline and the failed step's log
//      read. The definition and the branch are deleted again.
// Exits 0 only when G1 had one winner in every round.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const [orgUrl, project, service, flag] = process.argv.slice(2);
if (!orgUrl || !project || !service) {
  console.error(
    'Usage: node tools/ado/build-claim-check.mjs <organizationUrl> <project> <keychain-service> [--pipeline]',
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
const ZERO = '0'.repeat(40);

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
    body = { unreadable: text.slice(0, 400) };
  }
  return { status: res.status, body };
};
const json = (method, body) => ({ method, body: JSON.stringify(body) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (v) => JSON.stringify(v).slice(0, 500);

const repo = (await call(`/${p}/_apis/git/repositories?${API}`)).body.value[0];
const R = `/${p}/_apis/git/repositories/${repo.id}`;
const main = repo.defaultBranch.replace('refs/heads/', '');
const tip = (
  await call(`${R}/refs?filter=heads/${encodeURIComponent(main)}&${API}`)
).body.value[0].objectId;
console.log(`repository ${repo.name}, ${main} at ${tip.slice(0, 8)}`);

// G1
let allOne = true;
for (let round = 1; round <= 5; round += 1) {
  const name = `refs/shellie/bots/check-${randomBytes(4).toString('hex')}`;
  const answers = await Promise.all(
    Array.from({ length: 6 }, () =>
      call(
        `${R}/refs?${API}`,
        json('POST', [{ name, oldObjectId: ZERO, newObjectId: tip }]),
      ),
    ),
  );
  const said = answers.map((a) =>
    a.status === 200
      ? (a.body.value?.[0]?.updateStatus ?? '?')
      : `http ${a.status}`,
  );
  const winners = said.filter((s) => s === 'succeeded').length;
  const read = await call(
    `${R}/refs?filter=${encodeURIComponent(name.replace('refs/', ''))}&${API}`,
  );
  console.log(
    `G1 round ${round}: ${winners} winner(s); answers ${[...new Set(said)].join(', ')}; read back ${read.body.count} ref(s)`,
  );
  if (winners !== 1) allOne = false;
  const gone = await call(
    `${R}/refs?${API}`,
    json('POST', [{ name, oldObjectId: tip, newObjectId: ZERO }]),
  );
  if (gone.body?.value?.[0]?.updateStatus !== 'succeeded')
    console.log(`  the ref could not be deleted: ${short(gone.body)}`);
}

// G2
const builds = await call(`/${p}/_apis/build/builds?$top=3&${API}`);
console.log(
  `G2 builds: http ${builds.status}, ${builds.body?.count ?? short(builds.body)}`,
);

// G3
if (flag === '--pipeline') {
  const branch = `bot-build-check-${randomBytes(3).toString('hex')}`;
  const yaml = [
    'trigger: none',
    'pool:',
    '  vmImage: ubuntu-latest',
    'steps:',
    '  - script: |',
    '      echo "running the tests"',
    '      echo "FAIL src/upload.test.ts > retries three times"',
    '      echo "AssertionError: expected 2 to be 3"',
    '      exit 1',
    '    displayName: Run tests',
    '',
  ].join('\n');
  const push = await call(
    `${R}/pushes?${API}`,
    json('POST', {
      refUpdates: [{ name: `refs/heads/${branch}`, oldObjectId: tip }],
      commits: [
        {
          comment: 'A pipeline whose one step fails (bot build check)',
          changes: [
            {
              changeType: 'add',
              item: { path: '/bot-build-check.yml' },
              newContent: { content: yaml, contentType: 'rawtext' },
            },
          ],
        },
      ],
    }),
  );
  console.log(`G3 push: http ${push.status}`);
  const head = push.body?.refUpdates?.[0]?.newObjectId;
  const def = await call(
    `/${p}/_apis/build/definitions?${API}`,
    json('POST', {
      name: `bot-build-check-${branch.slice(-6)}`,
      type: 'build',
      queue: { name: 'Azure Pipelines' },
      process: { type: 2, yamlFilename: 'bot-build-check.yml' },
      repository: {
        id: repo.id,
        type: 'TfsGit',
        name: repo.name,
        defaultBranch: `refs/heads/${branch}`,
      },
    }),
  );
  console.log(
    `G3 definition: http ${def.status} ${def.status >= 300 ? short(def.body) : `id ${def.body.id}`}`,
  );
  try {
    if (def.status < 300) {
      const queued = await call(
        `/${p}/_apis/build/builds?${API}`,
        json('POST', {
          definition: { id: def.body.id },
          sourceBranch: `refs/heads/${branch}`,
        }),
      );
      console.log(
        `G3 queue: http ${queued.status} ${queued.status >= 300 ? short(queued.body) : `build ${queued.body.id}`}`,
      );
      if (queued.status < 300) {
        const id = queued.body.id;
        let b = queued.body;
        for (let i = 0; i < 60 && b.status !== 'completed'; i += 1) {
          await wait(10_000);
          b = (await call(`/${p}/_apis/build/builds/${id}?${API}`)).body;
        }
        console.log(
          `G3 build: status ${b.status}, result ${b.result}, reason ${b.reason}, sourceBranch ${b.sourceBranch}, sourceVersion ${b.sourceVersion === head ? 'the pushed commit' : b.sourceVersion}`,
        );
        console.log(`G3 build keys: ${Object.keys(b).join(', ')}`);
        const tl = await call(`/${p}/_apis/build/builds/${id}/timeline?${API}`);
        for (const r of tl.body?.records ?? [])
          console.log(
            `  ${r.type} "${r.name}": ${r.state} ${r.result}${r.log ? ` log ${r.log.id}` : ''}${r.issues?.length ? ` issues ${short(r.issues.map((x) => x.message))}` : ''}`,
          );
        const failed = (tl.body?.records ?? []).find(
          (r) => r.type === 'Task' && r.result === 'failed' && r.log,
        );
        if (failed) {
          const log = await fetch(
            `${orgUrl}/${p}/_apis/build/builds/${id}/logs/${failed.log.id}?${API}`,
            { headers: { authorization: auth, accept: 'text/plain' } },
          );
          console.log(`G3 log: http ${log.status}`);
          console.log((await log.text()).split('\n').slice(-14).join('\n'));
        }
        const tags = await call(
          `/${p}/_apis/build/builds/${id}/tags/shellie-bot-check?${API}`,
          { method: 'PUT' },
        );
        console.log(
          `G3 build tag (needs more than Build read): http ${tags.status}`,
        );
      }
    }
  } finally {
    if (def.status < 300) {
      const del = await call(
        `/${p}/_apis/build/definitions/${def.body.id}?${API}`,
        { method: 'DELETE' },
      );
      console.log(`G3 definition deleted: http ${del.status}`);
    }
    if (head) {
      const del = await call(
        `${R}/refs?${API}`,
        json('POST', [
          {
            name: `refs/heads/${branch}`,
            oldObjectId: head,
            newObjectId: ZERO,
          },
        ]),
      );
      console.log(
        `G3 branch deleted: ${del.body?.value?.[0]?.updateStatus ?? short(del.body)}`,
      );
    }
  }
}
process.exit(allOne ? 0 : 1);
