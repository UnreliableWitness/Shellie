import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { pastScore, type PastTest } from '../../../../shared/botPast';
import { BOT_KINDS } from '../../../../shared/bots';
import type { BotItem, ItemPullRequest } from '../../../../shared/botTracker';
import { OpenCodeReader, openCodeDbPath } from '../../../budget/openCode';
import { createPlatform } from '../../../platform';
import { GitClient } from '../../../services/GitClient';
import { runWithInput } from '../../../agents/run';
import { cleanupTempRepos, makeRepo } from '../../../test-helpers/gitRepo';
import { agentCall } from '../../agentCall';
import { createPast } from './past';
import { realCodex } from '../../../test-helpers/codex';

/**
 * The test on the past for real, on closed issues of this repository: a real model and this checkout's history. It
 * writes nothing on GitHub. Never part of the suite (the issues are read with `gh`):
 *
 *   SHELLIE_REAL_BOT=claude-code:haiku SHELLIE_REAL_PAST=659,650 npx vitest run src/main/bots/implement/past/realPast.test.ts
 *
 * SHELLIE_REAL_BOT_OUT names a file for what came of it.
 */
const MODEL = process.env.SHELLIE_REAL_BOT ?? '';
const ISSUES = (process.env.SHELLIE_REAL_PAST ?? '').split(',').filter(Boolean);
const REPO = 'UnreliableWitness/Shellie';

type Issue = {
  title: string;
  body: string;
  createdAt: string;
  closedAt: string;
  closedByPullRequestsReferences: { number: number }[];
};
const gh = <T>(...args: string[]): T =>
  JSON.parse(execFileSync('gh', args, { encoding: 'utf8' })) as T;

describe.skipIf(!MODEL || ISSUES.length === 0)(
  'a real test on the past',
  () => {
    afterAll(cleanupTempRepos);
    it(
      'writes approaches and judges them',
      async () => {
        const here = process.cwd();
        const read = new Map(
          ISSUES.map((n) => {
            const issue = gh<Issue>(
              'issue',
              'view',
              n,
              '-R',
              REPO,
              '--json',
              'title,body,createdAt,closedAt,closedByPullRequestsReferences',
            );
            const pr = gh<{
              title: string;
              body: string;
              mergeCommit: { oid: string };
            }>(
              'pr',
              'view',
              String(issue.closedByPullRequestsReferences[0].number),
              '-R',
              REPO,
              '--json',
              'title,body,mergeCommit',
            );
            return [Number(n), { issue, pr }] as const;
          }),
        );
        const items = [...read].map(([id, { issue }]): BotItem => ({
          id,
          rev: 1,
          project: 'Shellie',
          repo: 'Shellie',
          type: 'Issue',
          title: issue.title,
          state: 'closed',
          tags: [],
          createdDate: issue.createdAt,
          changedDate: issue.closedAt,
          changedBy: null,
          closedDate: issue.closedAt,
        }));
        const pullOf = (id: number): ItemPullRequest => {
          const { issue, pr } = read.get(id)!;
          return {
            id: issue.closedByPullRequestsReferences[0].number,
            repo: 'Shellie',
            repoId: 'r',
            title: pr.title,
            description: pr.body,
            merged: true,
            closedDate: issue.closedAt,
            base: execFileSync(
              'git',
              ['rev-parse', `${pr.mergeCommit.oid}^1`],
              {
                encoding: 'utf8',
              },
            ).trim(),
            head: pr.mergeCommit.oid,
          };
        };
        const platform = createPlatform();
        const reader = new OpenCodeReader(openCodeDbPath());
        let used = { tokens: 0, eur: null as number | null };
        const brain = makeRepo('brain');
        const root = path.join(makeRepo('bots'), 'real');
        const test = await new Promise<PastTest>((done, fail) => {
          const past = createPast({
            git: new GitClient(),
            baseBranch: async () => 'main',
            rootOf: () => root,
            brainOf: () => ({ dir: brain }),
            world: async () => ({
              place: 'Shellie',
              items: {
                recent: async () => items,
                forBot: async () => null,
                pullRequests: async (_place, id) => [pullOf(id)],
                details: async ({ id }) => ({
                  title: read.get(id)!.issue.title,
                  place: 'Shellie',
                  headline: [],
                  texts: [
                    { label: 'Description', text: read.get(id)!.issue.body },
                  ],
                  other: [],
                  url: null,
                  links: [],
                  comments: [],
                }),
              },
              repositories: [
                { name: 'Shellie', path: here, here: true, place: 'Shellie' },
              ],
              link: (id) => `https://github.com/${REPO}/issues/${id}`,
            }),
            agent: () => ({
              call: (o) =>
                agentCall(
                  {
                    platform,
                    run: runWithInput,
                    codex: realCodex(),
                    sessionModels: (sid) => reader.sessionModels(sid),
                    onUsed: (u) => {
                      used = u;
                    },
                  },
                  { project: 'real', ...o },
                ),
              usage: () => used,
            }),
            alone: async (_project, _abort, fn) => fn(),
            ended: done,
            changed: () => undefined,
            now: Date.now,
          });
          past
            .start('real', {
              bot: {
                id: 'implementer',
                name: 'Implementer',
                kind: 'implementer',
                since: '2026-01-01T00:00:00.000Z',
                job: BOT_KINDS.implementer.defaultJob,
              },
              model: MODEL,
              again: false,
            })
            .catch(fail);
        });
        if (process.env.SHELLIE_REAL_BOT_OUT)
          fs.writeFileSync(
            process.env.SHELLIE_REAL_BOT_OUT,
            JSON.stringify(test, null, 2),
          );
        expect(test.state).toBe('done');
        expect(test.items).toHaveLength(ISSUES.length);
        expect(pastScore(test).of).toBeGreaterThan(0);
      },
      40 * 60_000,
    );
  },
);
