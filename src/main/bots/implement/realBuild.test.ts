import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import type { BuildLiveChange } from '../../../shared/buildLive';
import { botItemKey } from '../../../shared/botTracker';
import { realGit } from '../../ipc/handlersHarness';
import { runWithInput } from '../../services/prSummary';
import { buildApp } from '../../test-helpers/buildApp';
import { git } from '../../test-helpers/gitRepo';
import {
  ON_GITHUB,
  realSide,
  type Made,
  type Side,
} from '../../test-helpers/realSide';
import { overlay } from '../../test-helpers/trackerParts';
import type { Tracker } from '../../trackers/Tracker';
import { writeTags } from '../run/itemLock';
import { ASKED_QUIET_MS } from './laneAsked';
import { createBuildLive, type BuildTeller } from './buildLive';
import { createLiveLogs } from './liveLog';

/**
 * A build for real, from the look to a pull request: a real test project, real agents, and the app's own handlers,
 * lane, steps and git. Never part of the suite. It runs on the Claude subscription this Mac is signed in with, and the
 * tokens of the trackers come from the Keychain or from `gh`; the two may run side by side:
 *
 *   SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/implement/realBuild.test.ts
 *   SHELLIE_REAL_BOT=claude-code:haiku SHELLIE_REAL_TRACKER=github npx vitest run src/main/bots/implement/realBuild.test.ts
 *
 * With `SHELLIE_REAL_TIDY=1` the setting of before is on, so the build makes tidying up a rule in the brain and goes by it.
 *
 * With `SHELLIE_REAL_ANSWER=1` there is no second item: a comment is written on the pull request, and the bot changes it.
 *
 * It makes one item, has it checked and built in a throwaway clone of the test repository, quits halfway, goes on, and
 * opens the pull request once the build is ready. A second item is let go of while it is built. In the end both items
 * are closed, the pull request is abandoned and its branch deleted. The bots see and write no item but these two.
 * SHELLIE_REAL_BOT_OUT names a file for what came of it. With SHELLIE_REAL_START=person the first item has no tags, and
 * a person starts the bot on it (as the Sprint screen does); no look takes it.
 */
const MODEL = process.env.SHELLIE_REAL_BOT ?? '';
const TIDIES = process.env.SHELLIE_REAL_TIDY === '1';
const BY_PERSON = process.env.SHELLIE_REAL_START === 'person';
const ANSWERS = process.env.SHELLIE_REAL_ANSWER === '1';
const DEADLINE_MS = 35 * 60_000;
const LOOK_EVERY_MS = ON_GITHUB ? 15_000 : 4_000;

/** Unlike those of an earlier run, so that none of them reads as the same item. */
const RUN = Date.now().toString(36);
const TOTAL = {
  title: `Add an order total module ${RUN} (Implementer real build)`,
  text: `Add a file \`order-total-${RUN}.mjs\` in the root of the repository that exports a function \`orderTotal(lines)\`. Each line has \`cents\` (the price of one piece, a whole number) and \`quantity\`. It returns the sum of cents times quantity over all lines, and 0 for an empty list. Cover it with a test in \`order-total-${RUN}.test.mjs\` that uses Node's own test runner (\`node --test\`). Nothing else changes.`,
};
const SHOUT = {
  title: `Add a shout helper ${RUN} (Implementer real build)`,
  text: `Add a file \`shout-${RUN}.mjs\` in the root of the repository that exports a function \`shout(text)\`. It returns the text in capitals with one exclamation mark behind it. Cover it with a test in \`shout-${RUN}.test.mjs\` that uses Node's own test runner (\`node --test\`). Nothing else changes.`,
};

/** Asks for the sign-in when git does, so that it is in no file; the computer's own helpers neither give nor keep it. */
const HELPER = ON_GITHUB
  ? '!gh auth git-credential'
  : `!f() { test "$1" = get || exit 0; echo username=shellie; echo "password=$(security find-generic-password -a shellie -s shellie-ado-unreliablewitness -w)"; }; f`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The tracker with no item in it but `made`: whatever goes wrong, no other item is read as work or written. */
function onlyMade(real: Tracker, made: Made[]): Tracker {
  const isMade = (id: number) => made.some((i) => i.id === id);
  const assertMade = (id: number) => {
    if (!isMade(id)) throw new Error(`Not an item of this run: ${id}`);
  };
  const { items, marks, pulls } = real;
  return overlay(real, {
    pulls: {
      // Written a while ago, so that the test does not wait until it was quiet.
      asks: async (...a: Parameters<typeof pulls.asks>) => {
        const read = await pulls.asks(...a);
        const earlier = (at: string) =>
          new Date(Date.parse(at) - ASKED_QUIET_MS).toISOString();
        return {
          ...read,
          asks: read.asks.map((x) => ({ ...x, at: earlier(x.at) })),
        };
      },
    },
    items: {
      update: (...a: Parameters<typeof items.update>) => {
        assertMade(a[0].id);
        return items.update(...a);
      },
      addComment: (...a: Parameters<typeof items.addComment>) => {
        assertMade(a[0].id);
        return items.addComment(...a);
      },
      recent: async () => [],
    },
    marks: {
      updateItemTags: (...a: Parameters<typeof marks.updateItemTags>) => {
        assertMade(a[0]);
        return marks.updateItemTags(...a);
      },
      taggedItems: async (...a: Parameters<typeof marks.taggedItems>) =>
        (await marks.taggedItems(...a)).filter((i) => isMade(i.id)),
      staleBotClaims: async (...a: Parameters<typeof marks.staleBotClaims>) =>
        (await marks.staleBotClaims(...a)).filter((i) => isMade(i.id)),
    },
  });
}

describe.skipIf(!MODEL)(
  `a real build on ${ON_GITHUB ? 'GitHub' : 'Azure DevOps'}`,
  () => {
    it(
      'builds an item to a pull request across a quit, and lets go of another',
      async () => {
        expect(process.env.ANTHROPIC_API_KEY).toBeUndefined();
        expect(MODEL).toMatch(/^claude-code:/);
        // This test may itself be run by an agent, whose own settings are not for these.
        for (const k of Object.keys(process.env))
          if (/^(CLAUDE|OTEL_)/.test(k) && k !== 'CLAUDE_CONFIG_DIR')
            delete process.env[k];
        realGit();

        const began = Date.now();
        const data = fs.realpathSync.native(
          fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-realbuild-')),
        );
        const clone = path.join(data, 'shellie-test');
        const out: Record<string, unknown> = {};
        const lines: string[] = [];
        // What the pages are told, as a window that follows gets it; each start of Shellie reads the log anew.
        const logs = path.join(data, 'live');
        const changes: { at: number; change: BuildLiveChange }[] = [];
        let worktreesOf = (): string[] => [];
        const teller = () =>
          createBuildLive({
            logs: createLiveLogs(logs),
            foldersOf: () => ({
              folders: [
                { path: data, as: 'Shellie’s folder' },
                { path: os.homedir(), as: '~' },
              ],
              worktrees: worktreesOf(),
            }),
            isFollowed: () => true,
            tell: (change) => changes.push({ at: Date.now(), change }),
            now: Date.now,
          });
        let live = teller();
        const made: Made[] = [];
        const notUndone: string[] = [];
        let branch: string | null = null;
        let side: Side | null = null;
        let quit = async () => undefined as void;
        let pulls: Build['pulls'] = [];
        // Not the port of a Shellie that is open on this computer: its ledger must not get these.
        let posted = 0;
        const receiver = http.createServer((req, res) => {
          posted += 1;
          req.resume();
          res.end('{}');
        });
        await new Promise<void>((done) =>
          receiver.listen(0, '127.0.0.1', done),
        );
        try {
          side = await realSide(data);
          const { conn, registry } = side;
          const real = side.tracker;
          const place = conn.project;
          const me = await real.repos.whoAmI();
          conn.user = me.user;
          conn.userUniqueName = me.uniqueName;
          const tracker = onlyMade(real, made);
          registry.tracker = () => tracker;

          git(
            data,
            'clone',
            '-q',
            '-c',
            'credential.helper=',
            '-c',
            `credential.helper=${HELPER}`,
            '-c',
            'user.name=Shellie tests',
            '-c',
            'user.email=tests@shellie.local',
            side.remote,
            'shellie-test',
          );

          const until = async (
            what: string,
            seen: () => boolean | Promise<boolean>,
            every = 250,
          ) => {
            while (!(await seen())) {
              if (Date.now() - began > DEADLINE_MS)
                throw new Error(`Not seen in time: ${what}`);
              await sleep(every);
            }
          };
          const at = (i: Made) => botItemKey(place, i.repo, i.id);
          /** The item once a write just before has settled. Never whom it is assigned to: what is printed may be kept. */
          const read = async (i: Made) => {
            await sleep(Math.max(2000, real.marks.claimSettleMs ?? 0));
            const now = await real.items.forStart(at(i), { fresh: true });
            const item = await real.items.forBot(place, i.id, i.repo);
            return {
              state: now.state,
              assigned:
                now.assignedTo === null
                  ? 'nobody'
                  : [me.uniqueName, me.user].includes(now.assignedTo)
                    ? 'me'
                    : 'somebody else',
              tags: item?.tags ?? [],
            };
          };
          const botTags = (tags: string[]) =>
            tags.filter((t) => t.startsWith('implementer'));

          const total = await side.create({
            ...TOTAL,
            ...(BY_PERSON ? { tags: [] } : {}),
          });
          made.push(total);
          const born = await real.items.forBot(place, total.id, total.repo);
          const before = await read(total);
          out.before = before;

          const app = await buildApp({
            conn,
            trackers: () => registry,
            token: side.token,
            repo: clone,
            model: MODEL,
            run: runWithInput,
            since: new Date(
              Date.parse(born?.createdDate ?? '') - 1000,
            ).toISOString(),
            receiverPort: (receiver.address() as AddressInfo).port,
            onLine: (_id, line) => lines.push(line),
            live: new Proxy({} as BuildTeller, {
              get: (_, k: keyof BuildTeller) => live[k],
            }),
          });
          if (TIDIES)
            app.settings.bots.projects[conn.id].tidies = ['implementer'];
          worktreesOf = () => app.store.state.tasks.map((t) => t.worktreePath);
          let s = await app.start();
          quit = () => s.bots.quit();
          const buildOf = (i: Made) =>
            s.builds.all(conn.id).find((b) => b.item.itemId === i.id);
          const looked = async (i: Made, pressed = false) => {
            await until(
              `a build of #${i.id}`,
              async () => {
                if (buildOf(i)) return true;
                const run = s.store
                  .runs(conn.id)
                  .find((r) => r.itemId === i.id && r.endedAt);
                if (run && run.implement?.result !== 'clear')
                  throw new Error(
                    `The check did not find #${i.id} clear: ${run.implement?.result ?? run.reason}`,
                  );
                if (!pressed) await s.bots.lookNow(conn.id);
                out.status = s.bots.status(conn.id);
                return buildOf(i) !== undefined;
              },
              LOOK_EVERY_MS,
            );
          };
          const building = (i: Made) => () => {
            const b = buildOf(i);
            if (b && !['running', 'waiting'].includes(b.state))
              throw new Error(`The build is ${b.state}: ${b.reason}`);
            return b?.step === 'build' && (b.rounds.at(-1)?.tokens ?? 0) > 0;
          };

          // 1. Checked, begun, and quit halfway.
          if (BY_PERSON) {
            const item = { itemId: total.id, repo: total.repo };
            const offered = await s.bots.startable(conn.id, item);
            out.offered = offered;
            expect(offered).toMatchObject([
              { botId: 'implementer', why: null },
            ]);
            expect(
              await s.bots.start(conn.id, 'implementer', {
                ...item,
                title: TOTAL.title,
                id: 'press',
              }),
            ).toEqual({ ok: true });
            out.line = s.bots.line();
          }
          await looked(total, BY_PERSON);
          if (BY_PERSON) {
            expect(buildOf(total)?.person).toBe(true);
            expect(s.store.waiting()).toEqual([]);
          }
          await until('the builder at work', building(total));
          out.whileBuilding = await read(total);
          const quitAt = Date.now();
          await s.bots.quit();
          out.quitMs = Date.now() - quitAt;
          const stopped = buildOf(total);
          expect(stopped).toMatchObject({
            state: 'waiting',
            waitsFor: 'restart',
          });
          const { taskId } = stopped as Build;

          // 2. The next start goes on by itself.
          live = teller();
          s = await app.start();
          await until('the end of the build', async () => {
            const b = buildOf(total);
            out.build = b && { ...b, assignedTo: undefined };
            if (b?.state === 'waiting' && b.waitsFor === 'person')
              throw new Error(`It waits for a person: ${b.reason}`);
            return (
              b !== undefined &&
              b.state !== 'running' &&
              !s.lane.busy() &&
              b.state !== 'waiting'
            );
          });
          const ready = buildOf(total) as Build;
          expect(ready.state).toBe('ready');
          expect(ready.tidy?.at).toBe(TIDIES ? 'over' : undefined);
          expect(ready.taskId).toBe(taskId);
          expect(ready.rounds[0].session).toBe(
            (stopped as Build).rounds[0].session,
          );
          const task = app.taskOf(ready);
          branch = task?.branch ?? null;
          expect(task?.botSessions?.length).toBeGreaterThanOrEqual(2);
          const whenReady = await read(total);
          out.whenReady = whenReady;
          expect(whenReady.assigned).toBe('me');
          expect(botTags(whenReady.tags)).toHaveLength(2);

          // 3. A person presses twice.
          const [first, second] = await Promise.all([
            s.lane.openPulls(ready.id),
            s.lane.openPulls(ready.id),
          ]);
          if (first.ok) pulls = first.pulls;
          out.opened = first;
          expect(first).toMatchObject({ ok: true });
          expect(second).toEqual(first);
          expect(pulls).toHaveLength(1);
          const [pr] = pulls;
          expect(pr).toMatchObject({ status: 'active', isDraft: false });
          const says = await side.pullText(pr);
          out.pullRequest = says;
          expect(says.text).toContain('Made by the Implementer');
          const afterwards = await read(total);
          out.afterwards = afterwards;
          expect(botTags(afterwards.tags)).toEqual(['implementer-checked']);

          // 4. A comment on the pull request, which the bot takes up.
          if (ANSWERS) {
            const [repoId, id] = [pr.repositoryId, pr.id];
            const head = () =>
              git(clone, 'ls-remote', '--heads', 'origin', branch!).slice(
                0,
                40,
              );
            const headBefore = head();
            await side.comment(
              pr,
              'Please also export `itemCount(lines)` from the same file: the sum of the quantities. Add a test for it.',
            );
            const { bots } = app.settings;
            bots.projects[conn.id].answers = {
              implementer: new Date(began - 60 * 60_000).toISOString(),
            };
            await until(
              'the answer',
              async () => {
                // The clock's timers are this test's.
                if (!s.lane.busy()) await s.tick();
                const b = buildOf(total);
                out.build = b && { ...b, assignedTo: undefined };
                return !s.lane.busy() && b?.asked?.at(-1)?.end != null;
              },
              2000,
            );
            const b = buildOf(total) as Build;
            expect(b.state).toBe('opened');
            expect(b.asked).toMatchObject([{ end: 'answered' }]);
            expect(head()).not.toBe(headBefore);
            expect(git(clone, 'fetch', '-q', 'origin', branch!)).toBe('');
            expect(
              git(clone, 'show', `FETCH_HEAD:order-total-${RUN}.mjs`),
            ).toContain('itemCount');
            // Its own answer is no new comment.
            expect(
              (await real.pulls.asks(place, repoId, id)).asks,
            ).toHaveLength(1);
            const still = await read(total);
            expect(still).toEqual(afterwards);
            return;
          }

          // 5. A second item, let go of while it is built.
          const shout = await side.create(SHOUT);
          made.push(shout);
          const fresh = await read(shout);
          await looked(shout);
          await until('the builder of the second', building(shout));
          const held = await read(shout);
          out.secondWhileBuilding = held;
          expect(held.assigned).toBe('me');
          expect(held.state).not.toBe(fresh.state);
          const second1 = buildOf(shout) as Build;
          const wt = app.taskOf(second1)?.worktreePath as string;
          out.letGo = await s.lane.letGo(second1.id);
          // The builder may have written something by now: then the task stays, and only then.
          const taskStays =
            fs.existsSync(wt) &&
            (git(wt, 'status', '--porcelain') !== '' ||
              git(wt, 'log', '--format=%h', 'origin/main..HEAD') !== '');
          expect(out.letGo).toMatchObject({ ok: true, taskStays });
          const free = await read(shout);
          out.secondLetGo = free;
          // An issue comes on the board with its start, and goes back to the first column of it.
          expect(free).toEqual({
            ...fresh,
            state: fresh.state === 'Open' ? 'Todo' : fresh.state,
          });
          expect(fs.existsSync(wt)).toBe(taskStays);
          expect(s.lane.whyNotFinish(second1.taskId ?? '')).toBeNull();
          expect(s.lane.state()).toMatchObject({ current: null, owed: [] });

          const all = s.builds.all(conn.id);
          const runs = s.store.runs(conn.id);
          out.numbers = {
            buildTokens: all.map((b) => b.rounds.map((r) => r.tokens)),
            buildEur: all.map((b) => b.rounds.map((r) => r.eur)),
            checkTokens: runs.map((r) => r.tokens),
            checkEur: runs.map((r) => r.eur),
            today: s.builds.usedToday('implementer', conn.id).tokens,
            events: app.events.map(([, p]) => p),
            posted,
          };
        } catch (e) {
          out.failed = String(e);
          out.lastLines = lines.slice(-15).map((l) => l.slice(0, 300));
          throw e;
        } finally {
          await quit().catch(() => undefined);
          receiver.close();
          const undo = async (what: string, fn: () => unknown) => {
            try {
              await fn();
            } catch (e) {
              notUndone.push(`${what}: ${String(e)}`);
            }
          };
          if (side) {
            const { conn, tracker, abandon, close } = side;
            // Also one that was made when the press failed later on.
            if (pulls.length === 0 && branch) {
              const found = await tracker.pulls
                .findOpen(
                  {
                    place: conn.project,
                    name: path.basename(side.remote),
                  },
                  branch,
                )
                .catch(() => null);
              if (found) pulls = [found as Build['pulls'][number]];
            }
            for (const p of pulls)
              await undo(`abandon ${p.id}`, () => abandon(p));
            if (branch && fs.existsSync(clone))
              await undo(`delete ${branch}`, () => {
                const has = git(
                  clone,
                  'ls-remote',
                  '--heads',
                  'origin',
                  branch!,
                );
                if (has.trim())
                  git(clone, 'push', '-q', 'origin', '--delete', branch!);
              });
            for (const i of made) {
              await undo(`tag ${i.id}`, () =>
                writeTags(
                  { tracker },
                  { place: conn.project, itemId: i.id, repo: i.repo },
                  (tags) => [
                    ...tags.filter((t) => !t.startsWith('implementer-')),
                    'bot-claim-check',
                  ],
                ),
              );
              await undo(`close ${i.id}`, () => close(i.id));
            }
          }
          const gaps = changes
            .slice(1)
            .map((c, i) => c.at - changes[i].at)
            .toSorted((a, b) => a - b);
          out.live = {
            changes: changes.length,
            shortestGapMs: gaps[0],
            phases: [
              ...new Set(changes.flatMap((c) => c.change.now?.what ?? [])),
            ],
            // The longest of each command that printed.
            outputs: changes
              .flatMap((c) => (c.change.output ? [c.change.output] : []))
              .filter((o, i, all) => o.command !== all[i + 1]?.command),
            logs: fs.existsSync(logs)
              ? fs
                  .readdirSync(logs, { recursive: true, encoding: 'utf8' })
                  .filter((f) => f.endsWith('.jsonl'))
                  .map((f) =>
                    fs.readFileSync(path.join(logs, f), 'utf8').split('\n'),
                  )
              : [],
          };
          out.items = made;
          out.notUndone = notUndone;
          out.minutes = (Date.now() - began) / 60_000;
          const text = JSON.stringify(out, null, 2);
          console.log(text);
          if (process.env.SHELLIE_REAL_BOT_OUT)
            fs.writeFileSync(process.env.SHELLIE_REAL_BOT_OUT, text);
          fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
        }
        expect(notUndone).toEqual([]);
      },
      DEADLINE_MS + 5 * 60_000,
    );
  },
);
