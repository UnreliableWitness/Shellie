import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readyBot, type BotPage } from '../../../shared/bots';
import { buildKey, buildMark } from '../../../shared/botFix';
import { OpenCodeReader, openCodeDbPath } from '../../budget/openCode';
import { createPlatform } from '../../platform';
import { AdoClient } from '../../services/AdoClient';
import { GitClient } from '../../services/GitClient';
import { runWithInput } from '../../agents/run';
import { AzureDevOpsTracker } from '../../trackers/AzureDevOpsTracker';
import { agentCall } from '../agentCall';
import { BotStore } from '../BotStore';
import { botLimit } from '../limit';
import { pushFix } from './act';
import { fixItem, lookBuilds, type FixDeps } from './fix';
import { collectFix, prepareFix } from './prepare';
import { realCodex } from '../../test-helpers/codex';

/**
 * One real run of the CI fixer: the real Azure DevOps test project, a real pipeline on a hosted agent, a real model,
 * the engine as the app runs it. Never part of the suite. On the owner's Mac (the token is read from the Keychain,
 * handed to this script's own git calls through the environment, and never printed or written down; the engine's
 * git calls sign in as git on this Mac does):
 *
 *   SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/fix/realRun.test.ts
 *
 * It clones the project's first repository to a temp folder, pushes a base branch `bot-fix-real-<random>-base` with
 * a small module, its test and a pipeline that runs the test, makes that pipeline a build validation of the base
 * branch only, opens a pull request that breaks the test, waits for the build to fail, lets the CI fixer make its
 * fix, pushes the fix as a colleague would and waits for the next build. Then it abandons the pull request and
 * deletes the policy, the pipeline, the branches and the build's mark again.
 */
const MODEL = process.env.SHELLIE_REAL_BOT ?? '';
const ORG = 'https://dev.azure.com/unreliablewitness';
const PROJECT = 'Shellie';
const BUILD_POLICY = '0609b952-1397-4640-95ec-e00a01b2c241';

const MODULE = (
  tries: number,
) => `/** Sends an upload, and tries again when it fails: three times in all. */
module.exports.uploadWithRetry = async function uploadWithRetry(send, upload) {
  for (let tries = 0; tries < ${tries}; tries += 1) {
    if (await send(upload)) return;
  }
  throw new Error('upload failed');
};
`;
const TEST = `const assert = require('node:assert');
const { uploadWithRetry } = require('./retry');

(async () => {
  let calls = 0;
  await uploadWithRetry(async () => {
    calls += 1;
    return false;
  }, { id: 'a' }).catch(() => undefined);
  // The customer was promised three tries before an upload is given up.
  assert.strictEqual(calls, 3, 'an upload is tried three times');
  console.log('ok: retries three times');
})().catch((e) => {
  console.error('FAIL retry.test.js > retries three times');
  console.error(String(e.message));
  process.exit(1);
});
`;
const PIPELINE = `trigger: none
pool:
  vmImage: ubuntu-latest
steps:
  - script: node retry.test.js
    workingDirectory: bot-fix-real
    displayName: Run tests
`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!MODEL)('a real CI fixer run', () => {
  it(
    'finds the failed build of a pull request, makes a fix, and the pushed fix builds',
    async () => {
      const pat = execFileSync(
        'security',
        [
          'find-generic-password',
          '-a',
          'shellie',
          '-s',
          'shellie-ado-unreliablewitness',
          '-w',
        ],
        { encoding: 'utf8' },
      ).trim();
      const auth = `Basic ${Buffer.from(`:${pat}`).toString('base64')}`;
      const rest = async (url: string, method = 'GET', body?: unknown) => {
        const res = await fetch(`${ORG}/${PROJECT}/_apis${url}`, {
          method,
          headers: {
            authorization: auth,
            accept: 'application/json',
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        if (!res.ok) throw new Error(`${res.status} ${url.split('?')[0]}`);
        const text = await res.text();
        return (text ? JSON.parse(text.replace(/^﻿/, '')) : null) as never;
      };
      const repos = (await rest('/git/repositories?api-version=7.1')) as {
        value: { id: string; name: string }[];
      };
      const repo = repos.value[0];
      const data = fs.realpathSync.native(
        fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-realfix-')),
      );
      const clone = path.join(data, 'clone');
      const gitEnv = {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'http.extraheader',
        GIT_CONFIG_VALUE_0: `Authorization: ${auth}`,
      };
      const git = (cwd: string, ...args: string[]) =>
        execFileSync('git', args, {
          cwd,
          encoding: 'utf8',
          env: gitEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      const commit = (message: string) =>
        git(
          clone,
          '-c',
          'user.name=Shellie tests',
          '-c',
          'user.email=tests@shellie.local',
          'commit',
          '-q',
          '-m',
          message,
        );
      const remote = `${ORG}/${PROJECT}/_git/${encodeURIComponent(repo.name)}`;
      git(data, 'clone', '-q', remote, clone);
      const main = git(clone, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
      const tag = randomBytes(3).toString('hex');
      const base = `bot-fix-real-${tag}-base`;
      const branch = `bot-fix-real-${tag}`;
      const dir = path.join(clone, 'bot-fix-real');
      git(clone, 'checkout', '-q', '-b', base);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'retry.js'), MODULE(3));
      fs.writeFileSync(path.join(dir, 'retry.test.js'), TEST);
      fs.writeFileSync(path.join(clone, 'bot-fix-real.yml'), PIPELINE);
      git(clone, 'add', '-A');
      commit('Retry uploads three times, with its test and pipeline');
      git(clone, 'push', '-q', 'origin', base);
      git(clone, 'checkout', '-q', '-b', branch);
      fs.writeFileSync(path.join(dir, 'retry.js'), MODULE(2));
      git(clone, 'add', '-A');
      commit('Tidy the retry loop');
      git(clone, 'push', '-q', 'origin', branch);
      const head = git(clone, 'rev-parse', 'HEAD').trim();
      git(clone, 'checkout', '-q', main);
      const since = new Date(Date.now() - 60_000).toISOString();

      let defId: number | null = null;
      let policyId: number | null = null;
      let prId: number | null = null;
      const marks: string[] = [];
      const builds = async () =>
        (
          (await rest(
            `/build/builds?definitions=${defId}&api-version=7.1`,
          )) as {
            value: { id: number; status: string; result: string }[];
          }
        ).value.sort((a, b) => a.id - b.id);
      /** Waits until the pipeline has `n` builds that are over; the n-th of them. */
      const finished = async (n: number) => {
        for (let i = 0; i < 90; i += 1) {
          const done = (await builds()).filter((b) => b.status === 'completed');
          if (done.length >= n) return done[n - 1];
          await sleep(10_000);
        }
        throw new Error(`Build ${n} of the pipeline did not finish`);
      };
      try {
        const def = (await rest('/build/definitions?api-version=7.1', 'POST', {
          name: `bot-fix-real-${tag}`,
          type: 'build',
          queue: { name: 'Azure Pipelines' },
          process: { type: 2, yamlFilename: 'bot-fix-real.yml' },
          repository: {
            id: repo.id,
            type: 'TfsGit',
            name: repo.name,
            defaultBranch: `refs/heads/${base}`,
          },
        })) as { id: number };
        defId = def.id;
        const policy = (await rest(
          '/policy/configurations?api-version=7.1',
          'POST',
          {
            isEnabled: true,
            isBlocking: false,
            type: { id: BUILD_POLICY },
            settings: {
              buildDefinitionId: defId,
              queueOnSourceUpdateOnly: true,
              manualQueueOnly: false,
              displayName: `bot-fix-real-${tag}`,
              validDuration: 0,
              scope: [
                {
                  repositoryId: repo.id,
                  refName: `refs/heads/${base}`,
                  matchKind: 'Exact',
                },
              ],
            },
          },
        )) as { id: number };
        policyId = policy.id;
        const opened = (await rest(
          `/git/repositories/${repo.id}/pullrequests?api-version=7.1`,
          'POST',
          {
            sourceRefName: `refs/heads/${branch}`,
            targetRefName: `refs/heads/${base}`,
            title: 'Tidy the retry loop (bot real run)',
            description: 'A small tidy-up of the retry loop.',
          },
        )) as { pullRequestId: number };
        prId = opened.pullRequestId;
        const first = await finished(1);
        expect(first.result).toBe('failed');

        const store = new BotStore(path.join(data, 'store'));
        await store.load();
        const tracker = new AzureDevOpsTracker(
          new AdoClient(ORG, async () => pat),
          ORG,
        );
        const reader = new OpenCodeReader(openCodeDbPath());
        const limit = botLimit({
          reader,
          limit: () => ({ kind: 'none' }),
          now: Date.now,
        });
        const ready = readyBot('ci-fixer')!;
        const bot: BotPage = {
          id: ready.id,
          name: ready.name,
          kind: 'custom',
          since,
          job: ready.job,
          blocks: ready.blocks,
        };
        const lines: string[] = [];
        let used: { tokens: number; eur: number | null } | null = null;
        const g = new GitClient();
        const deps: FixDeps = {
          tracker,
          store,
          clone: async (name) => (name === repo.name ? clone : null),
          mainBranch: async () => main,
          prepare: (o) =>
            prepareFix(
              { git: g },
              {
                root: path.join(data, 'bots', 'real', 'fix'),
                brainDir: null,
                ...o,
              },
            ),
          collect: (o) => collectFix({ git: g }, o),
          call: (o) =>
            agentCall(
              {
                platform: createPlatform(),
                run: runWithInput,
                codex: realCodex(),
                sessionModels: (sid) => reader.sessionModels(sid),
                onUsed: (u) => {
                  used = u;
                },
              },
              { project: 'real', ...o },
            ),
          usage: (a, b) => used ?? limit.between('real', a, b),
          wait: async () => undefined,
          random: () => 0,
          now: Date.now,
          newId: () => 'real-fix-1',
          onLine: (_id, line) => lines.push(line),
          person: 'the owner',
          members: async () => new Set(await tracker.repos.memberIds(PROJECT)),
        };
        const about = { project: 'real', place: PROJECT, bot, skip: [] };
        const all = await tracker.builds.failedBuilds(PROJECT, since);
        const found = await lookBuilds(deps, about);
        if (process.env.SHELLIE_REAL_BOT_OUT)
          fs.writeFileSync(
            `${process.env.SHELLIE_REAL_BOT_OUT}.build.json`,
            JSON.stringify(
              {
                all,
                found,
                raw: await rest(`/build/builds/${first.id}?api-version=7.1`),
                timeline: await rest(
                  `/build/builds/${first.id}/timeline?api-version=7.1`,
                ),
              },
              null,
              2,
            ),
          );
        expect(found.found.map((f) => f.itemId)).toContain(buildKey(first.id));
        marks.push(buildMark(bot.id, first.id));
        const result = await fixItem(deps, {
          project: 'real',
          place: PROJECT,
          bot,
          itemId: buildKey(first.id),
          repo: null,
          model: MODEL,
          signal: new AbortController().signal,
        });
        const run = store.run('real', 'real-fix-1');
        const again = await lookBuilds(deps, about);
        const remoteBefore = git(clone, 'ls-remote', 'origin', branch)
          .split('\t')[0]
          .trim();
        const out = (more: object) => {
          if (process.env.SHELLIE_REAL_BOT_OUT)
            fs.writeFileSync(
              process.env.SHELLIE_REAL_BOT_OUT,
              JSON.stringify(
                {
                  prId,
                  build: all.find((b) => b.id === first.id),
                  result,
                  run,
                  events: lines.length,
                  lastOutput:
                    result.outcome === 'posted'
                      ? undefined
                      : lines.slice(-12).join('\n').slice(0, 3000),
                  ...more,
                },
                null,
                2,
              ),
            );
        };
        out({});
        expect(all.find((b) => b.id === first.id)).toMatchObject({
          branch,
          commit: head,
          prId,
          repo: repo.name,
        });
        expect(result.outcome).toBe('posted');
        expect(run?.fix).toMatchObject({ state: 'waiting', base: head });
        // The build is done for every computer, and nothing left this one.
        expect(again.found.map((f) => f.itemId)).not.toContain(
          buildKey(first.id),
        );
        expect(remoteBefore).toBe(head);

        // The colleague's git signs in by itself; this temp clone's does not, so the push gets the token as the
        // script's own git calls do. The agent's run is over by now.
        Object.assign(process.env, {
          GIT_CONFIG_COUNT: gitEnv.GIT_CONFIG_COUNT,
          GIT_CONFIG_KEY_0: gitEnv.GIT_CONFIG_KEY_0,
          GIT_CONFIG_VALUE_0: gitEnv.GIT_CONFIG_VALUE_0,
        });
        const pushed = await pushFix(
          {
            git: g,
            tracker,
            store,
            clone: async () => clone,
          },
          { project: 'real', runId: 'real-fix-1' },
        );
        delete process.env.GIT_CONFIG_COUNT;
        delete process.env.GIT_CONFIG_KEY_0;
        delete process.env.GIT_CONFIG_VALUE_0;
        const remoteAfter = git(clone, 'ls-remote', 'origin', branch)
          .split('\t')[0]
          .trim();
        const second = pushed.ok ? await finished(2) : null;
        out({ pushed, remoteAfter, nextBuild: second });
        expect(pushed).toEqual({ ok: true });
        expect(remoteAfter).toBe(run?.fix?.commit);
        expect(second?.result).toBe('succeeded');
      } finally {
        const quiet = (p: Promise<unknown>) => p.catch(() => undefined);
        if (prId !== null)
          await quiet(
            rest(
              `/git/repositories/${repo.id}/pullrequests/${prId}?api-version=7.1`,
              'PATCH',
              { status: 'abandoned' },
            ),
          );
        if (policyId !== null)
          await quiet(
            rest(
              `/policy/configurations/${policyId}?api-version=7.1`,
              'DELETE',
            ),
          );
        if (defId !== null)
          await quiet(
            rest(`/build/definitions/${defId}?api-version=7.1`, 'DELETE'),
          );
        for (const ref of [branch, base]
          .map((b) => `refs/heads/${b}`)
          .concat(marks))
          try {
            git(clone, 'push', '-q', 'origin', `:${ref}`);
          } catch {
            // It stays on the test project; its name says what it is.
          }
        fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
      }
    },
    40 * 60_000,
  );
});
