import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionSchema } from '../../../shared/types';
import { realGit } from '../../ipc/handlersHarness';
import { runWithInput } from '../../services/prSummary';
import { botGrant, GRANT_BEFORE_BUILDS } from '../../../shared/bots';
import { SETUP_MAX_MS } from '../../../shared/buildLive';
import { finishWaitsWords } from '../../../shared/buildView';
import { adoItems, type AdoItems } from '../../test-helpers/adoItems';
import { startAdoServer, type AdoServer } from '../../test-helpers/adoServer';
import { aDone, aReview } from '../../test-helpers/build';
import { buildApp, waitUntil } from '../../test-helpers/buildApp';
import { addOrigin, git, makeRepo } from '../../test-helpers/gitRepo';
import { NO_WIKI_CLONES } from '../../test-helpers/trackerParts';
import { TrackerRegistry } from '../../trackers/TrackerRegistry';
import { repoBusyFor } from '../startBots';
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

  type Kind = 'clear' | 'build' | 'review';
  const app = async (o: { shadow?: boolean; live?: BuildTeller } = {}) => {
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
    const run: typeof runWithInput = async (command, x) => {
      const report =
        /((?:[A-Za-z]:)?[\\/]\S*?[\\/]out[\\/][\w-]+\.(?:json|md))/.exec(
          x.input,
        )?.[1];
      if (!report) return runWithInput(command, x);
      const kind: Kind = report.includes(`${path.sep}review${path.sep}`)
        ? 'review'
        : report.includes(`${path.sep}build${path.sep}`)
          ? 'build'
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
        build: aDone({
          criteria: [
            { criterion: 1, did: 'Adds total.mjs.', proof: 'A new test.' },
          ],
        }),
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
      sessionTitled: (title) => titled(title),
    });
    return {
      ...a,
      conn,
      seen,
      held,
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
    expect(kinds(a)).toEqual(['clear', 'build', 'review']);
    expect(git(task.worktreePath!, 'log', '--format=%s', '-1').trim()).toBe(
      'Add the total',
    );
    expect(b.rounds[0].checks.filter((c) => c.state !== 'ok')).toEqual([]);
    expect(b.rounds[0].checks.map((c) => c.what)).toContain('tests');
    // Its sessions are the task's in the ledger, and its tokens only its own limit's.
    expect(task.botSessions).toEqual(
      expect.arrayContaining([b.rounds[0].session, b.rounds[0].reviewSession]),
    );
    expect(s.builds.tokensToday('implementer', 'c1')).toBe(2000);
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
      'The builder works, stopped',
      'It was stopped, and goes on later',
      'It goes on',
      // The stand-in keeps none.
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
    );
    expect(two.builds.all('c1')[0].reason).toMatch(
      /^The setup was not done after 60 minutes\./,
    );
    expect(a.terminals.has(tab.id)).toBe(false);
    expect(fs.existsSync(task.worktreePath!)).toBe(false);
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
    expect(ado.tags(7)).toContain('implementer-check-failed');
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
    const a = await app();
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
    expect((await handlers['bot:get']('c1')).builds[0].canOpenTab).toBe(true);
    expect(await handlers['build:takeOver']('c1', b.id)).toEqual(r);
    expect(opened).toEqual([opened[0], opened[0]]);
    expect(await handlers['build:letGo']('c1', b.id)).toMatchObject({
      ok: false,
    });
    expect(await handlers['bot:work']()).toEqual({});
    await two.bots.quit();
  }, 60_000);

  it('runs a check beside a build, and what the build used is not in the limit of the project', async () => {
    const a = await app();
    a.held.on = true;
    // The first check used 1000 and the build 900 by now; together they would leave nothing.
    a.settings.bots.projects.c1.limit = { kind: 'tokens', perDay: 1500 };
    const s = await a.start();
    await s.tick();
    await waitUntil(() => s.builds.tokensToday('implementer', 'c1') === 900);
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
    await s.lane.takeOver(id);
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
    expect(kinds(a)).toEqual(['clear', 'build']);
    await two.bots.quit();
  }, 60_000);
});
