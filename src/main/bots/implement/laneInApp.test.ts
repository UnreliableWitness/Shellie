import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdsLane, isEnded } from '../../../shared/botBuild';
import { renderQuestions } from '../../../shared/botImplement';
import type { BotOnItem } from '../../../shared/botStart';
import { ConnectionSchema } from '../../../shared/types';
import { realGit } from '../../ipc/handlersHarness';
import { runWithInput } from '../../services/prSummary';
import { botGrant, GRANT_BEFORE_BUILDS } from '../../../shared/bots';
import { SETUP_MAX_MS } from '../../../shared/buildLive';
import { finishWaitsWords } from '../../../shared/buildView';
import { adoItems, type AdoItems } from '../../test-helpers/adoItems';
import { startAdoServer, type AdoServer } from '../../test-helpers/adoServer';
import { aDone, aReview, FOUND } from '../../test-helpers/build';
import { buildApp, waitUntil } from '../../test-helpers/buildApp';
import {
  addOrigin,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { NO_WIKI_CLONES } from '../../test-helpers/trackerParts';
import { TrackerRegistry } from '../../trackers/TrackerRegistry';
import { repoBusyFor, type BuildNeeds } from '../startBots';
import { createDraftStore } from '../ask/draftStore';
import { createBotHandlers } from '../botHandlers';
import { GitClient } from '../../services/GitClient';
import { createBuildLive, type BuildTeller } from './buildLive';
import { markOf } from './item';
import { createLiveLogs } from './liveLog';

/** The lane with the app's own handlers, task services, steps, git and bots; only the agents' process is a stand-in. */

const READY = ['triaged', 'size-s', 'risk-low'];
const MODEL = 'claude-code:haiku';
const ORG = 'https://dev.azure.com/acme';

describe('the lane in the app', () => {
  let server: AdoServer;
  let ado: AdoItems;
  beforeEach(async () => {
    realGit();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    server = await startAdoServer();
    ado = adoItems(server, { org: '', project: 'Shop', now: Date.now });
    server.route('GET', '/Shop/_apis/wit/workitemtypes', {
      body: {
        value: [
          { name: 'To Do', category: 'Proposed' },
          { name: 'Doing', category: 'InProgress' },
          { name: 'Done', category: 'Completed' },
        ],
      },
    });
    server.route('GET', '/_apis/connectionData', {
      body: {
        authenticatedUser: {
          id: 'u1',
          providerDisplayName: 'Robin',
          properties: { Account: { $value: 'robin@example.com' } },
        },
      },
    });
    server.route('GET', '/_apis/projects/', {
      body: { visibility: 'private' },
    });
    ado.add(7, {
      'System.WorkItemType': 'Bug',
      'System.Tags': READY.join('; '),
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await server.close();
  });

  type Kind = 'clear' | 'understand' | 'direct' | 'build' | 'tidy' | 'review';
  const app = async (
    o: {
      shadow?: boolean;
      live?: BuildTeller;
      onSaved?: BuildNeeds['onSaved'];
    } = {},
  ) => {
    const web = makeRepo('web');
    addOrigin(web);
    const seen = {
      calls: [] as {
        kind: Kind;
        cwd: string;
        env: Record<string, string | undefined>;
      }[],
    };
    let titled = (_title: string): string | null => null;
    /** What the builder waits for before it writes; a stop ends the wait. */
    const held = { on: false };
    /** What the agent does to its change when it tidies up. */
    let tidies = (_cwd: string): void => undefined;
    const run: typeof runWithInput = async (command, x) => {
      const report =
        /((?:[A-Za-z]:)?[\\/]\S*?[\\/]out[\\/][\w-]+\.(?:json|md))/.exec(
          x.input,
        )?.[1];
      if (!report) return runWithInput(command, x);
      const kind: Kind = report.includes(`${path.sep}review${path.sep}`)
        ? 'review'
        : report.includes(`${path.sep}build${path.sep}`)
          ? x.input.includes('go over the change once and tidy it up')
            ? 'tidy'
            : x.input.includes('Do not build yet')
              ? 'understand'
              : x.input.includes('"result": "steered"')
                ? 'direct'
                : 'build'
          : 'clear';
      seen.calls.push({ kind, cwd: x.cwd, env: { ...x.env } });
      const text = {
        clear: {
          verdict: 'clear',
          criteria: [{ text: 'total.mjs adds up', from: { item: true } }],
          repositories: ['web'],
          approach: 'A new file.',
          questions: [],
        },
        understand: FOUND,
        direct: {
          result: 'steered',
          direction: 'Say in the notes how it adds up.',
          plan: [{ do: 'Write the total.', idea: null }],
        },
        build: aDone({
          criteria: [
            { criterion: 1, did: 'Adds total.mjs.', proof: 'A new test.' },
          ],
        }),
        tidy: { result: 'done', leftAlone: [] },
        review: aReview(),
      }[kind];
      if (kind === 'review')
        Object.assign(text, {
          criteria: [
            {
              criterion: 1,
              met: true,
              says: 'It does.',
              shows: ['total.mjs:1'],
            },
          ],
        });
      const id = `ses-${seen.calls.length}`;
      const say = (line: unknown) => x.onLine?.(JSON.stringify(line));
      say({ type: 'system', subtype: 'init', session_id: id });
      say({
        type: 'assistant',
        session_id: id,
        parent_tool_use_id: null,
        message: {
          id: `m-${id}`,
          model: 'claude-haiku-5-5',
          content: [],
          usage: { input_tokens: 0, output_tokens: 900 },
        },
      });
      if (kind === 'build') {
        while (held.on) {
          if (x.signal?.aborted) throw new Error('stopped');
          await new Promise((r) => setTimeout(r, 10));
        }
        if (!fs.existsSync(path.join(x.cwd, 'total.mjs'))) {
          fs.writeFileSync(
            path.join(x.cwd, 'total.mjs'),
            'export const total = (l) => l.reduce((a, b) => a + b, 0);\n',
          );
          fs.writeFileSync(
            path.join(x.cwd, 'total.test.mjs'),
            "import assert from 'node:assert';\nimport test from 'node:test';\nimport { total } from './total.mjs';\ntest('adds', () => assert.equal(total([1, 2]), 3));\n",
          );
          git(x.cwd, 'add', '-A');
          git(x.cwd, 'commit', '-q', '-m', 'Add the total');
        }
      }
      if (kind === 'tidy') tidies(x.cwd);
      fs.mkdirSync(path.dirname(report), { recursive: true });
      fs.writeFileSync(report, JSON.stringify(text));
      const result = {
        type: 'result',
        subtype: 'success',
        is_error: false,
        session_id: id,
        result: 'done',
        modelUsage: {
          'claude-haiku-5-5': { inputTokens: 0, outputTokens: 1000 },
        },
      };
      say(result);
      return JSON.stringify(result);
    };
    const conn = ConnectionSchema.parse({
      id: 'c1',
      name: 'Shop',
      organizationUrl: ORG,
      project: 'Shop',
      user: 'Robin',
      userUniqueName: 'robin@example.com',
      status: 'ok',
      checkedAt: null,
    });
    // Only an address of Azure DevOps tells who sees a repository; what is asked of it is answered here.
    const toServer: typeof fetch = (url, init) =>
      fetch(String(url).replace(ORG, server.url), init);
    const a = await buildApp({
      conn,
      trackers: (c) =>
        new TrackerRegistry(c, toServer, async () => ['web'], NO_WIKI_CLONES),
      token: async () => 'pat',
      repo: web,
      remote: `${ORG}/Shop/_git/web`,
      model: MODEL,
      run,
      shadow: o.shadow,
      live: o.live,
      onSaved: o.onSaved,
      sessionTitled: (title) => titled(title),
    });
    return {
      ...a,
      conn,
      seen,
      held,
      tidies: (how: typeof tidies) => {
        tidies = how;
        a.settings.bots.projects[conn.id].tidies = ['implementer'];
      },
      titled: (find: typeof titled) => {
        titled = find;
      },
    };
  };
  const kinds = (a: Awaited<ReturnType<typeof app>>) =>
    a.seen.calls.map((c) => c.kind);

  it('builds what the check found clear: task, code, own check, review, ready', async () => {
    const a = await app();
    const s = await a.start();
    await s.tick();
    await waitUntil(
      () => s.builds.all('c1')[0]?.state === 'ready' && !s.lane.busy(),
    );
    const [b] = s.builds.all('c1');
    const task = a.taskOf(b)!;
    expect(kinds(a)).toEqual(['clear', 'understand', 'build', 'review']);
    expect(git(task.worktreePath!, 'log', '--format=%s', '-1').trim()).toBe(
      'Add the total',
    );
    expect(b.rounds[0].checks.filter((c) => c.state !== 'ok')).toEqual([]);
    expect(b.rounds[0].checks.map((c) => c.what)).toContain('tests');
    // Its sessions are the task's in the ledger, and its tokens only its own limit's.
    expect(task.botSessions).toEqual(
      expect.arrayContaining([b.rounds[0].session, b.rounds[0].reviewSession]),
    );
    expect(s.builds.usedToday('implementer', 'c1').tokens).toBe(3000);
    expect(s.store.runs('c1')).toHaveLength(1);
    expect(s.store.runs('c1')[0].tokens).toBe(1000);
    // The agents work outside the bots' folder, whose use is counted by the folder.
    for (const c of a.seen.calls.slice(1))
      expect(c.cwd).not.toContain(`${path.sep}bots${path.sep}`);
    expect(ado.tags(7)).toContain(`implementer-working-${markOf(b.runId)}`);
    expect(
      a.events.filter(([n, p]) => n === 'bot.implement' && p.step === 'review'),
    ).toHaveLength(1);
    await s.bots.quit();
  }, 60_000);

  it.each<[string, (cwd: string) => void, string, string]>([
    [
      'reviews what the agent tidied up',
      (cwd) => {
        fs.writeFileSync(
          path.join(cwd, 'total.mjs'),
          'export const total = (l) => l.reduce((a, b) => a + b);\n',
        );
        git(cwd, 'commit', '-qam', 'Simpler');
      },
      'tidied',
      'Simpler',
    ],
    [
      'reviews the version before when tidying up broke the tests',
      (cwd) => {
        fs.writeFileSync(
          path.join(cwd, 'total.mjs'),
          'export const total = () => 0;\n',
        );
        git(cwd, 'commit', '-qam', 'Too simple');
      },
      'tests',
      'Add the total',
    ],
    [
      'and when it left something uncommitted',
      (cwd) => fs.writeFileSync(path.join(cwd, 'half.mjs'), 'half'),
      'check',
      'Add the total',
    ],
    [
      'and what it had nothing to say of',
      () => undefined,
      'nothing',
      'Add the total',
    ],
  ])(
    '%s',
    async (_, how, came, last) => {
      const a = await app();
      a.tidies(how);
      const s = await a.start();
      await s.tick();
      await waitUntil(
        () => s.builds.all('c1')[0]?.state === 'ready' && !s.lane.busy(),
      );
      const [b] = s.builds.all('c1');
      const wt = a.taskOf(b)!.worktreePath!;
      // The stand-in keeps no sessions, so it is a new one: with what that needs to know.
      expect(kinds(a)).toEqual([
        'clear',
        'understand',
        'build',
        'tidy',
        'review',
      ]);
      expect(b.tidy).toMatchObject({ at: 'over', came, stayed: null });
      // What was a setting is a rule in the brain by now.
      expect(a.settings.bots.projects.c1.tidies).toEqual([]);
      expect(git(wt, 'log', '--format=%s', '-1').trim()).toBe(last);
      expect(git(wt, 'status', '--porcelain')).toBe('');
      expect(b.rounds).toHaveLength(1);
      // The same guards and the same books as a call that builds.
      const [, built, tidied] = a.seen.calls;
      expect(Object.keys(tidied.env).toSorted()).toEqual(
        Object.keys(built.env).toSorted(),
      );
      expect(tidied.cwd).toBe(built.cwd);
      expect(a.taskOf(b)?.botSessions).toContain(b.rounds[0].session);
      expect(s.builds.usedToday('implementer', 'c1').tokens).toBe(4000);
      await s.bots.quit();
    },
    60_000,
  );

  it('tells every phase in its order, with what the commands print, also over a quit', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-live-'));
    const outputs: string[] = [];
    const teller = () =>
      createBuildLive({
        logs: createLiveLogs(root),
        foldersOf: () => ({ folders: [], worktrees: [] }),
        isFollowed: () => true,
        tell: (c) => {
          if (c.output) outputs.push(c.output.lines.join('\n'));
        },
        now: Date.now,
      });
    let live = teller();
    const a = await app({
      // Each start of Shellie has its own.
      live: new Proxy({} as BuildTeller, {
        get: (_, k: keyof BuildTeller) => live[k],
      }),
    });
    await a.h['repos:setOverride'](a.repoId, 'setup', [
      'node -e "console.log(1+1)"',
      'node -e "setTimeout(()=>console.log(40+2),700)"',
    ]);
    a.held.on = true;
    const one = await a.start();
    await one.tick();
    await waitUntil(() => kinds(a).includes('build'));
    await one.bots.quit();
    live = teller();
    const two = await a.start();
    await waitUntil(() => kinds(a).filter((k) => k === 'build').length === 2);
    a.held.on = false;
    await waitUntil(
      () => two.builds.all('c1')[0]?.state === 'ready' && !two.lane.busy(),
    );
    const [b] = two.builds.all('c1');
    const { lines, now } = await live.read(b);
    expect(now).toBeNull();
    const said = lines.map((l) => l.text);
    const order = [
      'Making the worktree',
      'Create branch and worktree',
      'Running the project’s setup',
      'node -e "console.log(1+1)" (1 of 2)',
      'node -e "setTimeout(()=>console.log(40+2),700)" (2 of 2)',
      'Starting the work item',
      'The tests before the change in web: ',
      'Round 1 of at most 3 begins',
      'The builder looks for what is going on',
      'The builder found what is going on',
      // The stand-in keeps none.
      'Its conversation is gone',
      'The builder works, stopped',
      'It was stopped, and goes on later',
      'It goes on',
      'Its conversation is gone',
      'The builder works',
      'The builder says it is done',
      'Looking at the commits',
      'The tests in web: ',
      'Round 1 passed the check',
      'The reviewer reads the change',
      'The review of round 1: nothing to fix',
      'Built and reviewed',
    ];
    expect(said.filter((t) => order.some((o) => t.startsWith(o)))).toEqual(
      order.map((o) => expect.stringContaining(o)),
    );
    expect(lines.filter((l) => l.open)).toEqual([]);
    expect(
      lines.filter((l) => l.kind !== 'mark').every((l) => l.ms !== undefined),
    ).toBe(true);
    expect(outputs.join('\n')).toMatch(/^2$/m);
    // The durations are the build's own.
    expect(b.setupMs).toBeGreaterThan(500);
    expect(b.beforeMs).toBeGreaterThanOrEqual(0);
    expect(b.rounds[0].checkMs).toBeGreaterThan(0);
    await two.bots.quit();
    fs.rmSync(root, { recursive: true, force: true });
  }, 60_000);

  it('ends a setup that takes too long with its commands, and takes the task away', async () => {
    const a = await app();
    await a.h['repos:setOverride'](a.repoId, 'setup', [
      'node -e "console.log(6*7);setTimeout(()=>{},60000)"',
    ]);
    const one = await a.start();
    await one.tick();
    await waitUntil(() => {
      const [x] = one.builds.all('c1');
      return x && a.taskOf(x)?.status === 'ready';
    });
    await one.bots.quit();
    const [b] = one.builds.all('c1');
    const task = a.taskOf(b)!;
    const [tab] = task.terminals.filter((t) => t.setupCommands);
    expect(a.terminals.isRunning(tab.id)).toBe(true);
    // Waited for before the quit, which counts.
    expect(b.setupMs).toBeGreaterThan(0);
    await one.builds.save({ ...b, setupMs: SETUP_MAX_MS - 1500 });
    const two = await a.start();
    await waitUntil(
      () => two.builds.all('c1')[0].state === 'failed' && !a.taskOf(b),
    ).catch(() => {
      const [x] = two.builds.all('c1');
      throw new Error(
        `Still there: ${JSON.stringify([x.state, x.reason, a.taskOf(b)?.status, a.terminals.has(tab.id)])}`,
      );
    });
    expect(two.builds.all('c1')[0].reason).toMatch(
      /^The setup was not done after 60 minutes\./,
    );
    expect(a.terminals.has(tab.id)).toBe(false);
    // Windows can hold the folder a moment longer: then it is on the list of what is cleaned up later.
    expect(
      !fs.existsSync(task.worktreePath!) ||
        a.store.state.discardedCleanup.some(
          (c) => c.worktreePath === task.worktreePath,
        ),
    ).toBe(true);
    expect(ado.tags(7).join()).not.toContain('implementer-working');
    await two.bots.quit();
  }, 60_000);

  it('goes on after a quit in the same task, and Finish is refused and Discard stops it', async () => {
    const a = await app();
    a.held.on = true;
    const one = await a.start();
    await one.tick();
    await waitUntil(() => kinds(a).includes('build'));
    const [{ taskId }] = one.builds.all('c1');
    await one.bots.quit();
    expect(one.builds.all('c1')[0]).toMatchObject({
      state: 'waiting',
      waitsFor: 'restart',
    });

    const two = await a.start();
    await waitUntil(() => kinds(a).filter((k) => k === 'build').length === 2);
    expect(two.builds.all('c1')[0].taskId).toBe(taskId);
    expect(two.lane.whyNotFinish(taskId!)).toBe(
      finishWaitsWords('Implementer', true),
    );
    await expect(
      a.h['tasks:finish'](taskId!, { rows: [] } as never),
    ).rejects.toThrow(finishWaitsWords('Implementer', true));
    expect(two.lane.usesRepo({ id: a.repoId, connectionId: 'c1' })).toBe(true);
    await a.h['tasks:discard'](taskId!);
    await waitUntil(() => two.builds.all('c1')[0].state === 'let-go');
    // The build is kept before the item is written.
    await waitUntil(() => ado.tags(7).includes('implementer-check-failed'));
    expect(ado.tags(7).join()).not.toContain('implementer-working');
    await two.bots.quit();
  }, 60_000);

  it('keeps a session on the task that Shellie was not told of before it stopped', async () => {
    const a = await app();
    a.held.on = true;
    const one = await a.start();
    await one.tick();
    await waitUntil(() => kinds(a).includes('build'));
    await one.bots.quit();
    const [b] = one.builds.all('c1');
    await one.builds.save({ ...b, model: 'lab/m1', agent: 'opencode' });
    a.settings.bots.projects.c1.accepted.implementer = botGrant(
      'implementer',
      'lab/m1',
    );
    a.titled((title) =>
      title === `Shellie bot build ${b.rounds[0].mark}` ? 'lost-1' : null,
    );
    const two = await a.start();
    await waitUntil(
      () => a.taskOf(b)!.botSessions?.includes('lost-1') === true,
    );
    await two.bots.quit();
  }, 60_000);

  it('never asks OpenCode about a build with Claude Code: its database can be broken', async () => {
    const a = await app();
    a.held.on = true;
    const one = await a.start();
    await one.tick();
    await waitUntil(() => kinds(a).includes('build'));
    await one.bots.quit();
    let asked = 0;
    a.titled(() => {
      asked++;
      throw new Error('database disk image is malformed');
    });
    const two = await a.start();
    await waitUntil(() => kinds(a).filter((k) => k === 'build').length === 2);
    expect(asked).toBe(0);
    await two.bots.quit();
  }, 60_000);

  it('a page is there after a restart, and Take over ends the agent before its tab goes on in the session', async () => {
    const ended: string[] = [];
    const a = await app({
      onSaved: (was, now) => {
        if (!isEnded(now) || (was && isEnded(was))) return;
        // Its task and the sessions it had are still there.
        expect(a.taskOf(now)?.botSessions).toContain(now.rounds[0].session);
        ended.push(now.state);
      },
    });
    a.held.on = true;
    const one = await a.start();
    await one.tick();
    await waitUntil(() => kinds(a).includes('build'));
    await one.bots.quit();

    const two = await a.start();
    const opened: { session: string | null; atWork: boolean }[] = [];
    const { handlers } = createBotHandlers({
      store: two.store,
      settings: { get: () => a.settings, updateBotsOf: async () => undefined },
      bots: () => two.bots,
      builds: two.builds,
      tasks: () => a.store.state.tasks,
      repos: () => a.services.repos.list(),
      folders: () => [{ path: a.data, as: 'Shellie’s folder' }],
      sessionExists: () => true,
      openClaude: async (_task, session) => {
        opened.push({ session, atWork: two.lane.busy() });
        return { id: 'tab1', kind: 'claude', label: 'Claude Code' };
      },
      openOpencode: async () => {
        throw new Error('It was Claude Code');
      },
      drafts: createDraftStore(a.data),
      botsDir: a.data,
      git: new GitClient(),
      installId: 'i1',
      connection: () => a.conn,
      tracker: () => null,
      brainOf: () => ({ id: 'b1', name: 'Shop', dir: a.brain, shared: false }),
      usage: () => ({ day: '2026-12-23', tokens: 0, eur: 0 }),
      testModel: async () => null,
      afterBrainCommit: () => undefined,
      changed: () => undefined,
      progress: () => undefined,
      now: Date.now,
    });
    await waitUntil(() => kinds(a).filter((k) => k === 'build').length === 2);
    const { builds, building } = await handlers['bot:get']('c1');
    expect(builds).toMatchObject([
      { state: 'running', canStop: true, canTakeOver: true, canGoOn: false },
    ]);
    expect(building?.current).toMatchObject({ here: true, going: true });
    expect(builds[0].repositories).toMatchObject([
      { name: 'web', branch: expect.any(String), workspaceId: 'home' },
    ]);
    const [b] = two.builds.all('c1');
    const task = a.taskOf(b)!;
    const text = JSON.stringify(builds);
    expect(text).not.toContain(task.worktreePath);
    expect(text).not.toContain(b.rounds[0].session);
    expect(await handlers['bot:work']()).toMatchObject({
      [task.id]: { state: 'busy' },
    });

    const r = await handlers['build:takeOver']('c1', b.id);
    expect(r).toMatchObject({ ok: true, taskId: task.id, goesOn: true });
    expect(opened).toEqual([{ session: b.rounds[0].session, atWork: false }]);
    // Pressed again, it is the same task and session.
    expect(await handlers['build:takeOver']('c1', b.id)).toEqual(r);
    expect(opened).toEqual([opened[0], opened[0]]);
    expect(ended).toEqual([]);
    expect(two.builds.get(b.id)?.steers).toHaveLength(1);
    expect(await two.lane.keep(b.id)).toMatchObject({ ok: true });
    expect((await handlers['bot:get']('c1')).builds[0].canOpenTab).toBe(true);
    expect(await handlers['build:takeOver']('c1', b.id)).toEqual(r);
    expect(await handlers['build:letGo']('c1', b.id)).toMatchObject({
      ok: false,
    });
    expect(await handlers['bot:work']()).toEqual({});
    expect(ended).toEqual(['taken-over']);
    await two.bots.quit();
  }, 60_000);

  it('takes a build back with what a person committed, amended and left in the task', async () => {
    const a = await app();
    a.held.on = true;
    const s = await a.start();
    await s.tick();
    await waitUntil(() => kinds(a).includes('build'));
    const [{ id }] = s.builds.all('c1');
    expect(await s.lane.takeOver(id)).toMatchObject({ ok: true });
    const wt = a.taskOf(s.builds.get(id)!)!.worktreePath!;
    commitFile(wt, 'first.md', 'one', 'First');
    commitFile(wt, 'second.md', 'one', 'Not good yet');
    git(wt, 'commit', '-q', '--amend', '-m', 'Second');
    fs.writeFileSync(path.join(wt, 'notes.md'), 'It adds up.\n');
    a.held.on = false;
    const order: string[] = [];
    expect(
      await s.lane.handBack(id, {
        note: null,
        wrote: async () => false,
        closeTabs: async () => void order.push(...kinds(a)),
      }),
    ).toEqual({ ok: true, asWas: false });
    await waitUntil(
      () => s.builds.get(id)?.state === 'ready' && !s.lane.busy(),
    );
    // The bot's next call came after the tab was gone.
    expect(order).toEqual(['clear', 'understand', 'build']);
    expect(kinds(a).slice(3)).toEqual(['direct', 'build', 'review']);
    const b = s.builds.get(id)!;
    expect(b.steers).toMatchObject([
      {
        commits: ['web: Second', 'web: First'],
        files: ['web/notes.md'],
        changed: true,
        direction: 'Say in the notes how it adds up.',
      },
    ]);
    // The builder committed the file, so nothing is said of it.
    expect(git(wt, 'show', '--name-only', '--format=', 'HEAD')).toContain(
      'notes.md',
    );
    expect(b.rounds).toHaveLength(2);
    expect(b.rounds[1].checks.filter((c) => c.state !== 'ok')).toEqual([]);
    await s.bots.quit();
  }, 60_000);

  it('runs a check beside a build, and what the build used is not in the limit of the project', async () => {
    const a = await app();
    a.held.on = true;
    // The first check used 1000 and the build 1900 by now; together they would leave nothing.
    a.settings.bots.projects.c1.limit = { kind: 'tokens', perDay: 1500 };
    const s = await a.start();
    await s.tick();
    await waitUntil(
      () => s.builds.usedToday('implementer', 'c1').tokens === 1900,
    );
    ado.add(8, { 'System.Tags': 'size-l' });
    expect(s.lane.busy()).toBe(true);
    const beside = await s.bots.tryItem('c1', 'implementer', 8);
    expect(beside.outcome).toBe('tried');
    expect(s.lane.busy()).toBe(true);
    expect(s.builds.all('c1')).toHaveLength(1);
    await s.bots.quit();
  }, 60_000);

  it.each([false, true])(
    'with an OK from before it could build it checks and builds nothing, and live builds the clear item after the new OK (practising: %s)',
    async (shadow) => {
      const a = await app({ shadow });
      const project = a.settings.bots.projects.c1;
      project.accepted.implementer = GRANT_BEFORE_BUILDS;
      const s = await a.start();
      const { rev } = ado.items.get(7)!;
      await s.tick();
      await waitUntil(() => s.store.runs('c1')[0]?.outcome);
      await s.bots.lookNow('c1');
      await s.tick();
      expect(kinds(a)).toEqual(['clear']);
      expect(s.builds.all('c1')).toEqual([]);
      expect(a.store.state.tasks).toEqual([]);
      if (shadow) expect(ado.items.get(7)!.rev).toBe(rev);
      else expect(ado.tags(7)).toContain('implementer-clear');
      if (shadow) return await s.bots.quit();

      project.accepted.implementer = botGrant('implementer');
      await s.bots.lookNow('c1');
      await waitUntil(
        () => s.builds.all('c1')[0]?.state === 'ready' && !s.lane.busy(),
      );
      await s.bots.quit();
    },
    60_000,
  );

  it('practises on a clear item without a write, once a day', async () => {
    const a = await app({ shadow: true });
    const s = await a.start();
    const rev = ado.items.get(7)!.rev;
    await s.tick();
    await s.bots.lookNow('c1');
    await waitUntil(
      () => s.builds.all('c1')[0]?.state === 'ready' && !s.lane.busy(),
    );
    const [b] = s.builds.all('c1');
    expect(b.practising).toBe(true);
    expect(ado.items.get(7)!.rev).toBe(rev);
    expect(ado.items.get(7)!.fields['System.State']).toBe('To Do');
    expect(s.builds.practisedToday()).toBe(true);
    await s.bots.quit();
  }, 60_000);

  const building = async () => {
    const a = await app();
    a.held.on = true;
    const s = await a.start();
    await s.tick();
    await waitUntil(() => kinds(a).includes('build'));
    const [b] = s.builds.all('c1');
    return { a, s, id: b.id, task: a.taskOf(b)! };
  };

  it('Let go takes the empty task away through the app’s own Discard, and the item is new again', async () => {
    const { a, s, id, task } = await building();
    expect(await s.lane.letGo(id)).toEqual({
      ok: true,
      taskStays: false,
      removedLater: false,
    });
    expect(a.store.state.tasks).toEqual([]);
    expect(fs.existsSync(task.worktreePath)).toBe(false);
    expect(
      git(
        task.worktreePath.replace(/\.worktrees.*$/, ''),
        'branch',
        '--list',
        task.branch,
      ),
    ).toBe('');
    expect(ado.tags(7).join()).not.toContain('implementer');
    await s.bots.quit();
  }, 60_000);

  it('Let go leaves a task with a person’s file or with commits, also while git fails', async () => {
    const { a, s, id, task } = await building();
    fs.writeFileSync(path.join(task.worktreePath, 'mine.txt'), 'x');
    git(task.worktreePath, 'commit', '-q', '--allow-empty', '-m', 'Mine');
    const git0 = a.services.git;
    // What Discard asks counts nothing then, and it goes on: that must never be enough here.
    vi.spyOn(git0, 'branchCommits').mockRejectedValue(new Error('git failed'));
    vi.spyOn(git0, 'summary').mockRejectedValue(new Error('git failed'));
    vi.spyOn(git0, 'untouched').mockRejectedValue(new Error('git failed'));
    expect(await s.lane.letGo(id)).toEqual({
      ok: true,
      taskStays: true,
      removedLater: false,
    });
    await s.tick();
    expect(a.taskOf({ taskId: task.id })).toBeDefined();
    expect(fs.existsSync(path.join(task.worktreePath, 'mine.txt'))).toBe(true);
    await s.bots.quit();
  }, 60_000);

  it('a repository is not to be removed while a bot reads it or a build works in it', async () => {
    const { a, s, id } = await building();
    const repo = { id: a.repoId, connectionId: 'c1' };
    expect(repoBusyFor(s.bots, repo)).toContain('The Implementer is building');
    expect(repoBusyFor(s.bots, { id: 'x', connectionId: 'c2' })).toBeNull();
    expect(
      repoBusyFor(
        { lane: null, running: () => ({ project: 'c1' }) as never },
        repo,
      ),
    ).toContain('A bot is running');
    expect(repoBusyFor(null, repo)).toBeNull();
    await s.lane.keep(id);
    expect(repoBusyFor(s.bots, repo)).toBeNull();
    await s.bots.quit();
  }, 60_000);

  it('the other bots go on when the file with the builds cannot be read', async () => {
    const a = await app();
    // Not a file: reading it fails, as it does without the right to.
    fs.mkdirSync(path.join(a.data, 'bots', 'builds.json'), { recursive: true });
    const s = await a.start({ unread: true });
    expect(s.bots.lane).toBeNull();
    expect(s.bots.buildsUnread).toMatch(/EISDIR/);
    await s.tick();
    await waitUntil(() => s.store.runs('c1').length === 1);
    expect(kinds(a)).toEqual(['clear']);
    await s.bots.quit();
  }, 60_000);

  it('stops before the next agent when a repository of the task became public', async () => {
    const { a, s, id } = await building();
    await s.bots.quit();
    server.route('GET', '/_apis/projects/', { body: { visibility: 'public' } });
    const two = await a.start();
    await waitUntil(() => two.builds.get(id)?.waitsFor === 'person');
    expect(two.builds.get(id)?.reason).toContain('web is public');
    expect(kinds(a)).toEqual(['clear', 'understand', 'build']);
    await two.bots.quit();
  }, 60_000);

  describe('an item a person starts the bot on', () => {
    type App = Awaited<ReturnType<typeof app>>;
    type Started = Awaited<ReturnType<App['start']>>;
    /** What the windows ask, and what they are told of the rows. */
    const window = (a: App, s: Started) => {
      const rows: BotOnItem[][] = [];
      const { handlers } = createBotHandlers({
        store: s.store,
        settings: {
          get: () => a.settings,
          updateBotsOf: async () => undefined,
        },
        bots: () => s.bots,
        builds: s.builds,
        tasks: () => a.store.state.tasks,
        repos: () => a.services.repos.list(),
        onItems: (items) => rows.push(items),
        drafts: createDraftStore(a.data),
        botsDir: a.data,
        git: new GitClient(),
        installId: 'i1',
        connection: () => a.conn,
        tracker: () => null,
        brainOf: () => ({
          id: 'b1',
          name: 'Shop',
          dir: a.brain,
          shared: false,
        }),
        usage: () => ({ day: '2026-12-23', tokens: 0, eur: 0 }),
        testModel: async () => null,
        afterBrainCommit: () => undefined,
        changed: () => undefined,
        progress: () => undefined,
        now: Date.now,
      });
      return {
        handlers,
        said: () => [...new Set(rows.flat().map((r) => `${r.bot} ${r.does}`))],
        press: (itemId: number) =>
          handlers['bot:start']('c1', 'implementer', {
            itemId,
            repo: null,
            title: `Item ${itemId}`,
          }),
      };
    };
    const ready = (s: Started, itemId: number) =>
      waitUntil(
        () =>
          s.builds
            .all('c1')
            .some((b) => b.item.itemId === itemId && b.state === 'ready') &&
          !s.lane.busy(),
      );
    beforeEach(() => {
      // Not triaged, large, a type the bot does not take, and older than the bot.
      for (const id of [8, 9])
        ado.add(id, {
          'System.WorkItemType': 'Feature',
          'System.Tags': 'size-l',
          'System.CreatedDate': '2020-01-01T00:00:00Z',
        });
    });

    it('goes from the press to ready, without a look', async () => {
      const a = await app();
      const s = await a.start();
      const w = window(a, s);
      const item = { itemId: 8, repo: null };
      expect(await w.handlers['bot:startable']('c1', item)).toEqual([
        {
          botId: 'implementer',
          name: 'Implementer',
          kind: 'implementer',
          practising: false,
          why: null,
        },
      ]);
      expect(await w.press(8)).toEqual({ ok: true });
      await waitUntil(() => s.store.runs('c1')[0]);
      expect(await w.handlers['bot:onItems']()).toMatchObject([
        { itemId: 8, state: 'busy', does: 'checks it' },
      ]);
      await ready(s, 8);
      expect(kinds(a)).toEqual(['clear', 'understand', 'build', 'review']);
      const [b] = s.builds.all('c1');
      expect(b).toMatchObject({ practising: false, person: true });
      expect(ado.tags(8)).toContain(`implementer-working-${markOf(b.runId)}`);
      expect(w.said()).toContain('Implementer checks it');
      // From here on the row shows its task.
      expect(await w.handlers['bot:onItems']()).toEqual([]);
      expect(await w.handlers['bot:work']()).toMatchObject({
        [b.taskId!]: { state: 'waiting', yours: true },
      });
      expect((await w.handlers['bot:startable']('c1', item))[0].why).toBe(
        'The item has a task on this computer.',
      );
      expect(
        a.events
          .filter(([name]) => name === 'bot.implement')
          .every(([, p]) => p.person === true),
      ).toBe(true);
      await s.bots.quit();
    }, 60_000);

    it('practising: the second waits for the first, also over a restart, and nothing on the items changes', async () => {
      const a = await app({ shadow: true });
      const revs = [8, 9].map((id) => ado.items.get(id)!.rev);
      a.held.on = true;
      const one = await a.start();
      const first = window(a, one);
      await first.press(8);
      await waitUntil(() => kinds(a).includes('build'));
      expect(await first.press(9)).toEqual({ ok: true });
      expect(await first.press(9)).toMatchObject({ ok: false });
      await waitUntil(() =>
        first.said().includes('Implementer waits, next in line'),
      );
      await one.bots.quit();

      const two = await a.start();
      const w = window(a, two);
      expect(await w.handlers['bot:onItems']()).toMatchObject([
        { itemId: 9, state: 'waits', off: 'queue' },
      ]);
      a.held.on = false;
      // The second goes by itself once the first is ready.
      await ready(two, 9);
      expect(two.builds.all('c1').map((b) => b.state)).toEqual([
        'ready',
        'ready',
      ]);
      expect(two.builds.all('c1').every((b) => b.practising)).toBe(true);
      expect(two.builds.practisedToday()).toBe(false);
      expect([8, 9].map((id) => ado.items.get(id)!.rev)).toEqual(revs);
      await two.bots.quit();
    }, 90_000);

    it('a stop during its check ends it, and the row says so until it is put away', async () => {
      const a = await app();
      const s = await a.start();
      const w = window(a, s);
      await w.press(8);
      await waitUntil(() => s.bots.running());
      await w.handlers['bot:stop']('c1');
      await waitUntil(() => s.store.wishes('c1')[0]?.ended);
      const [row] = await w.handlers['bot:onItems']();
      expect(row).toMatchObject({ does: 'was stopped', off: 'row' });
      await w.handlers['bot:startOff']('c1', row);
      expect(await w.handlers['bot:onItems']()).toEqual([]);
      expect(ado.tags(8)).toEqual(['size-l']);
      await s.bots.quit();
    }, 60_000);

    it('a crash right after its claim, or its question, does not keep it from the item', async () => {
      const a = await app();
      const one = await a.start();
      const w = window(a, one);
      a.held.on = true;
      await w.press(9);
      await waitUntil(() => kinds(a).includes('build'));
      expect(await w.press(8)).toEqual({ ok: true });
      const [, wish] = one.store.wishes('c1');
      await one.bots.quit();
      ado.items.get(8)!.fields['System.Tags'] =
        `implementer-checking; implementer-checking-${wish.claim}`;
      a.held.on = false;
      const two = await a.start();
      await ready(two, 8);
      expect(ado.tags(8).join()).not.toContain('checking');
      await two.bots.quit();
    }, 90_000);

    it('without the file of the builds the Implementer is there, with why it cannot start', async () => {
      const a = await app();
      fs.mkdirSync(path.join(a.data, 'bots', 'builds.json'), {
        recursive: true,
      });
      const s = await a.start({ unread: true });
      const [bot] = await s.bots.startable('c1', { itemId: 8, repo: null });
      expect(bot.why).toMatch(/builds on this computer could not be read/);
      await s.bots.quit();
    }, 60_000);
  });

  describe('an answered item in a repository whose setup fails', () => {
    afterEach(() => vi.useRealTimers());
    it('is checked once in three hours, and built when the settings change', async () => {
      const a = await app();
      await a.h['repos:setOverride'](a.repoId, 'setup', ['exit 3']);
      const quiet = new Date(Date.now() - 30 * 60_000).toISOString();
      const asked = renderQuestions({
        approach: null,
        questions: [{ question: 'Which?', why: 'w', otherwise: 'The first.' }],
      });
      const item = ado.items.get(7)!;
      item.fields['System.Tags'] = [...READY, 'implementer-asked'].join('; ');
      item.comments.push(
        {
          text: asked,
          by: 'Robin',
          at: new Date(Date.now() - 60 * 60_000).toISOString(),
        },
        { text: 'The second.', by: 'Robin', at: quiet },
      );
      const began = Date.now();
      // Before the start, which keeps the clock it finds.
      vi.useFakeTimers({ toFake: ['Date'], now: began });
      const s = await a.start();
      const went = () =>
        JSON.stringify(
          s.builds
            .all('c1')
            .map((b) => [
              b.state,
              b.reason,
              b.setUp,
              b.endedAt && (Date.parse(b.endedAt) - began) / 60_000,
            ]),
        );
      for (let min = 0; min <= 180; min += 6) {
        vi.setSystemTime(began + min * 60_000);
        // Also what runs every minute: on Windows a task whose folder is still in use goes a little later.
        await s.tick();
        await s.bots.lookNow('c1');
        // Also one that is handed over and did not begin: the clock stands still until it ended.
        await waitUntil(
          () => !s.lane.busy() && !s.builds.all('c1').some(holdsLane),
          60_000,
        ).catch(() => {
          throw new Error(`After ${min} min: ${went()}`);
        });
      }
      expect(kinds(a)).toEqual(['clear']);
      // Once, and once more after the hour's rest; from then on it waits for a person or other settings.
      expect(
        s.builds.all('c1').map((b) => [b.state, b.marks]),
        went(),
      ).toEqual([
        ['failed', ['implementer-clear']],
        ['failed', ['implementer-clear']],
      ]);
      expect(ado.tags(7)).toEqual([...READY, 'implementer-clear']);
      await a.h['repos:setOverride'](a.repoId, 'setup', []);
      vi.setSystemTime(began + 190 * 60_000);
      await s.bots.lookNow('c1');
      await s.tick();
      await waitUntil(
        () => s.builds.all('c1')[0]?.state === 'ready' && !s.lane.busy(),
        60_000,
      ).catch(() => {
        throw new Error(`After the settings changed: ${went()}`);
      });
      expect(kinds(a)).toEqual(['clear', 'understand', 'build', 'review']);
      await s.bots.quit();
    }, 240_000);
  });
});
