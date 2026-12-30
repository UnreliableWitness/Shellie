import { NO_PAST } from '../../shared/botPast';
import { buildKey, buildMark } from '../../shared/botFix';
import { prKey } from '../../shared/botPr';
import { NEWER_CHECKED, NEWER_DONE, NEWER_GOING } from '../../shared/botRetry';
import { mergedMark } from '../../shared/botWiki';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NO_PRICE,
  botGrant,
  botSeen,
  botsOf,
  defaultBots,
  defaultBotsAll,
  NEW_BOT,
  parseBotPage,
  renderBotPage,
  starterBlocks,
  type BotPage,
  type BotsAll,
  type BotsSettings,
  withComputerLimit,
  ownLimitOf,
} from '../../shared/bots';
import { BOT_NAME_MAX } from '../../shared/botAsk';
import { BOT_REFUSALS } from '../../shared/botView';
import { PROJECT_PAGE, writeProjectPage } from '../../shared/projectPages';
import type { RunInput } from '../brain/runRecorder';
import type { Connection } from '../../shared/types';
import { AdoClient } from '../services/AdoClient';
import { GitClient } from '../services/GitClient';
import { adoItems, type AdoItems } from '../test-helpers/adoItems';
import { testTask } from '../test-helpers/task';
import { aBuild } from '../test-helpers/build';
import { startAdoServer, type AdoServer } from '../test-helpers/adoServer';
import { cleanupTempRepos, git, makeRepo } from '../test-helpers/gitRepo';
import { realGitFor } from '../test-helpers/useFakeGit';
import { AzureDevOpsTracker } from '../trackers/AzureDevOpsTracker';
import { TrackerTeamUnread } from '../trackers/TrackerError';
import { inParts, overlay } from '../test-helpers/trackerParts';
import {
  createBotHandlers,
  modelCost,
  type BotHandlerDeps,
} from './botHandlers';
import type { KeeperProposal } from '../../shared/botKeeper';
import { noteRun, readKeeper } from './keeper/store';
import { BotStore, type BotRun } from './BotStore';
import { saveBot } from './pages';
import { withBrainGit } from '../brain/gitMutex';
import { BotCallFailed } from './opencodeBot';
import type { Bots } from './startBots';
import type { AskCall } from './ask/askBot';
import { createDraftStore } from './ask/draftStore';
import { prMarksOf } from '../trackers/azure/prLock';

const MODEL = 'opencode/glm-5.3';
const OTHER = 'claude-code:sonnet';
/** A model Shellie has no price for. */
const UNPRICED = 'local/unknown-model';
const P = 'c1';
const NOW = Date.parse('2026-12-05T10:00:00Z');
const connection = {
  id: P,
  name: 'Fenix',
  organizationUrl: 'https://dev.azure.com/acme',
  project: 'Shellie',
  user: 'Dries Hoebeke',
} as Connection;

let server: AdoServer;
let ado: AdoItems;
let store: BotStore;
let data: string;
let brain: string | null;
let all: BotsAll;
let scheduler: ReturnType<typeof fakeScheduler>;
let changed: number;
let sent: string[];
let steps: { project: string; runId: string | null; step: string }[];
let testAnswer: { message: string } | null;

type Running = ReturnType<Bots['running']>;
const fakeScheduler = () => {
  const s = {
    now: null as Running,
    looked: [] as string[],
    waits: false,
    /** Why a bot is held, by its id; the others are not. */
    held: {} as Record<string, ReturnType<Bots['holdOfBot']>>,
    forgotten: [] as Parameters<Bots['forget']>[2][],
    dropped: [] as string[],
    /** The tests on finished items that were started and stopped. */
    past: [] as string[],
    stopped: 0,
    stoppedBy: [] as unknown[],
    tries: [] as {
      project: string;
      botId: string;
      itemId: number;
      repo?: string;
    }[],
    endTry: null as ((r: Awaited<ReturnType<Bots['tryItem']>>) => void) | null,
    posted: [] as string[],
    postAnswer: { ok: true } as Awaited<ReturnType<Bots['postTry']>>,
    drafts: [] as ({ name: string; job: string } | undefined)[],
    fresh: [] as (BotPage | undefined)[],
    /** Whether something has the turn: an ask then waits until `turn` is called. */
    busy: false,
    turn: null as (() => void) | null,
    /** What the ask's agent does: by default it writes nothing. */
    askCall: (async () => undefined) as AskCall,
    asked: [] as Parameters<AskCall>[0][],
  };
  const bots = {
    status: () => ({ wait: 'nothing-new' as const, broken: [] }),
    running: () => s.now,
    secondHold: () => null,
    holdOfBot: (_project: string, bot: { id: string }) =>
      s.held[bot.id] ?? { hold: null, reason: null },
    stopRun: async (by?: unknown) => {
      s.stopped += 1;
      s.stoppedBy.push(by);
      s.now = null;
    },
    lookNow: async (project: string) => {
      s.looked.push(project);
    },
    dropBot: async (project: string, botId: string) => {
      s.dropped.push(`${project} ${botId}`);
    },
    waits: () => s.waits,
    forget: (
      _project: string,
      _botId: string,
      target: Parameters<Bots['forget']>[2],
    ) => {
      s.forgotten.push(target);
    },
    past: {
      view: async () => NO_PAST,
      start: async (project: string, o: { bot: BotPage; again: boolean }) => {
        s.past.push(`${project} ${o.bot.id} ${o.again}`);
      },
      stop: (project: string) => {
        s.past.push(`stop ${project}`);
      },
    },
    busy: () => s.busy,
    alone: async <T>(
      _project: string,
      _abort: AbortController,
      fn: () => Promise<T>,
    ) => {
      if (s.busy) await new Promise<void>((resolve) => (s.turn = resolve));
      return fn();
    },
    askCall: () => (o: Parameters<AskCall>[0]) => {
      s.asked.push(o);
      return s.askCall(o);
    },
    tryItem: (
      project: string,
      botId: string,
      itemId: number,
      draft?: { name: string; job: string },
      fresh?: BotPage,
      repo: string | null = null,
    ) => {
      s.drafts.push(draft);
      s.fresh.push(fresh);
      s.tries.push({ project, botId, itemId, ...(repo ? { repo } : {}) });
      return new Promise<Awaited<ReturnType<Bots['tryItem']>>>((resolve) => {
        s.endTry = resolve;
      });
    },
    postTry: async (_project: string, runId: string) => {
      s.posted.push(runId);
      return s.postAnswer;
    },
    runLog: async (project: string, runId: string) => ({
      log: `log of ${project}/${runId}`,
      truncated: false,
      output: null,
      outFiles: [],
    }),
  } as unknown as Bots;
  return { s, bots };
};

const deps = (over: Partial<BotHandlerDeps> = {}): BotHandlerDeps => ({
  store,
  settings: {
    get: () => ({ bots: all }),
    updateBotsOf: async (id, fn) => {
      all = { projects: { ...all.projects, [id]: fn(botsOf(all, id)) } };
    },
  },
  bots: () => scheduler.bots,
  drafts: createDraftStore(path.join(data, 'bots')),
  botsDir: path.join(data, 'bots'),
  git: new GitClient(),
  installId: 'install-me',
  connection: (id) => (id === P ? connection : null),
  tracker: () =>
    new AzureDevOpsTracker(
      new AdoClient(server.url, async () => 'pat'),
      connection.organizationUrl,
    ),
  brainOf: () =>
    brain ? { id: 'b1', name: 'Fenix', dir: brain, shared: true } : null,
  usage: () => ({ day: '2026-12-05', tokens: 41_200, eur: 0.1 }),
  testModel: async () => testAnswer,
  afterBrainCommit: (id) => sent.push(id),
  changed: () => (changed += 1),
  progress: (p) => steps.push(p),
  now: () => NOW,
  ...over,
});
const api = (over: Partial<BotHandlerDeps> = {}) =>
  createBotHandlers(deps(over));
const h = (over: Partial<BotHandlerDeps> = {}) => api(over).handlers;
const set = (s: Partial<BotsSettings>) => {
  all = { projects: { [P]: { ...botsOf(all, P), ...s } } };
};
/** Shellie switches the bots off by itself after five failures in a row. */
const switchedOff = async (reason: string) => {
  for (let i = 0; i < 5; i += 1) await store.setupFailed(P, reason);
};
const tested = () => set({ model: MODEL, testedModel: MODEL });
const page = (id: string) =>
  parseBotPage(id, git(brain!, 'show', `HEAD:bots/${id}.md`));
/** What the page a colleague ticks shows of a bot, as the screen sends it back. */
const seen = (id: string) => {
  const p = page(id);
  if (!p.ok) throw new Error(`bots/${id}.md cannot be read`);
  return botSeen(p.bot);
};
const jobOf = (id: string) => {
  const p = page(id);
  if (!p.ok) throw new Error(`bots/${id}.md cannot be read`);
  return p.bot.job;
};
const seenAll = async () =>
  Object.fromEntries(
    (await h()['bot:get'](P)).bots.map((b) => [b.bot.id, botSeen(b.bot)]),
  );
const run = (over: Partial<BotRun>): BotRun => ({
  id: 'r1',
  botId: 'triage',
  itemId: 7,
  itemTitle: 'Export fails',
  startedAt: '2026-12-05T09:00:00.000Z',
  endedAt: '2026-12-05T09:01:00.000Z',
  outcome: 'posted',
  reason: null,
  sessionId: null,
  model: MODEL,
  tokens: 9400,
  eur: 0.03,
  report: null,
  comment: null,
  notes: [],
  read: [],
  posted: true,
  feedback: null,
  ...over,
});
const report = (risk: 'low' | 'high') => ({
  size: 'm' as const,
  risk,
  summary: 'It is.',
  brain: [],
  code: [],
  closeTo: [],
  missing: [],
  dropped: 0,
});

// One real-git happy path for bots (a page added, saved and read back as committed); the rest of the file runs on
// the in-memory git, and the bots' git reads keep their real-git tests (committed, pages, teamPause).
realGitFor('adding a bot and its job');

beforeEach(async () => {
  server = await startAdoServer();
  ado = adoItems(server, { org: '', project: 'Shellie', now: () => NOW });
  brain = makeRepo('brain');
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-bothandlers-')),
  );
  store = new BotStore(data);
  await store.load();
  all = defaultBotsAll();
  scheduler = fakeScheduler();
  changed = 0;
  sent = [];
  steps = [];
  testAnswer = null;
});
afterEach(async () => {
  await server.close();
  cleanupTempRepos();
  fs.rmSync(data, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

describe('adding a bot and its job', () => {
  it('adds the Triage bot to the brain with the shipped job', async () => {
    await h()['bot:add'](P);
    const p = page('triage');
    expect(p).toMatchObject({
      ok: true,
      bot: {
        name: 'Triage',
        kind: 'triage',
        since: '2026-12-05T10:00:00.000Z',
      },
    });
    expect(git(brain!, 'log', '-1', '--format=%s').trim()).toBe(
      'Brain: bot triage',
    );
    expect(git(brain!, 'log', '-1', '--format=%an').trim()).toBe(
      'Dries Hoebeke',
    );
    expect(sent).toEqual(['b1']);
    expect(changed).toBeGreaterThan(0);
  });
  it('refuses a second one, and a project without a brain', async () => {
    await h()['bot:add'](P);
    await expect(h()['bot:add'](P)).rejects.toThrow(BOT_REFUSALS.exists);
    brain = null;
    await expect(h()['bot:add'](P)).rejects.toThrow(BOT_REFUSALS.brain);
  });
  it('saves a changed job as typed and keeps since', async () => {
    await h()['bot:add'](P);
    const job = 'Rate it.\n\n<b>Be brief</b> & plain.';
    await h({ now: () => NOW + 60_000 })['bot:saveJob'](
      P,
      'triage',
      `${job}\n`,
      jobOf('triage'),
    );
    const p = page('triage');
    expect(p.ok && p.bot.job).toBe(job);
    expect(p.ok && p.bot.since).toBe('2026-12-05T10:00:00.000Z');
  });
  it('refuses an empty job and a bot that is not there', async () => {
    await h()['bot:add'](P);
    await expect(h()['bot:saveJob'](P, 'triage', '  \n', '')).rejects.toThrow(
      BOT_REFUSALS.emptyJob,
    );
    await expect(h()['bot:saveJob'](P, 'other', 'x', 'x')).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
  });
});

describe('a save that waits behind a sync', () => {
  const anna = {
    git: new GitClient(),
    person: { installId: 'anna', name: 'Anna Peeters' },
  };
  const botIn = (id: string): BotPage => {
    const p = page(id);
    if (!p.ok) throw new Error(`bots/${id}.md cannot be read`);
    return p.bot;
  };
  /** Runs `save` while the brain's git queue is held; the colleague's commit lands before the save has its turn. */
  const behind = async (
    colleague: () => void,
    save: () => Promise<unknown>,
  ) => {
    const merge = withBrainGit(brain!, async () => {
      await new Promise((r) => setTimeout(r, 80));
      colleague();
    });
    const [, saved] = await Promise.allSettled([merge, save()]);
    if (saved.status === 'rejected') throw saved.reason;
  };
  /** A commit of the colleague's, inside the queue that is held already. */
  const commits = (id: string, bot: BotPage | null) => () => {
    const file = path.join(brain!, 'bots', `${id}.md`);
    if (bot) fs.writeFileSync(file, renderBotPage(bot));
    else fs.rmSync(file);
    git(brain!, 'add', '-A');
    git(brain!, 'commit', '-q', '-m', 'merge');
  };
  const drafted = (job: string) => async () => {
    const { name, job: was, blocks } = botIn('scope-guard');
    await deps().drafts.update(P, 'scope-guard', () => ({
      text: { name: 'Guard', job, blocks },
      base: { name, job: was, blocks },
      asks: [],
    }));
  };
  const saves: [string, () => Promise<unknown>][] = [
    [
      'the job',
      () => h()['bot:saveJob'](P, 'scope-guard', 'Mine.', jobOf('scope-guard')),
    ],
    ['live', () => h()['bot:shadow'](P, 'scope-guard', false)],
    ['a draft', () => h()['bot:draftSave'](P, 'scope-guard')],
  ];
  beforeEach(async () => {
    await h()['bot:add'](P, 'scope-guard');
    await drafted('Drafted.')();
    await saveBot(anna, brain!, { ...botIn('scope-guard'), shadow: undefined });
    sent = [];
  });

  it.each(saves)(
    '%s: a bot a colleague removed stays removed',
    async (_, save) => {
      await expect(behind(commits('scope-guard', null), save)).rejects.toThrow(
        BOT_REFUSALS.gone,
      );
      expect((await h()['bot:get'](P)).bots).toEqual([]);
      expect(sent).toEqual([]);
    },
  );
  it('a bot a colleague put back to practising stays so when its job or a draft is saved', async () => {
    for (const [, save] of [saves[0], saves[2]]) {
      const { shadow: _was, ...live } = botIn('scope-guard');
      await saveBot(anna, brain!, live);
      // A job saved by hand ends the draft.
      await drafted('Drafted.')();
      const since = '2026-12-04T00:00:00.000Z';
      await behind(
        commits('scope-guard', { ...live, shadow: true, since }),
        save,
      );
      expect(botIn('scope-guard')).toMatchObject({ shadow: true, since });
    }
    expect(botIn('scope-guard')).toMatchObject({
      name: 'Guard',
      job: 'Drafted.',
    });
  });
  it('live or practising changes nothing else of what a colleague saved', async () => {
    const theirs = { ...botIn('scope-guard'), job: 'Theirs.', name: 'Anna’s' };
    await behind(commits('scope-guard', theirs), () =>
      h()['bot:shadow'](P, 'scope-guard', true),
    );
    expect(botIn('scope-guard')).toEqual({ ...theirs, shadow: true });
  });
  it('a job edited by hand is refused over a newer one, and saved from that one', async () => {
    const began = jobOf('scope-guard');
    const theirs = { ...botIn('scope-guard'), job: 'Theirs.' };
    await expect(
      behind(commits('scope-guard', theirs), saves[0][1]),
    ).rejects.toThrow(BOT_REFUSALS.newerJob);
    expect(jobOf('scope-guard')).toBe('Theirs.');
    await expect(
      h()['bot:saveJob'](P, 'scope-guard', 'Mine.', began),
    ).rejects.toThrow(BOT_REFUSALS.newerJob);
    // Refused: the page here is to show the newer job.
    changed = 0;
    await h()['bot:saveJob'](P, 'scope-guard', 'Mine.', 'Theirs.');
    expect(jobOf('scope-guard')).toBe('Mine.');
  });
});

describe('switching on', () => {
  it('needs the tick, a brain, a bot and a tested model, in that order', async () => {
    const on = (ticked: unknown) =>
      h()['bot:switchOn'](P, ticked as Record<string, string>);
    await expect(on(true)).rejects.toThrow(BOT_REFUSALS.tick);
    await expect(on({})).rejects.toThrow(BOT_REFUSALS.none);
    await h()['bot:add'](P);
    const shown = await seenAll();
    await expect(on(shown)).rejects.toThrow(BOT_REFUSALS.model);
    set({ model: MODEL, testedModel: 'opencode/other' });
    await expect(on(shown)).rejects.toThrow(BOT_REFUSALS.model);
    expect(botsOf(all, P).enabled).toBe(false);
    const saved = brain;
    brain = null;
    await expect(on({})).rejects.toThrow(BOT_REFUSALS.brain);
    brain = saved;
    expect(botsOf(all, P).enabled).toBe(false);
  });
  it('switches on: enabled, every bot accepted, this computer on the list, a look at once', async () => {
    await h()['bot:add'](P);
    tested();
    set({ paused: true });
    await switchedOff('another model answered');
    const s = await h()['bot:switchOn'](P, await seenAll());
    expect(s).toMatchObject({
      enabled: true,
      paused: false,
      accepted: { triage: botGrant('triage') },
      // What they were switched on for: this organization and project, and no other the connection points at later.
      onFor: 'https://dev.azure.com/acme/shellie',
    });
    expect(
      JSON.parse(fs.readFileSync(path.join(brain!, 'brain/bots.json'), 'utf8'))
        .runners,
    ).toEqual([
      {
        installId: 'install-me',
        name: 'Dries Hoebeke',
        since: '2026-12-05T10:00:00.000Z',
      },
    ]);
    expect(store.setup(P).off).toBeNull();
    expect(scheduler.s.looked).toEqual([P]);
    const view = await h()['bot:get'](P);
    expect(view.runners).toEqual([
      { name: 'Dries Hoebeke', since: '2026-12-05T10:00:00.000Z', me: true },
    ]);
    expect(view.bots[0].state).toBe('on');
  });
  it('needs a model only for the bots that are given an OK: a bot’s own will do', async () => {
    await h()['bot:add'](P);
    await h()['bot:add'](P, 'scope-guard');
    set({ agents: { triage: MODEL } });
    const shown = await seenAll();
    await expect(h()['bot:switchOn'](P, shown)).rejects.toThrow(
      BOT_REFUSALS.model,
    );
    expect(botsOf(all, P).enabled).toBe(false);
    const s = await h()['bot:switchOn'](P, { triage: shown.triage });
    expect(Object.keys(s.accepted)).toEqual(['triage']);
    expect(s.enabled).toBe(true);
  });
  it('on again with no bot named keeps every earlier OK: only a bot that changed since waits', async () => {
    await h()['bot:add'](P);
    await h()['bot:add'](P, 'scope-guard');
    tested();
    await h()['bot:switchOn'](P, await seenAll());
    await h()['bot:switchOff'](P);
    const p = page('scope-guard');
    if (!p.ok) throw new Error('unreadable');
    await saveBot(
      { git: new GitClient(), person: { installId: 'x', name: 'Anna' } },
      brain!,
      { ...p.bot, blocks: { ...p.bot.blocks!, tags: ['scope-wide'] } },
    );
    // No model is needed either: nothing is given an OK.
    set({ model: null, testedModel: null });
    expect((await h()['bot:switchOn'](P, {})).enabled).toBe(true);
    expect(
      Object.fromEntries(
        (await h()['bot:get'](P)).bots.map((b) => [b.bot.id, b.state]),
      ),
    ).toEqual({ triage: 'on', 'scope-guard': 'needs-tick' });
  });
  it('an OK given for another project does not count when the connection points at this one now', async () => {
    await h()['bot:add'](P);
    tested();
    await h()['bot:switchOn'](P, await seenAll());
    set({ enabled: false, onFor: 'https://dev.azure.com/acme/other' });
    const s = await h()['bot:switchOn'](P, {});
    expect(s.accepted).toEqual({});
    expect(s.acceptedSince).toEqual({});
  });
  it('a bot switched off here is not accepted by switching on', async () => {
    await h()['bot:add'](P);
    tested();
    set({ off: ['triage'] });
    const s = await h()['bot:switchOn'](P, await seenAll());
    expect(s.accepted).toEqual({});
  });
  it('saving the setup never switches on, picks a model or accepts', async () => {
    const s = await h()['bot:save'](P, {
      limit: { kind: 'tokens', perDay: 100_000 },
      when: 'open',
      mainsOnly: false,
      enabled: true,
      model: MODEL,
      testedModel: MODEL,
      accepted: { triage: 'x' },
    } as never);
    expect(s).toMatchObject({
      enabled: false,
      model: null,
      testedModel: null,
      accepted: {},
      when: 'open',
      mainsOnly: false,
      limit: { kind: 'tokens', perDay: 100_000 },
    });
    await expect(
      h()['bot:save'](P, {
        limit: 'lots',
        when: 'open',
        mainsOnly: true,
      } as never),
    ).rejects.toThrow();
  });
  it('a new bot waits for its own tick', async () => {
    await h()['bot:add'](P);
    tested();
    set({ enabled: true });
    expect((await h()['bot:get'](P)).bots[0].state).toBe('needs-tick');
    await expect(h()['bot:accept'](P, 'triage', true as never)).rejects.toThrow(
      BOT_REFUSALS.tick,
    );
    await expect(h()['bot:accept'](P, 'nope', 'x')).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
    const s = await h()['bot:accept'](P, 'triage', seen('triage'));
    expect(s.accepted).toEqual({ triage: botGrant('triage') });
    expect(s.acceptedSince).toEqual({ triage: '2026-12-05T10:00:00.000Z' });
    expect((await h()['bot:get'](P)).bots[0].state).toBe('on');
    // Someone moves since back to 2020: every colleague would work through the backlog in their name. Not unseen.
    const p = page('triage');
    if (!p.ok) throw new Error('unreadable');
    await saveBot(
      { git: new GitClient(), person: { installId: 'x', name: 'Anna' } },
      brain!,
      { ...p.bot, since: '2020-01-01T00:00:00.000Z' },
    );
    expect((await h()['bot:get'](P)).bots[0].state).toBe('needs-tick');
  });
  it('a bot whose own look failed carries why on its card', async () => {
    await h()['bot:add'](P);
    (scheduler.bots as { status: unknown }).status = () => ({
      wait: 'nothing-new',
      broken: [],
      lookFailed: [{ id: 'triage', reason: 'needs Build: Read' }],
      notFor: [{ id: 'triage', reason: 'Not for web: no wiki.' }],
    });
    expect((await h()['bot:get'](P)).bots[0].notFor).toBe(
      'Not for web: no wiki.',
    );
    expect((await h()['bot:get'](P)).bots[0].lookFailed).toBe(
      'needs Build: Read',
    );
  });
  it('why a press on the Security auditor started nothing is on its card, and no failure', async () => {
    await h()['bot:add'](P, 'security-auditor');
    (scheduler.bots as { status: unknown }).status = () => ({
      wait: 'nothing-new',
      broken: [],
      lookFailed: [],
      didNothing: [{ id: 'security-auditor', reason: 'It rests.' }],
      notFor: [],
    });
    const [card] = (await h()['bot:get'](P)).bots;
    expect(card.didNothing).toBe('It rests.');
    expect(card.lookFailed).toBeUndefined();
  });
  it('bots that switched themselves off are not said of a Security auditor that is alone', async () => {
    await h()['bot:add'](P, 'security-auditor');
    await switchedOff('The token is refused');
    expect((await h()['bot:get'](P)).off).toBeNull();
    await h()['bot:add'](P);
    expect((await h()['bot:get'](P)).off).toBe('The token is refused');
  });
  it('an OK is for the bots as the page showed them: one that changed or is gone is refused, and nothing starts', async () => {
    await h()['bot:add'](P);
    await h()['bot:add'](P, 'scope-guard');
    tested();
    await h()['bot:switchOn'](P, { triage: seen('triage') });
    await h()['bot:switchOff'](P);
    const shown = { 'scope-guard': seen('scope-guard') };
    // A brain sync between reading and allowing gives the guard another tag.
    const p = page('scope-guard');
    if (!p.ok) throw new Error('unreadable');
    await saveBot(
      { git: new GitClient(), person: { installId: 'x', name: 'Anna' } },
      brain!,
      { ...p.bot, blocks: { ...p.bot.blocks!, tags: ['scope-wide'] } },
    );
    const kept = botsOf(all, P);
    const head = git(brain!, 'rev-parse', 'HEAD');
    sent = [];
    scheduler.s.looked = [];
    await expect(h()['bot:switchOn'](P, shown)).rejects.toThrow(
      BOT_REFUSALS.changed,
    );
    await expect(
      h()['bot:switchOn'](P, { triage: seen('triage'), other: 'x' }),
    ).rejects.toThrow(BOT_REFUSALS.gone);
    // Triage, allowed earlier, did not start again beside it.
    expect(botsOf(all, P)).toEqual(kept);
    expect(git(brain!, 'rev-parse', 'HEAD')).toBe(head);
    expect(sent).toEqual([]);
    expect(scheduler.s.looked).toEqual([]);
    await expect(
      h()['bot:accept'](P, 'scope-guard', shown['scope-guard']),
    ).rejects.toThrow(BOT_REFUSALS.changed);
    const s = await h()['bot:switchOn'](P, {
      'scope-guard': seen('scope-guard'),
    });
    expect(s.enabled).toBe(true);
    expect(Object.keys(s.accepted).sort()).toEqual(['scope-guard', 'triage']);
  });
  it('switches off: not enabled, off the list, a run of this project stopped', async () => {
    await h()['bot:add'](P);
    tested();
    await h()['bot:switchOn'](P, await seenAll());
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: null,
    };
    const s = await h()['bot:switchOff'](P);
    expect(s.enabled).toBe(false);
    expect(scheduler.s.stopped).toBe(1);
    expect(
      JSON.parse(fs.readFileSync(path.join(brain!, 'brain/bots.json'), 'utf8'))
        .runners,
    ).toEqual([]);
    expect((await h()['bot:get'](P)).bots[0].state).toBe('not-on');
  });
  it('switching off works when the brain is gone', async () => {
    set({ enabled: true });
    brain = null;
    expect((await h()['bot:switchOff'](P)).enabled).toBe(false);
  });
  it('pauses, carries on, and switches one bot off here and on again', async () => {
    set({ enabled: true, accepted: { triage: botGrant('triage') } });
    await h()['bot:add'](P);
    expect((await h()['bot:pause'](P, true)).paused).toBe(true);
    expect((await h()['bot:pause'](P, false)).paused).toBe(false);
    expect((await h()['bot:botOff'](P, 'triage', true)).off).toEqual([
      'triage',
    ]);
    expect((await h()['bot:botOff'](P, 'triage', true)).off).toEqual([
      'triage',
    ]);
    expect((await h()['bot:get'](P)).bots[0].state).toBe('off-here');
    expect((await h()['bot:botOff'](P, 'triage', false)).off).toEqual([]);
  });
  it('switching a bot off here stops its run, not another bot’s and not a try by a person', async () => {
    set({ enabled: true });
    await h()['bot:add'](P);
    await h()['bot:add'](P, 'scope-guard');
    tested();
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: null,
    };
    await h()['bot:botOff'](P, 'scope-guard', true);
    await h()['bot:botOff'](P, 'triage', false);
    expect(scheduler.s.dropped).toEqual([]);
    await h()['bot:botOff'](P, 'triage', true);
    expect(scheduler.s.dropped).toEqual([`${P} triage`]);

    scheduler.s.dropped = [];
    scheduler.s.now = null;
    const a = api();
    await a.handlers['bot:try'](P, 'triage', 9);
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 9,
      repo: null,
      runId: null,
    };
    await a.handlers['bot:botOff'](P, 'triage', true);
    expect(scheduler.s.dropped).toEqual([]);
  });
});

describe('what the team’s bots did this week', () => {
  it('marks what this computer did itself, also what it did after the week was read', async () => {
    await h()['bot:add'](P, 'scope-guard');
    const item = (id: number) => ({
      id,
      title: `Item ${id}`,
      tags: ['scope-guard-checked'],
      changedDate: new Date(NOW - 60_000).toISOString(),
      repo: null,
    });
    const real = deps().tracker(P)!;
    const handlers = h({
      tracker: () =>
        overlay(
          real,
          inParts({
            open: async () => [],
            closed: async () => [],
            markedItems: async () => [item(7), item(8)] as never,
          }),
        ),
    });
    const guard = { kind: 'custom' as const, botId: 'scope-guard' };
    await store.start(P, run({ id: 'first', itemId: 7, ...guard } as never));
    for (let i = 0; i < 60; i += 1)
      await store.start(
        P,
        run({ id: `r${i}`, itemId: 100 + i, ...guard } as never),
      );
    const mine = async () =>
      (await handlers['bot:teamWeek'](P)).did.map((d) => [d.what, d.mine]);
    expect(await mine()).toEqual([
      ['#7: Item 7', true],
      ['#8: Item 8', undefined],
    ]);
    await store.start(P, run({ id: 'late', itemId: 8, ...guard } as never));
    expect(await mine()).toEqual([
      ['#7: Item 7', true],
      ['#8: Item 8', true],
    ]);
  });
  it('is read from Azure DevOps when asked, and kept for five minutes', async () => {
    await h()['bot:add'](P);
    let reads = 0;
    const real = deps().tracker(P)!;
    const tracker = () =>
      overlay(
        real,
        inParts({
          open: async () => [],
          closed: async () => [],
          markedItems: async () => {
            reads += 1;
            return [];
          },
        }),
      );
    let now = NOW;
    const handlers = h({ tracker, now: () => now });
    expect(await handlers['bot:teamWeek'](P)).toEqual({
      did: [],
      unread: [],
      readAt: new Date(NOW).toISOString(),
    });
    now += 4 * 60_000;
    await handlers['bot:teamWeek'](P);
    expect(reads).toBe(1);
    now += 2 * 60_000;
    await handlers['bot:teamWeek'](P);
    expect(reads).toBe(2);
  });
});

describe('shadow', () => {
  it('a bot new to the crew starts in shadow; Go live and back are page changes nobody ticks again for', async () => {
    set({ enabled: true, accepted: { 'scope-guard': 'x' } });
    await h()['bot:add'](P, 'scope-guard');
    const added = page('scope-guard');
    expect(added).toMatchObject({ ok: true, bot: { shadow: true } });
    // The colleague ticks it once, in shadow.
    if (!added.ok) throw new Error('unreadable');
    set({
      accepted: { 'scope-guard': botGrant(added.bot) },
      acceptedSince: { 'scope-guard': added.bot.since },
    });
    expect((await h()['bot:get'](P)).bots[0].state).toBe('on');
    sent = [];
    await h()['bot:shadow'](P, 'scope-guard', false);
    expect(page('scope-guard')).toEqual({
      ok: true,
      bot: expect.not.objectContaining({ shadow: true }),
    });
    expect(git(brain!, 'log', '-1', '--format=%s').trim()).toBe(
      'Brain: bot scope-guard',
    );
    expect(sent).toEqual(['b1']);
    // Live now, and still on here: no tick asked again.
    expect((await h()['bot:get'](P)).bots[0].state).toBe('on');
    await h()['bot:shadow'](P, 'scope-guard', true);
    expect(page('scope-guard')).toMatchObject({
      ok: true,
      bot: { shadow: true },
    });
    await expect(h()['bot:shadow'](P, 'gone', false)).rejects.toThrow(
      'That bot is not in the brain',
    );
  });

  it('back to practising stops its live run here; a try, a practice run and another bot’s go on', async () => {
    await h()['bot:add'](P, 'scope-guard');
    const now = (over: object = {}) => ({
      project: P,
      botId: 'scope-guard',
      itemId: 7,
      repo: null,
      runId: null as string | null,
      ...over,
    });
    scheduler.s.now = now();
    await h()['bot:shadow'](P, 'scope-guard', false);
    expect(scheduler.s.dropped).toEqual([]);
    await h()['bot:shadow'](P, 'scope-guard', true);
    expect(scheduler.s.dropped).toEqual([`${P} scope-guard`]);

    scheduler.s.dropped = [];
    scheduler.s.now = now({ botId: 'triage' });
    await h()['bot:shadow'](P, 'scope-guard', true);
    // A practice run, also before it has its record: the scheduler knows it is one.
    scheduler.s.now = now({ practice: true });
    await h()['bot:shadow'](P, 'scope-guard', true);
    tested();
    scheduler.s.now = null;
    const a = api();
    await a.handlers['bot:try'](P, 'scope-guard', 9);
    scheduler.s.now = now({ itemId: 9 });
    await a.handlers['bot:shadow'](P, 'scope-guard', true);
    expect(scheduler.s.dropped).toEqual([]);
  });

  it('shadow runs are counted on the card and marked in the runs; a shadow fix stays off the waiting list', async () => {
    await h()['bot:add'](P, 'ci-fixer');
    const fix = {
      buildId: 31,
      buildNumber: '20261206.31',
      pipeline: 'CI',
      repo: 'api',
      repoId: 'r1',
      branch: 'main',
      prId: null,
      url: 'https://ado.example/build/31',
      step: 'Run tests',
      why: 'It tried twice.',
      base: 'a'.repeat(40),
      commit: 'b'.repeat(40),
      files: ['upload.ts'],
      left: [],
      diff: '+x',
      state: 'waiting' as const,
    };
    await store.start(
      P,
      run({
        id: 'sh',
        kind: 'custom',
        botId: 'ci-fixer',
        itemId: buildKey(31),
        itemTitle: 'CI 20261206.31 on main',
        outcome: 'tried',
        comment: null,
        shadow: true,
        fix,
      } as never),
    );
    const v = await h()['bot:get'](P);
    expect(v.runs[0]).toMatchObject({ id: 'sh', shadow: true });
    expect(v.fixes).toEqual([]);
  });
});

describe('the pause for the whole team', () => {
  it('a colleague pauses with a reason: the brain has it, the view says who, and this computer’s run stops', async () => {
    set({ enabled: true, accepted: { triage: botGrant('triage') } });
    await h()['bot:add'](P);
    sent = [];
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 12,
      repo: null,
      runId: null,
    };
    await h()['bot:teamPause'](P, { reason: 'The reviewer posts twice' });
    expect(sent).toEqual(['b1']);
    // Not the run itself: a start by the person then waits.
    expect(scheduler.s.stoppedBy).toEqual(['pause']);
    expect(scheduler.s.stopped).toBe(1);
    expect(git(brain!, 'log', '-1', '--format=%s').trim()).toBe(
      'Brain: bot pause for the whole team',
    );
    expect((await h()['bot:get'](P)).teamPause).toEqual({
      by: 'Dries Hoebeke',
      at: new Date(NOW).toISOString(),
      reason: 'The reviewer posts twice',
      me: true,
    });
    // Another computer reads the same pause as someone else's.
    expect(
      (await h({ installId: 'install-anna' })['bot:get'](P)).teamPause?.me,
    ).toBe(false);
    await h()['bot:teamPause'](P, null);
    expect((await h()['bot:get'](P)).teamPause).toBeNull();
    expect(sent).toEqual(['b1', 'b1']);
  });

  it('a try by the person goes on, and a project without a brain cannot be paused', async () => {
    set({ enabled: true, accepted: { triage: botGrant('triage') } });
    await h()['bot:add'](P);
    const handlers = h();
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 12,
      repo: null,
      runId: null,
    };
    // The try was asked here: the view calls it a try.
    scheduler.s.endTry = null;
    tested();
    await handlers['bot:try'](P, 'triage', 12);
    await handlers['bot:teamPause'](P, { reason: null });
    expect(scheduler.s.stopped).toBe(0);
    brain = null;
    await expect(h()['bot:teamPause'](P, null)).rejects.toThrow(
      'This project has no brain yet',
    );
  });
});

describe('this computer’s limit for all projects', () => {
  it('is in the view with today’s use over every project, and saved for the computer, not a project', async () => {
    let saved: unknown[] = [];
    const handlers = h({
      computerUsed: () => ({ tokens: 640_000, eur: 1 }),
      saveComputerLimit: async (limit) => {
        saved.push(limit);
        all = withComputerLimit(all, limit);
      },
    });
    expect((await handlers['bot:get'](P)).computer).toEqual({
      used: { tokens: 640_000, eur: 1 },
      limit: { kind: 'tokens', perDay: 1_000_000 },
    });
    expect(
      await handlers['bot:computerLimit']({
        kind: 'tokens',
        perDay: 2_000_000,
      }),
    ).toEqual({ kind: 'tokens', perDay: 2_000_000 });
    expect(saved).toEqual([{ kind: 'tokens', perDay: 2_000_000 }]);
    const euros = { kind: 'eur' as const, perDay: 4 };
    expect(await handlers['bot:computerLimit'](euros)).toEqual(euros);
    expect((await handlers['bot:get'](P)).computer.limit).toEqual({
      kind: 'eur',
      perDay: 4,
    });
    // A project's own settings are left as they were.
    expect(botsOf(all, P).limit).toEqual({ kind: 'tokens', perDay: 500_000 });
    saved = [];
    for (const bad of [0, -5, 1.5, Number.NaN, '9' as unknown as number])
      await expect(
        handlers['bot:computerLimit']({
          kind: 'tokens',
          perDay: bad as number,
        }),
      ).rejects.toThrow('Use an amount above zero');
    expect(saved).toEqual([]);
  });
});

describe('the model test', () => {
  it('saves the model as chosen and tested, and switches that model on again, not the project', async () => {
    await switchedOff('Azure DevOps refused the token');
    await store.modelOff(P, MODEL, 'another model answered');
    await store.modelOff(P, OTHER, 'it kept failing');
    expect(await h()['bot:test'](P, MODEL)).toEqual({ ok: true });
    expect(botsOf(all, P)).toMatchObject({
      model: MODEL,
      testedModel: MODEL,
      agents: {},
    });
    expect(store.modelSetup(P, MODEL).off).toBeNull();
    expect(store.modelSetup(P, OTHER).off).toBe('it kept failing');
    expect(store.setup(P).off).toBe('Azure DevOps refused the token');
  });
  it('a failed test saves nothing', async () => {
    testAnswer = { message: `${MODEL} did not answer` };
    expect(await h()['bot:test'](P, MODEL)).toEqual({
      ok: false,
      message: `${MODEL} did not answer`,
    });
    expect(botsOf(all, P).model).toBeNull();
    const asked = vi.fn(async () => null);
    expect(
      await h({ testModel: asked })['bot:test'](P, 'not a model' as never),
    ).toEqual({
      ok: false,
      message: 'not a model is not a model a bot can run with',
    });
    expect(
      await h({ testModel: asked })['bot:test'](P, 'claude-code:gpt' as never),
    ).toEqual({
      ok: false,
      message: 'claude-code:gpt is not a model a bot can run with',
    });
    expect(asked).not.toHaveBeenCalled();
  });

  it('a Claude Code model is tested and kept like an OpenCode one, and its limit can be in euros', async () => {
    const asked = vi.fn(async () => null);
    const handlers = h({ testModel: asked });
    await handlers['bot:add'](P);
    set({ enabled: true, accepted: { triage: botGrant('triage') } });
    // A bot that is on here and has no model yet.
    const euros = {
      limit: { kind: 'eur' as const, perDay: 5 },
      when: 'open' as const,
      mainsOnly: false,
    };
    await expect(handlers['bot:save'](P, euros)).rejects.toThrow(
      BOT_REFUSALS.euros,
    );
    expect(await handlers['bot:test'](P, 'claude-code:sonnet')).toEqual({
      ok: true,
    });
    expect(asked).toHaveBeenCalledWith('claude-code:sonnet', P);
    expect(botsOf(all, P)).toMatchObject({
      model: 'claude-code:sonnet',
      testedModel: 'claude-code:sonnet',
      enabled: true,
    });
    expect((await handlers['bot:save'](P, euros)).limit.kind).toBe('eur');
  });
});

describe('an agent per bot', () => {
  beforeEach(async () => {
    await h()['bot:add'](P);
  });
  const agents = () => botsOf(all, P).agents;
  /** A test that answers when told to, per model. */
  const slow = () => {
    const end = new Map<string, (f: { message: string } | null) => void>();
    const handlers = h({
      testModel: (model) => new Promise((resolve) => end.set(model, resolve)),
    });
    const answer = async (
      model: string,
      f: { message: string } | null = null,
    ) => {
      await vi.waitFor(() => expect(end.has(model)).toBe(true));
      end.get(model)!(f);
    };
    return { handlers, answer };
  };

  it('a test for a bot keeps its model, and makes it the default only when there is none', async () => {
    expect(await h()['bot:test'](P, MODEL, 'triage')).toEqual({ ok: true });
    expect(botsOf(all, P)).toMatchObject({
      model: MODEL,
      testedModel: MODEL,
      agents: { triage: MODEL },
    });
    await h()['bot:test'](P, OTHER, 'triage');
    expect(botsOf(all, P)).toMatchObject({
      model: MODEL,
      testedModel: MODEL,
      agents: { triage: OTHER },
    });
    // The default changes; the bot keeps the one that was picked for it.
    await h()['bot:test'](P, 'claude-code:haiku');
    expect(botsOf(all, P)).toMatchObject({
      model: 'claude-code:haiku',
      agents: { triage: OTHER },
    });
  });
  it('a default that was never tested gives way to the first model that passes', async () => {
    set({ model: OTHER, testedModel: null });
    await h()['bot:test'](P, MODEL, 'triage');
    expect(botsOf(all, P)).toMatchObject({ model: MODEL, testedModel: MODEL });
  });
  it('a failed test leaves the old choice, and the model off', async () => {
    set({ agents: { triage: MODEL } });
    await store.modelOff(P, OTHER, 'it kept failing');
    const before = botsOf(all, P);
    testAnswer = { message: 'No answer' };
    expect(await h()['bot:test'](P, OTHER, 'triage')).toEqual({
      ok: false,
      message: 'No answer',
    });
    expect(botsOf(all, P)).toEqual(before);
    expect(store.modelSetup(P, OTHER).off).toBe('it kept failing');
  });
  it('is only for a bot of the project, or the one being made', async () => {
    const testModel = vi.fn(async () => null);
    await expect(
      h({ testModel })['bot:test'](P, MODEL, 'nope'),
    ).rejects.toThrow(BOT_REFUSALS.gone);
    expect(testModel).not.toHaveBeenCalled();
    await expect(h()['bot:useDefault'](P, 'nope')).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
    await h()['bot:test'](P, MODEL, NEW_BOT);
    expect(agents()).toEqual({ [NEW_BOT]: MODEL });
  });
  it('two tests answered out of order: the one asked for last is kept', async () => {
    const { handlers, answer } = slow();
    const first = handlers['bot:test'](P, MODEL, 'triage');
    const last = handlers['bot:test'](P, OTHER, 'triage');
    await answer(OTHER);
    expect(await last).toEqual({ ok: true });
    await answer(MODEL);
    await first;
    expect(agents()).toEqual({ triage: OTHER });
  });
  it('two tests for the default answered out of order: the one asked for last is kept', async () => {
    const { handlers, answer } = slow();
    const first = handlers['bot:test'](P, MODEL);
    const last = handlers['bot:test'](P, OTHER);
    await answer(OTHER);
    await last;
    await answer(MODEL);
    await first;
    expect(botsOf(all, P)).toMatchObject({ model: OTHER, testedModel: OTHER });
  });
  it('the last test failed: an earlier one that passes after it is kept', async () => {
    const { handlers, answer } = slow();
    const first = handlers['bot:test'](P, MODEL, 'triage');
    const last = handlers['bot:test'](P, OTHER, 'triage');
    await answer(OTHER, { message: 'No answer' });
    expect((await last).ok).toBe(false);
    await answer(MODEL);
    await first;
    expect(agents()).toEqual({ triage: MODEL });
  });
  it('back to the default takes the bot’s own model away, also one still being tested', async () => {
    set({ model: OTHER, testedModel: OTHER, agents: { triage: MODEL } });
    const { handlers, answer } = slow();
    const going = handlers['bot:test'](P, 'claude-code:opus', 'triage');
    await handlers['bot:useDefault'](P, 'triage');
    expect(agents()).toEqual({});
    await answer('claude-code:opus');
    await going;
    expect(agents()).toEqual({});
    expect(botsOf(all, P).model).toBe(OTHER);
  });
  it('swaps the two without testing them again', async () => {
    const testModel = vi.fn(async () => ({ message: 'Signed out' }));
    set({ model: OTHER, testedModel: OTHER, seconds: { triage: MODEL } });
    await h({ testModel })['bot:swap'](P, 'triage');
    expect(agents()).toEqual({ triage: MODEL });
    expect(botsOf(all, P).seconds).toEqual({ triage: OTHER });
    expect(testModel).not.toHaveBeenCalled();
    // Without a second there is nothing to swap.
    set({ seconds: {} });
    await h({ testModel })['bot:swap'](P, 'triage');
    expect(agents()).toEqual({ triage: MODEL });
  });
  it('keeps a second model that answers, beside the first, and drops it again', async () => {
    set({ model: OTHER, testedModel: OTHER });
    const second = () => botsOf(all, P).seconds;
    expect(await h()['bot:second'](P, 'triage', MODEL)).toEqual({ ok: true });
    expect(second()).toEqual({ triage: MODEL });
    expect(agents()).toEqual({});
    expect(
      await h({ testModel: async () => ({ message: 'No answer' }) })[
        'bot:second'
      ](P, 'triage', OTHER),
    ).toEqual({ ok: false, message: 'No answer' });
    expect(second()).toEqual({ triage: MODEL });
    await h()['bot:second'](P, 'triage', null);
    expect(second()).toEqual({});
    await expect(h()['bot:second'](P, 'nope', MODEL)).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
    set({ limit: { kind: 'eur', perDay: 5 } });
    expect(await h()['bot:second'](P, 'triage', UNPRICED)).toMatchObject({
      ok: false,
    });
  });
  it('under a limit in euros a model without a price is refused before it is tested', async () => {
    set({ limit: { kind: 'eur', perDay: 5 } });
    const testModel = vi.fn(async () => null);
    const handlers = h({ testModel });
    for (const botId of ['triage', undefined])
      expect(await handlers['bot:test'](P, UNPRICED, botId)).toEqual({
        ok: false,
        message: NO_PRICE,
      });
    expect(testModel).not.toHaveBeenCalled();
    expect(await handlers['bot:test'](P, 'claude-code:haiku')).toEqual({
      ok: true,
    });
  });
  it('whether the Security auditor may use a model without a price goes by its own limit', async () => {
    const id = 'security-auditor';
    await h()['bot:add'](P, id);
    const refused = { ok: false, message: NO_PRICE };
    const both = async () => [
      await h()['bot:test'](P, UNPRICED, id),
      await h()['bot:second'](P, id, UNPRICED),
    ];
    // The project's is in euros, its own is the default, in tokens.
    set({
      model: 'claude-code:haiku',
      testedModel: 'claude-code:haiku',
      limit: { kind: 'eur', perDay: 5 },
    });
    expect(await both()).toEqual([{ ok: true }, { ok: true }]);
    // For every bot, and for another one, it is the project's that counts.
    expect(await h()['bot:test'](P, UNPRICED)).toEqual(refused);
    expect(await h()['bot:test'](P, UNPRICED, 'triage')).toEqual(refused);
    set({
      limit: { kind: 'tokens', perDay: 500_000 },
      limitsEur: { [id]: 2 },
      agents: {},
      seconds: {},
    });
    expect(await both()).toEqual([refused, refused]);
  });
  it('the project’s limit can be in euros whatever the Security auditor runs with: it has its own', async () => {
    await h()['bot:add'](P, 'security-auditor');
    set({
      model: 'claude-code:haiku',
      testedModel: 'claude-code:haiku',
      agents: { 'security-auditor': UNPRICED },
    });
    await h()['bot:switchOn'](P, await seenAll());
    const saved = await h()['bot:save'](P, {
      limit: { kind: 'eur', perDay: 5 },
      when: 'open',
      mainsOnly: false,
    });
    expect(saved.limit.kind).toBe('eur');
  });
  it('a limit in euros needs a priced model for every bot that is on here', async () => {
    await h()['bot:add'](P, 'scope-guard');
    const euros = {
      limit: { kind: 'eur' as const, perDay: 5 },
      when: 'open' as const,
      mainsOnly: false,
    };
    set({
      model: 'claude-code:haiku',
      testedModel: 'claude-code:haiku',
      agents: { 'scope-guard': UNPRICED },
    });
    await h()['bot:switchOn'](P, await seenAll());
    await expect(h()['bot:save'](P, euros)).rejects.toThrow(BOT_REFUSALS.euros);
    expect(botsOf(all, P).limit.kind).toBe('tokens');
    // Off here, it is not in the way.
    await h()['bot:botOff'](P, 'scope-guard', true);
    await h()['bot:save'](P, euros);
    // On again it waits by itself; the limit there is can still be lowered.
    await h()['bot:botOff'](P, 'scope-guard', false);
    expect(
      (
        await h()['bot:save'](P, {
          ...euros,
          limit: { kind: 'eur', perDay: 2 },
        })
      ).limit,
    ).toEqual({ kind: 'eur', perDay: 2 });
  });
  it('a bot’s own limit in euros needs a model with a price, and one in tokens takes its place', async () => {
    const eur = { kind: 'eur' as const, perDay: 1.5 };
    await expect(h()['bot:limitOf'](P, 'triage', eur)).rejects.toThrow(
      BOT_REFUSALS.euro,
    );
    set({ agents: { triage: 'claude-code:haiku' } });
    await h()['bot:limitOf'](P, 'triage', eur);
    expect(ownLimitOf(botsOf(all, P), 'triage')).toEqual(eur);
    // Its second model counts against the same limit.
    set({ seconds: { triage: UNPRICED } });
    await expect(h()['bot:limitOf'](P, 'triage', eur)).rejects.toThrow(
      BOT_REFUSALS.euroSecond,
    );
    const tokens = { kind: 'tokens' as const, perDay: 5 };
    await h()['bot:limitOf'](P, 'triage', tokens);
    expect(ownLimitOf(botsOf(all, P), 'triage')).toEqual(tokens);
  });
  it('a bot’s own limit is a whole number of tokens, or none', async () => {
    await h()['bot:limitOf'](P, 'triage', { kind: 'tokens', perDay: 20_000 });
    expect(botsOf(all, P).limits).toEqual({ triage: 20_000 });
    for (const bad of [0, -1, 1.5, Number.NaN, '5', undefined])
      await expect(
        h()['bot:limitOf'](P, 'triage', {
          kind: 'tokens',
          perDay: bad,
        } as never),
      ).rejects.toThrow('Use an amount above zero');
    for (const id of ['nope', NEW_BOT])
      await expect(
        h()['bot:limitOf'](P, id, { kind: 'tokens', perDay: 5 }),
      ).rejects.toThrow(BOT_REFUSALS.gone);
    expect(botsOf(all, P).limits).toEqual({ triage: 20_000 });
    await h()['bot:limitOf'](P, 'triage', null);
    expect(botsOf(all, P).limits).toEqual({});
  });
  it('the card says the model, why the bot is held, and its limit with today’s use', async () => {
    const card = async () => (await h()['bot:get'](P)).bots[0];
    expect(await card()).toMatchObject({
      agent: { own: null, model: null },
      hold: null,
      limit: { own: null, used: { tokens: 0, eur: 0 } },
    });
    set({
      model: OTHER,
      testedModel: OTHER,
      agents: { triage: MODEL },
      limits: { triage: 20_000 },
    });
    await store.start(P, run({ endedAt: null, outcome: 'running' }));
    await store.finish(P, 'r1', {
      endedAt: new Date(NOW).toISOString(),
      outcome: 'posted',
      tokens: 9400,
    });
    scheduler.s.held.triage = { hold: 'agent-off', reason: 'It failed' };
    scheduler.s.held[NEW_BOT] = { hold: 'no-model', reason: 'Choose' };
    expect(await card()).toMatchObject({
      agent: { own: MODEL, model: MODEL },
      hold: { why: 'agent-off', reason: 'It failed' },
      limit: {
        own: { kind: 'tokens', perDay: 20_000 },
        used: { tokens: 9400 },
      },
    });
    set({ agents: {} });
    expect((await card()).agent).toEqual({ own: null, model: OTHER });
    expect((await h()['bot:get'](P)).making?.hold).toEqual({
      why: 'no-model',
      reason: 'Choose',
    });
  });
  it('a bot gone from the brain takes everything kept for it with it, a broken page does not', async () => {
    fs.writeFileSync(path.join(brain!, 'bots/odd.md'), 'no bot');
    git(brain!, 'add', '-A');
    git(brain!, 'commit', '-m', 'odd');
    set({
      agents: { triage: MODEL, gone: MODEL, odd: MODEL, [NEW_BOT]: OTHER },
      limits: { gone: 5, odd: 6 },
      // Each of these alone is enough to know a bot by.
      accepted: { ticked: 'x', odd: 'y' },
      acceptedSince: { dated: 'x', odd: 'y' },
      off: ['stopped', 'odd'],
    });
    const v = await h()['bot:get'](P);
    expect(v.settings.agents).toEqual({
      triage: MODEL,
      odd: MODEL,
      [NEW_BOT]: OTHER,
    });
    expect(botsOf(all, P)).toMatchObject({
      agents: v.settings.agents,
      limits: { odd: 6 },
      accepted: { odd: 'y' },
      acceptedSince: { odd: 'y' },
      off: ['odd'],
    });
    const before = changed;
    await h()['bot:get'](P);
    expect(changed).toBe(before);
  });
  /** Triage is on here, and then a colleague removes its page; gives the page as it was. */
  const removed = async () => {
    tested();
    await h()['bot:switchOn'](P, await seenAll());
    const p = page('triage');
    if (!p.ok) throw new Error('unreadable');
    git(brain!, 'rm', '-q', 'bots/triage.md');
    git(brain!, 'commit', '-q', '-m', 'removed');
    return p.bot;
  };
  it('a bot a colleague removed and added again needs an OK again', async () => {
    const bot = await removed();
    expect((await h()['bot:get'](P)).bots).toEqual([]);
    await saveBot(
      { git: new GitClient(), person: { installId: 'x', name: 'Anna' } },
      brain!,
      bot,
    );
    expect((await h()['bot:get'](P)).bots[0].state).toBe('needs-tick');
  });
  it('a bot added again here needs an OK again, also when nobody looked in between', async () => {
    await removed();
    await h()['bot:add'](P);
    expect((await h()['bot:get'](P)).bots[0].state).toBe('needs-tick');
  });
  it('a brain that cannot be read, or is not there, takes no choice away', async () => {
    set({
      agents: { triage: MODEL },
      limits: { triage: 5 },
      accepted: { triage: botGrant('triage') },
      acceptedSince: { triage: '2026-12-05T10:00:00.000Z' },
      off: ['triage'],
    });
    const kept = botsOf(all, P);
    // A new HEAD, so the pages are read again and not from the last time.
    git(brain!, 'commit', '--allow-empty', '-m', 'next');
    const real = new GitClient();
    const failing = Object.assign(Object.create(real), {
      run: (dir: string, args: string[], opts?: object) =>
        args.includes('ls-tree')
          ? Promise.reject(new Error('EBUSY'))
          : real.run(dir, args, opts),
    }) as GitClient;
    expect((await h({ git: failing })['bot:get'](P)).bots).toEqual([]);
    expect(botsOf(all, P)).toEqual(kept);
    brain = null;
    await h()['bot:get'](P);
    expect(botsOf(all, P)).toEqual(kept);
  });
});

describe('what a view costs', () => {
  beforeEach(() => h()['bot:add'](P));
  it('starts no git for a brain nobody committed to since the last view', async () => {
    let started = 0;
    const real = new GitClient();
    const counting = Object.assign(Object.create(real), {
      run: (dir: string, args: string[], opts?: object) => {
        started += 1;
        return real.run(dir, args, opts);
      },
    }) as GitClient;
    const handlers = h({ git: counting });
    const first = await handlers['bot:get'](P);
    // The list, the page and who changed it; nothing for the bot that is being made.
    expect(first.bots.map((b) => b.changed?.by)).toEqual([expect.any(String)]);
    expect(started).toBe(3);
    expect(await handlers['bot:get'](P)).toEqual(first);
    expect(started).toBe(3);
  });
  it('reads no more files for a project with more bots', async () => {
    const handlers = h();
    const filesOf = async () => {
      await handlers['bot:get'](P);
      const reads = vi.spyOn(fs.promises, 'readFile');
      try {
        const { bots } = await handlers['bot:get'](P);
        return { bots: bots.length, reads: reads.mock.calls.length };
      } finally {
        reads.mockRestore();
      }
    };
    const one = await filesOf();
    for (const id of ['a', 'b', 'c', 'd'])
      await saveBot(
        { git: new GitClient(), person: { installId: 'i', name: 'Robin' } },
        brain!,
        {
          id,
          name: id,
          kind: 'custom',
          since: '2026-12-05T10:00:00.000Z',
          job: 'Look.',
          blocks: starterBlocks([]),
        },
      );
    const five = await filesOf();
    expect([one.bots, five.bots]).toEqual([1, 5]);
    expect(five.reads).toBe(one.reads);
  });
  it('the team’s two questions to the tracker go out together', async () => {
    const asked: string[] = [];
    let answer = () => undefined as void;
    const both = new Promise<void>((resolve) => (answer = resolve));
    const ask = (what: string) => async () => {
      asked.push(what);
      if (asked.length === 2) answer();
      await both;
      return [];
    };
    const tracker = {
      items: { recent: ask('recent') },
      marks: { botCandidates: ask('candidates') },
    } as unknown as ReturnType<BotHandlerDeps['tracker']>;
    expect(await h({ tracker: () => tracker })['bot:team'](P)).toEqual({
      claims: [],
      triaged: [],
      waiting: 0,
    });
  });
});

describe('removing a bot from the project', () => {
  const head = () => git(brain!, 'rev-parse', 'HEAD').trim();
  const remove = (over: Partial<BotHandlerDeps> = {}) =>
    h(over)['bot:remove'](P, 'triage');
  /** The project page in the brain, which lists these bots. */
  const expects = (bots: string[]) => {
    const file = path.join(brain!, PROJECT_PAGE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      writeProjectPage(
        {
          name: 'Fenix',
          tracker: {
            kind: 'azure-devops',
            organization: 'acme',
            project: 'Shellie',
          },
          signIns: [],
          bots,
        },
        { summary: 'Fenix.', body: '# Fenix\n', today: '2026-12-05' },
      ),
    );
    git(brain!, 'add', '-A');
    git(brain!, 'commit', '-q', '-m', 'project');
  };
  beforeEach(async () => {
    await h()['bot:add'](P);
    await h()['bot:add'](P, 'scope-guard');
    tested();
    await h()['bot:switchOn'](P, await seenAll());
    set({
      agents: { triage: OTHER, 'scope-guard': OTHER },
      limits: { triage: 5, 'scope-guard': 6 },
      off: ['triage'],
    });
    sent = [];
  });

  it('takes its page, draft, agent, limit and OK, stops it, and keeps its runs', async () => {
    await store.start(P, run({}));
    const drafts = deps().drafts;
    for (const id of ['triage', 'scope-guard'])
      await drafts.update(P, id, () => ({
        text: { name: 'New', job: 'New.' },
        base: null,
        asks: [],
      }));
    expect(await remove()).toEqual({ expected: false });
    expect(sent).toEqual(['b1']);
    expect(scheduler.s.dropped).toEqual([`${P} triage`]);
    expect(Object.keys(await drafts.all(P))).toEqual(['scope-guard']);
    const s = botsOf(all, P);
    expect(s).toMatchObject({
      enabled: true,
      agents: { 'scope-guard': OTHER },
      limits: { 'scope-guard': 6 },
      off: [],
    });
    expect(Object.keys(s.accepted)).toEqual(['scope-guard']);
    expect(Object.keys(s.acceptedSince)).toEqual(['scope-guard']);
    const v = await h()['bot:get'](P);
    expect(v.bots.map((b) => b.bot.id)).toEqual(['scope-guard']);
    expect(v.addable).toContain('triage');
    expect(v.runs.map((r) => r.id)).toEqual(['r1']);
  });
  it('added again it needs an OK', async () => {
    await remove();
    await h()['bot:add'](P);
    const v = await h()['bot:get'](P);
    expect(v.bots.find((b) => b.bot.id === 'triage')?.state).toBe('needs-tick');
  });
  it('says when the project’s page still lists it; a page that cannot be read lists nothing', async () => {
    expects(['triage']);
    const before = fs.readFileSync(path.join(brain!, PROJECT_PAGE), 'utf8');
    expect(await remove()).toEqual({ expected: true });
    expect(fs.readFileSync(path.join(brain!, PROJECT_PAGE), 'utf8')).toBe(
      before,
    );
    expects(['scope-guard']);
    expect(await remove()).toEqual({ expected: false });
    fs.writeFileSync(path.join(brain!, PROJECT_PAGE), 'bots: [triage]');
    expect(await remove()).toEqual({ expected: false });
  });
  it('a bot a colleague already removed goes quietly: no commit, and what was kept here is dropped', async () => {
    git(brain!, 'rm', '-q', 'bots/triage.md');
    git(brain!, 'commit', '-q', '-m', 'removed');
    const at = head();
    expect(await remove()).toEqual({ expected: false });
    expect(head()).toBe(at);
    expect(sent).toEqual([]);
    expect(Object.keys(botsOf(all, P).accepted)).toEqual(['scope-guard']);
  });
  it('a page that cannot be removed leaves everything, the run too', async () => {
    const kept = botsOf(all, P);
    const real = new GitClient();
    const failing = Object.assign(Object.create(real), {
      run: (dir: string, args: string[], opts?: object) =>
        args.includes('commit')
          ? Promise.reject(new Error('no commit'))
          : real.run(dir, args, opts),
    }) as GitClient;
    await expect(remove({ git: failing })).rejects.toThrow('no commit');
    expect(botsOf(all, P)).toEqual(kept);
    expect(scheduler.s.dropped).toEqual([]);
    expect(sent).toEqual([]);
  });
  it('settings that cannot be written still stop its run: its page is gone', async () => {
    const settings = {
      ...deps().settings,
      updateBotsOf: async () => {
        throw new Error('disk full');
      },
    };
    await expect(remove({ settings })).rejects.toThrow('disk full');
    expect(scheduler.s.dropped).toEqual([`${P} triage`]);
  });
  it('refuses the bot that is being made, and a project without a brain', async () => {
    await expect(h()['bot:remove'](P, NEW_BOT)).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
    brain = null;
    await expect(remove()).rejects.toThrow(BOT_REFUSALS.brain);
  });
  it('an ask about it is stopped and leaves no draft; one about another bot goes on', async () => {
    const signals: AbortSignal[] = [];
    scheduler.s.askCall = (o) =>
      new Promise((_, reject) => {
        signals.push(o.signal);
        o.signal.addEventListener('abort', () =>
          reject(new BotCallFailed('stopped')),
        );
      });
    const a = api();
    await a.handlers['bot:ask'](P, 'triage', 'Shorter', null);
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    await a.handlers['bot:remove'](P, 'scope-guard');
    expect(signals[0].aborted).toBe(false);
    await a.handlers['bot:remove'](P, 'triage');
    expect(signals[0].aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect((await a.handlers['bot:get'](P)).asking).toBeNull();
    expect(await deps().drafts.all(P)).toEqual({});
  });
  it('a model test that answers after the removal keeps nothing for it', async () => {
    let answer!: () => void;
    const a = api({
      testModel: () => new Promise((resolve) => (answer = () => resolve(null))),
    });
    const testing = a.handlers['bot:test'](P, MODEL, 'triage');
    await vi.waitFor(() => expect(answer).toBeDefined());
    await a.handlers['bot:remove'](P, 'triage');
    answer();
    await testing;
    expect(botsOf(all, P).agents).toEqual({ 'scope-guard': OTHER });
  });
  it('a colleague’s removal that came with a sync stops its run at the next read of the pages', async () => {
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: null,
    };
    await h()['bot:get'](P);
    expect(scheduler.s.dropped).toEqual([]);
    git(brain!, 'rm', '-q', 'bots/triage.md');
    git(brain!, 'commit', '-q', '-m', 'removed');
    await h()['bot:get'](P);
    expect(scheduler.s.dropped).toEqual([`${P} triage`]);
  });
  it('a fix it made still waits, and can be discarded', async () => {
    await h()['bot:add'](P, 'ci-fixer');
    const fix = {
      buildId: 31,
      buildNumber: '20261206.31',
      pipeline: 'CI',
      repo: 'api',
      repoId: 'r1',
      branch: 'main',
      prId: null,
      url: 'https://ado.example/build/31',
      step: 'Run tests',
      why: 'It tried twice.',
      base: 'a'.repeat(40),
      commit: 'b'.repeat(40),
      files: ['upload.ts'],
      left: [],
      diff: '+x',
      state: 'waiting' as const,
    };
    await store.start(
      P,
      run({
        id: 'fx',
        kind: 'custom',
        botId: 'ci-fixer',
        botName: 'Build medic',
        fix,
      } as never),
    );
    await h()['bot:remove'](P, 'ci-fixer');
    expect((await h()['bot:get'](P)).fixes).toMatchObject([
      {
        runId: 'fx',
        botId: 'ci-fixer',
        botName: 'Build medic',
        state: 'waiting',
      },
    ]);
    expect((await h()['bot:run'](P, 'fx'))?.bot).toBeNull();
    const acts: string[] = [];
    Object.assign(scheduler.bots, {
      fixAct: async (_p: string, runId: string, what: string) => {
        acts.push(`${what} ${runId}`);
        return { ok: true };
      },
    });
    expect(await h()['bot:fix'](P, 'fx', 'discard')).toEqual({ ok: true });
    expect(acts).toEqual(['discard fx']);
  });
});

describe('what a run with a model cost here', () => {
  const run = (model: string, eur: number | null, outcome = 'posted') =>
    ({ model, eur, outcome }) as Pick<BotRun, 'model' | 'eur' | 'outcome'>;
  it('the average of three or more priced runs with that model; nothing with fewer', () => {
    const runs = [
      run('m', 0.02),
      run('m', 0.04),
      run('other', 1),
      run('m', null),
      run('m', 0.5, 'running'),
    ];
    expect(modelCost(runs, 'm')).toBeNull();
    expect(modelCost([...runs, run('m', 0.06, 'tried')], 'm')).toEqual({
      runs: 3,
      eur: expect.closeTo(0.04, 6),
    });
  });
});

describe('the view', () => {
  it('a project without a brain, and one without bots', async () => {
    brain = null;
    expect(await h()['bot:get'](P)).toMatchObject({
      project: 'Shellie',
      brain: null,
      bots: [],
      wait: 'nothing-new',
      signedInAs: 'Dries Hoebeke',
      usage: {
        tokens: 41_200,
        eur: 0.1,
        limit: { kind: 'tokens', perDay: 500_000 },
      },
    });
    brain = makeRepo('brain2');
    expect(await h()['bot:get'](P)).toMatchObject({
      brain: { id: 'b1', name: 'Fenix', shared: true },
      bots: [],
    });
    await expect(h()['bot:get']('gone')).rejects.toThrow(
      'The project is not in Shellie any more',
    );
  });
  it('a GitHub project has bots, the Wiki keeper too: offered, added and tried in a repository', async () => {
    const gh = {
      ...connection,
      id: 'g1',
      organizationUrl: 'https://github.com/acme',
      provider: 'github',
    } as Connection;
    const started = () =>
      h({
        connection: (id) => (id === 'g1' ? gh : id === P ? connection : null),
      });
    const handlers = started();
    expect((await handlers['bot:get']('g1')).addable).toContain('wiki-keeper');
    await handlers['bot:add']('g1', 'wiki-keeper');
    await handlers['bot:add']('g1');
    const v = await handlers['bot:get']('g1');
    expect(v.bots.map((b) => b.bot.id).sort()).toEqual([
      'triage',
      'wiki-keeper',
    ]);
    expect(v.addable).not.toContain('wiki-keeper');
    all = {
      projects: {
        ...all.projects,
        g1: { ...defaultBots(), model: MODEL, testedModel: MODEL },
      },
    };
    // One try at a time: this one has handlers of its own.
    await started()['bot:try']('g1', 'wiki-keeper', prKey(3), undefined, 'web');
    expect(scheduler.s.tries.at(-1)).toEqual({
      project: 'g1',
      botId: 'wiki-keeper',
      itemId: prKey(3),
      repo: 'web',
    });
    await expect(handlers['bot:teamRun']('g1', 999, 'web')).rejects.toThrow(
      'The issue is gone',
    );
    await expect(handlers['bot:teamRun'](P, 999)).rejects.toThrow(
      'The work item is gone',
    );
    // Triage is tried on issue 3 of the repository picked.
    await handlers['bot:try']('g1', 'triage', 3, undefined, 'web');
    expect(scheduler.s.tries.at(-1)).toEqual({
      project: 'g1',
      botId: 'triage',
      itemId: 3,
      repo: 'web',
    });
  });
  it('before the scheduler started the view still opens', async () => {
    const v = await h({ bots: () => null })['bot:get'](P);
    expect(v).toMatchObject({ wait: 'off', running: null });
  });
  it('a bot card: creature, who changed it, what it did on this computer', async () => {
    await h()['bot:add'](P);
    await store.start(P, run({ id: 'a', report: report('high') }));
    await store.start(P, run({ id: 'b', itemId: 8, report: report('low') }));
    await store.start(
      P,
      run({ id: 'c', itemId: 9, outcome: 'failed', posted: false, eur: null }),
    );
    await store.start(
      P,
      run({ id: 'old', itemId: 3, startedAt: '2026-11-20T09:00:00.000Z' }),
    );
    await store.start(
      P,
      run({ id: 't', itemId: 4, outcome: 'tried', posted: false }),
    );
    const v = await h()['bot:get'](P);
    expect(v.bots[0]).toMatchObject({
      creature: 'octopus',
      state: 'not-on',
      changed: { by: 'Dries Hoebeke' },
      figures: { runs: 3, failed: 1, unpriced: 1, tokens: 37_600 },
    });
    expect(v.bots[0].figures.eur).toBeCloseTo(0.09);
    expect(v.runs.map((r) => r.id)).toEqual(['t', 'old', 'c', 'b', 'a']);
    expect(v.runs.at(-1)).toMatchObject({ size: 'm', risk: 'high' });
  });
  it('a page that cannot be run is listed as broken', async () => {
    fs.mkdirSync(path.join(brain!, 'bots'));
    fs.writeFileSync(
      path.join(brain!, 'bots', 'prepare.md'),
      '---\nname: Prepare\nkind: prepare\nsince: 2026-12-05T09:00:00Z\n---\n\nDo it.\n',
    );
    git(brain!, 'add', '.');
    git(brain!, 'commit', '-q', '-m', 'a newer bot');
    const v = await h()['bot:get'](P);
    expect(v.broken).toEqual([{ id: 'prepare', reason: 'newer-shellie' }]);
    expect(v.bots).toEqual([]);
  });
  it('a run without its record yet says its own bot and repository', async () => {
    scheduler.s.now = {
      project: P,
      botId: 'wiki-keeper',
      itemId: prKey(27),
      repo: 'web',
      runId: null,
    };
    expect((await h()['bot:get'](P)).running).toMatchObject({
      botId: 'wiki-keeper',
      itemId: prKey(27),
      repo: 'web',
      runId: null,
    });
  });
  it('a run that is going, with its step; a try is told apart', async () => {
    await h()['bot:add'](P);
    await store.start(
      P,
      run({ id: 'now', outcome: 'running', endedAt: null, posted: false }),
    );
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: 'now',
    };
    const a = api();
    a.line(
      P,
      'now',
      JSON.stringify({
        type: 'tool_use',
        part: {
          tool: 'read',
          state: { input: { filePath: '/x/work/brain/wiki/exports.md' } },
        },
      }),
    );
    a.line(P, 'now', 'noise');
    expect(steps).toEqual([
      { project: P, runId: 'now', step: 'Reading the brain: wiki/exports.md' },
    ]);
    expect((await a.handlers['bot:get'](P)).running).toEqual({
      runId: 'now',
      botId: 'triage',
      itemId: 7,
      itemTitle: 'Export fails',
      startedAt: '2026-12-05T09:00:00.000Z',
      kind: 'run',
      step: 'Reading the brain: wiki/exports.md',
    });
    // Another project's run is not this project's.
    scheduler.s.now = {
      project: 'other',
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: 'now',
    };
    expect((await a.handlers['bot:get'](P)).running).toBeNull();
    // What it opened is kept with the run once it ended.
    await store.finish(P, 'now', { outcome: 'posted', endedAt: 'x' });
    await vi.waitFor(() =>
      expect(store.run(P, 'now')?.read).toEqual(['brain/wiki/exports.md']),
    );
  });
});

describe('a bot’s own page', () => {
  it('the card says its week in figures, and what was said of its practice runs', async () => {
    await h()['bot:add'](P);
    const practice = { shadow: true, outcome: 'tried' as const, posted: false };
    await store.start(P, run({ id: 'x', botId: 'other' }));
    await store.start(P, run({ id: 'a', ...practice }));
    await store.start(
      P,
      run({ id: 'b', ...practice, feedback: { right: true, note: '' } }),
    );
    await store.start(P, run({ id: 'c', ...practice, eur: null }));
    await store.start(
      P,
      run({ id: 't', outcome: 'tried', posted: false, eur: 0.1 }),
    );
    const card = (await h()['bot:get'](P)).bots[0];
    expect(card.figures).toMatchObject({
      runs: 3,
      failed: 0,
      unpriced: 1,
      tokens: 37_600,
    });
    expect(card.figures.eur).toBeCloseTo(0.16);
    expect(card.figures.days.at(-1)).toEqual({
      key: '2026-12-05',
      done: 3,
      failed: 0,
    });
    expect(card.judged).toEqual({
      runs: 3,
      right: 1,
      wrong: 0,
      open: ['c', 'a'],
    });
  });
  it('allowed: the OK is for the bot as it is and for this project, whether or not bots are on here', async () => {
    await h()['bot:add'](P);
    tested();
    const allowed = async () => (await h()['bot:get'](P)).bots[0].allowed;
    expect(await allowed()).toBe(false);
    await h()['bot:switchOn'](P, await seenAll());
    expect(await allowed()).toBe(true);
    await h()['bot:switchOff'](P);
    expect(await allowed()).toBe(true);
    set({ off: ['triage'] });
    expect(await allowed()).toBe(true);
    const { onFor } = botsOf(all, P);
    set({ onFor: 'https://dev.azure.com/acme/other' });
    expect(await allowed()).toBe(false);
    set({ onFor: null });
    expect(await allowed()).toBe(true);
    set({ onFor, accepted: { triage: 'triage:comment' } });
    expect(await allowed()).toBe(false);
  });
  it('the view says when it last looked for work', async () => {
    expect((await h()['bot:get'](P)).lastLook).toBeNull();
    await store.looked(P);
    expect((await h()['bot:get'](P)).lastLook).toBe(store.lastLook(P));
  });
  it('its runs, 50 at a time, newest first, or only the failed ones', async () => {
    for (let i = 0; i < 101; i += 1)
      await store.start(
        P,
        run({ id: `r${i}`, ...(i % 50 === 0 ? { outcome: 'failed' } : {}) }),
      );
    await store.start(P, run({ id: 'x', botId: 'other' }));
    const runs = (o: { failed?: boolean; skip: number }) =>
      h()['bot:runs'](P, 'triage', o);
    const first = await runs({ skip: 0 });
    expect(first.more).toBe(true);
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0]).toMatchObject({
      id: 'r100',
      model: MODEL,
      eur: 0.03,
    });
    const second = await runs({ skip: 50 });
    expect(second.rows[0].id).toBe('r50');
    // Exactly one left after these: there is more.
    expect(second).toMatchObject({ more: true });
    expect(await runs({ skip: 51 })).toMatchObject({ more: false });
    expect((await runs({ skip: 100 })).rows.map((r) => r.id)).toEqual(['r0']);
    expect(await runs({ skip: 101 })).toEqual({ rows: [], more: false });
    const failed = await runs({ failed: true, skip: 1 });
    expect(failed.rows.map((r) => r.id)).toEqual(['r50', 'r0']);
    expect(failed.more).toBe(false);
    expect((await runs({ skip: -3 })).rows[0].id).toBe('r100');
    // A person's failed try is no failure of the bot, as in its figures; it is among all its runs.
    await store.start(P, run({ id: 'try', outcome: 'failed', try: true }));
    expect(
      (await runs({ failed: true, skip: 0 })).rows.map((r) => r.id),
    ).toEqual(['r100', 'r50', 'r0']);
    expect((await runs({ skip: 0 })).rows[0].id).toBe('try');
    await expect(
      h()['bot:runs']('gone', 'triage', { skip: 0 }),
    ).rejects.toThrow('not in Shellie');
  });
});

describe('what a bot’s runs say of each other', () => {
  it('a failed run that a newer one took care of says so, wherever it is listed', async () => {
    await h()['bot:add'](P);
    const failed = { outcome: 'failed' as const, posted: false };
    await store.start(P, run({ id: 'old', itemId: 7, ...failed }));
    await store.start(P, run({ id: 'open', itemId: 9, ...failed }));
    await store.start(P, run({ id: 'new', itemId: 7 }));
    for (let i = 0; i < 60; i += 1)
      await store.start(P, run({ id: `r${i}`, itemId: 100 + i }));
    const { rows } = await h()['bot:runs'](P, 'triage', {
      failed: true,
      skip: 0,
    });
    expect(rows.map((r) => [r.id, r.newer])).toEqual([
      ['open', undefined],
      ['old', true],
    ]);
  });
  it('the card counts the practice runs of today', async () => {
    await h()['bot:add'](P);
    const practice = { shadow: true, outcome: 'tried' as const, posted: false };
    await store.start(
      P,
      run({ id: 'y', ...practice, startedAt: '2026-12-03T09:00:00.000Z' }),
    );
    await store.start(P, run({ id: 'a', ...practice }));
    await store.start(P, run({ id: 'b' }));
    expect((await h()['bot:get'](P)).bots[0].practiceToday).toBe(1);
  });
});

describe('trying a bot', () => {
  beforeEach(async () => {
    await h()['bot:add'](P);
  });
  it('needs a tested model and a bot that is there', async () => {
    await expect(h()['bot:try'](P, 'triage', 7)).rejects.toThrow(
      BOT_REFUSALS.model,
    );
    tested();
    await expect(h()['bot:try'](P, 'nope', 7)).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
    await expect(
      h({ bots: () => null })['bot:try'](P, 'triage', 7),
    ).rejects.toThrow(BOT_REFUSALS.notStarted);
    expect(scheduler.s.tries).toEqual([]);
  });
  it('a bot with a model of its own is tried without a default', async () => {
    await h()['bot:add'](P, 'scope-guard');
    set({ agents: { triage: MODEL } });
    await h()['bot:try'](P, 'triage', 7);
    expect(scheduler.s.tries).toHaveLength(1);
    await expect(h()['bot:try'](P, 'scope-guard', 7)).rejects.toThrow(
      BOT_REFUSALS.model,
    );
  });
  it('answers at once; the view says queued, then running, then tried', async () => {
    tested();
    const a = api();
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 5,
      repo: null,
      runId: null,
    };
    expect(await a.handlers['bot:try'](P, 'triage', 7)).toEqual({
      queued: true,
    });
    expect(scheduler.s.tries).toEqual([
      { project: P, botId: 'triage', itemId: 7 },
    ]);
    let v = await a.handlers['bot:get'](P);
    expect(v.queuedTry).toEqual({ itemId: 7 });
    expect(v.running?.kind).toBe('run');
    // One try at a time.
    await expect(a.handlers['bot:try'](P, 'triage', 8)).rejects.toThrow(
      'A try is already going or waiting',
    );
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: null,
    };
    v = await a.handlers['bot:get'](P);
    expect(v.queuedTry).toBeNull();
    expect(v.running?.kind).toBe('try');
    scheduler.s.now = null;
    scheduler.s.endTry!({ outcome: 'tried', runId: 'r9' });
    await vi.waitFor(async () =>
      expect((await a.handlers['bot:get'](P)).tried).toEqual({
        itemId: 7,
        runId: 'r9',
        reason: null,
      }),
    );
    expect(await a.handlers['bot:try'](P, 'triage', 8)).toEqual({
      queued: false,
    });
    expect((await a.handlers['bot:get'](P)).tried).toBeNull();
  });
  it('a try that failed says why', async () => {
    tested();
    const a = api();
    await a.handlers['bot:try'](P, 'triage', 7);
    scheduler.s.endTry!({
      outcome: 'failed',
      kind: 'item',
      reason: 'The bot handed back no report',
      runId: 'r9',
    });
    await vi.waitFor(async () =>
      expect((await a.handlers['bot:get'](P)).tried).toEqual({
        itemId: 7,
        runId: 'r9',
        reason: 'The bot handed back no report',
      }),
    );
  });
  it('posts a try through the engine and passes its refusal on', async () => {
    expect(await h()['bot:postTry'](P, 'r9')).toEqual({ ok: true });
    scheduler.s.postAnswer = {
      ok: false,
      reason: 'The item was triaged in the meantime',
    };
    expect(await h()['bot:postTry'](P, 'r9')).toEqual({
      ok: false,
      reason: 'The item was triaged in the meantime',
    });
    expect(scheduler.s.posted).toEqual(['r9', 'r9']);
  });
  it('throws a try away, and only a try', async () => {
    await store.start(P, run({ id: 't', outcome: 'tried', posted: false }));
    await store.start(P, run({ id: 'p' }));
    await h()['bot:dropTry'](P, 't');
    await h()['bot:dropTry'](P, 'p');
    expect(store.runs(P).map((r) => r.id)).toEqual(['p']);
  });
  it('stops the run of this project only', async () => {
    scheduler.s.now = {
      project: 'other',
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: null,
    };
    await h()['bot:stop'](P);
    expect(scheduler.s.stopped).toBe(0);
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: null,
    };
    await h()['bot:stop'](P);
    expect(scheduler.s.stopped).toBe(1);
  });
});

describe('runs', () => {
  it('one run with what is kept of it', async () => {
    await h()['bot:add'](P);
    await store.start(
      P,
      run({
        id: 'a',
        report: report('high'),
        comment: '**Size M**',
        read: ['x'],
      }),
    );
    const v = await h()['bot:run'](P, 'a');
    expect(v).toMatchObject({
      run: {
        id: 'a',
        model: MODEL,
        comment: '**Size M**',
        read: ['x'],
        eur: 0.03,
      },
      bot: { id: 'triage' },
      itemUrl: 'https://dev.azure.com/acme/Shellie/_workitems/edit/7',
    });
    expect(await h()['bot:run'](P, 'nope')).toBeNull();
  });
  it('keeps feedback on this computer', async () => {
    await store.start(P, run({ id: 'a' }));
    await h()['bot:feedback'](P, 'a', false, '  Two days at most.  ');
    expect(store.run(P, 'a')?.feedback).toEqual({
      right: false,
      note: 'Two days at most.',
    });
    await expect(h()['bot:feedback'](P, 'nope', true, '')).rejects.toThrow(
      'That run is not kept any more',
    );
    expect(server.requests).toEqual([]);
  });
});

describe('what Azure DevOps knows', () => {
  beforeEach(async () => {
    await h()['bot:add'](P);
    ado.add(7, {
      'System.Title': 'Export fails',
      'System.Tags': 'triaging; triaging-beef00',
    });
    ado.add(8, {
      'System.Title': 'Rotate the keys',
      'System.Tags': 'triaged; size-m; risk-high',
    });
    ado.add(9, { 'System.Title': 'Typo on the upload page' });
    ado.add(10, {
      'System.Title': 'Left alone',
      'System.Tags': 'triage-failed',
    });
  });
  it('who is triaging and what was triaged', async () => {
    const t = await h()['bot:team'](P);
    expect(t.claims).toMatchObject([
      { itemId: 7, title: 'Export fails', by: 'Anna' },
    ]);
    expect(t.triaged).toMatchObject([
      { itemId: 8, by: 'Anna', size: 'm', risk: 'high' },
    ]);
  });
  it('marks what this computer triaged itself, however many runs came after it', async () => {
    ado.add(11, { 'System.Title': 'Theirs', 'System.Tags': 'triaged' });
    await store.start(P, run({ id: 'mine', itemId: 8 }));
    await store.start(P, run({ id: 'lost', itemId: 11, outcome: 'failed' }));
    for (let i = 0; i < 60; i += 1)
      await store.start(P, run({ id: `r${i}`, itemId: 100 + i }));
    const t = await h()['bot:team'](P);
    expect(t.triaged.find((x) => x.itemId === 8)?.mine).toBe(true);
    expect(t.triaged.find((x) => x.itemId === 11)?.mine).toBeUndefined();
  });
  it("the item this computer is triaging is not a colleague's", async () => {
    scheduler.s.now = {
      project: P,
      botId: 'triage',
      itemId: 7,
      repo: null,
      runId: null,
    };
    expect((await h()['bot:team'](P)).claims).toEqual([]);
  });
  it('fails when Azure DevOps cannot be asked', async () => {
    await expect(h({ tracker: () => null })['bot:team'](P)).rejects.toThrow(
      'The connection is not there',
    );
  });
  it('items to try: recent ones, by words, by number', async () => {
    const items = h()['bot:items'];
    expect((await items(P, '')).map((i) => [i.id, i.state])).toEqual(
      expect.arrayContaining([
        [7, 'claimed'],
        [8, 'triaged'],
        [9, 'new'],
        [10, 'left'],
      ]),
    );
    expect((await items(P, 'UPLOAD typo')).map((i) => i.id)).toEqual([9]);
    expect((await items(P, '#8'))[0]).toMatchObject({
      id: 8,
      title: 'Rotate the keys',
      size: 'm',
      risk: 'high',
    });
    expect(await items(P, '999')).toEqual([]);
  });
  it("a colleague's triage: the comment that is on the item", async () => {
    const text = '**Size M, risk high.** Because.\n\nTriage, by Shellie';
    server.route('GET', '/Shellie/_apis/wit/workItems/8/comments', {
      body: {
        comments: [
          {
            text,
            createdBy: { displayName: 'Bram' },
            createdDate: '2026-12-04T17:20:00Z',
          },
          {
            text: 'Thanks',
            createdBy: { displayName: 'Anna' },
            createdDate: 'x',
          },
        ],
      },
    });
    expect(await h()['bot:teamRun'](P, 8)).toMatchObject({
      itemId: 8,
      title: 'Rotate the keys',
      comment: text,
      by: 'Bram',
      tags: ['triaged', 'size-m', 'risk-high'],
      itemUrl: 'https://dev.azure.com/acme/Shellie/_workitems/edit/8',
    });
  });
  it('gives an item that was left alone to the bots again', async () => {
    await store.itemFailed(P, 10);
    await h()['bot:retry'](P, 10);
    expect(ado.tags(10)).toEqual([]);
    expect(store.itemFailures(P, 10)).toBeNull();
    expect(scheduler.s.looked).toEqual([P]);
    expect(scheduler.s.forgotten).toEqual([{ itemId: 10, repo: null }]);
  });
  it('Try again on what a person started starts it again, also when the bot asked something there', async () => {
    await store.start(
      P,
      run({
        id: 'mine',
        botId: 'implementer',
        kind: 'implementer',
        outcome: 'failed',
        wish: 'w1',
        implement: {
          result: 'asked',
          criteria: [],
          repositories: [],
          approach: null,
          questions: [],
          round: 1,
          asked: true,
          picked: true,
        },
      }),
    );
    await store.itemFailed(P, 7);
    const started: unknown[] = [];
    let answer: Awaited<ReturnType<Bots['start']>> = { ok: true };
    const bots = {
      ...scheduler.bots,
      start: async (...a: unknown[]) => {
        started.push(a);
        return answer;
      },
    } as unknown as Bots;
    const handlers = h({ bots: () => bots });
    expect(await handlers['bot:run'](P, 'mine')).not.toHaveProperty('byTry');
    await handlers['bot:retry'](P, 7, 'implementer');
    expect(started).toEqual([
      [
        P,
        'implementer',
        {
          itemId: 7,
          repo: null,
          title: 'Export fails',
          id: expect.any(String),
        },
      ],
    ]);
    expect(store.itemFailures(P, 7)).toBeNull();
    expect(scheduler.s.looked).toEqual([]);
    answer = { ok: false, reason: 'The item is closed.' };
    await expect(handlers['bot:retry'](P, 7, 'implementer')).rejects.toThrow(
      'The item is closed.',
    );
  });
});

describe('the Brain keeper on the screens', () => {
  const PAGE = '# Orders\n\n## Reordering\n\nReordering copies every line.\n';
  const writer = {
    git: new GitClient(),
    person: { installId: 'other', name: 'Anna Peeters' },
  };
  const proposal = (over: Partial<KeeperProposal> = {}): KeeperProposal => ({
    id: 'p1',
    itemId: 7,
    itemTitle: 'Reorder',
    prs: [8],
    page: 'wiki/orders.md',
    section: 'Reordering',
    before: 'copies every line',
    after: 'copies only orderable lines',
    why: 'Decided in the item.',
    evidence: [{ kind: 'pr', id: 8 }],
    by: 'Anna Peeters',
    at: '2026-12-05T09:00:00.000Z',
    state: 'open',
    answered: null,
    ...over,
  });
  const note = (p: KeeperProposal | null, question = false) =>
    noteRun(writer, brain!, {
      itemId: 7,
      prs: [8],
      at: '2026-12-05T09:00:00.000Z',
      proposal: p,
      question: question
        ? {
            id: 'q1',
            itemId: 9,
            itemTitle: 'Quotes',
            question: 'Do quotes keep their prices?',
            by: 'Anna Peeters',
            at: '2026-12-05T09:30:00.000Z',
            state: 'open',
            answered: null,
          }
        : null,
    });
  const pageNow = () =>
    fs.readFileSync(path.join(brain!, 'wiki', 'orders.md'), 'utf8');
  beforeEach(() => {
    fs.mkdirSync(path.join(brain!, 'wiki'), { recursive: true });
    fs.mkdirSync(path.join(brain!, 'brain'), { recursive: true });
    fs.writeFileSync(path.join(brain!, 'wiki', 'orders.md'), PAGE);
    git(brain!, 'add', '-A');
    git(brain!, 'commit', '-q', '-m', 'page');
  });

  it('adds a bot of a kind, once, and says which kinds are still to add', async () => {
    expect((await h()['bot:get'](P)).addable).toEqual([
      'triage',
      'implementer',
      'keeper',
      'security-auditor',
      'scope-guard',
      'ci-fixer',
      'pr-reviewer',
      'wiki-keeper',
    ]);
    await h()['bot:add'](P, 'keeper');
    expect(page('keeper')).toMatchObject({
      ok: true,
      bot: { id: 'keeper', kind: 'keeper', name: 'Brain keeper' },
    });
    await expect(h()['bot:add'](P, 'keeper')).rejects.toThrow(
      BOT_REFUSALS.exists,
    );
    await expect(h()['bot:add'](P, 'nope' as never)).rejects.toThrow(
      BOT_REFUSALS.kind,
    );
    const v = await h()['bot:get'](P);
    expect(v.addable).toEqual([
      'triage',
      'implementer',
      'security-auditor',
      'scope-guard',
      'ci-fixer',
      'pr-reviewer',
      'wiki-keeper',
    ]);
    expect(v.bots[0].keeper).toEqual({
      checked: 0,
      proposed: 0,
      covered: 0,
      asked: 0,
      accepted: 0,
      declined: 0,
    });
  });

  it('takes the Security auditor to no work items, and tries its failed part again without a tag', async () => {
    await h()['bot:add'](P, 'security-auditor');
    await expect(h()['bot:items'](P, '', 'security-auditor')).rejects.toThrow(
      BOT_REFUSALS.noItem,
    );
    await expect(
      h()['bot:retry'](P, -3, 'security-auditor'),
    ).resolves.toBeUndefined();
  });

  it('adds a ready-made bot with its own blocks, which the colleague ticks like any bot', async () => {
    set({ enabled: true });
    await h()['bot:add'](P, 'scope-guard');
    const read = page('scope-guard');
    expect(read).toMatchObject({
      ok: true,
      bot: {
        id: 'scope-guard',
        kind: 'custom',
        name: 'Scope guard',
        blocks: {
          starts: 'new-work-item',
          reads: ['brain', 'work-items'],
          writes: ['comment', 'tags'],
          tags: ['scope-in', 'scope-out', 'scope-unclear'],
          creature: 'puffer',
        },
      },
    });
    let v = await h()['bot:get'](P);
    expect(v.addable).toEqual([
      'triage',
      'implementer',
      'keeper',
      'security-auditor',
      'ci-fixer',
      'pr-reviewer',
      'wiki-keeper',
    ]);
    expect(v.bots[0]).toMatchObject({
      creature: 'puffer',
      state: 'needs-tick',
    });
    await h()['bot:accept'](P, 'scope-guard', seen('scope-guard'));
    v = await h()['bot:get'](P);
    expect(v.bots[0].state).toBe('on');
    expect(v.settings.accepted['scope-guard']).toBe(
      'custom:new-work-item|brain,work-items|comment,tags|scope-in,scope-out,scope-unclear',
    );
  });

  it('the pull request reviewer is tried on open pull requests, each under its own key', async () => {
    set({ enabled: true });
    await h()['bot:add'](P, 'pr-reviewer');
    expect(page('pr-reviewer')).toMatchObject({
      ok: true,
      bot: {
        kind: 'custom',
        name: 'Pull request reviewer',
        blocks: {
          starts: 'pull-request',
          reads: ['pull-requests', 'repos', 'brain', 'work-items'],
          writes: ['pr-comment'],
          tags: [],
          creature: 'crab',
        },
      },
    });
    const real = deps().tracker(P)!;
    const pr = (id: number, title: string) => ({
      id,
      repo: 'api',
      repoId: 'r1',
      title,
      description: '',
      author: 'Anna Peeters',
      source: 'f',
      target: 'main',
      isDraft: false,
      createdAt: '2026-12-05T08:00:00Z',
      url: `https://ado.example/pr/${id}`,
    });
    const status = (description: string, version: number) => ({
      id: version,
      genre: 'shellie-bot',
      name: 'pr-reviewer',
      state: 'succeeded',
      description,
      version,
      createdAt: new Date(NOW).toISOString(),
    });
    const tracker = () =>
      overlay(
        real,
        inParts({
          open: async () => [pr(9, 'Retry uploads'), pr(10, 'Fix typo')],
          versions: async () => [
            { id: 1, createdAt: '2026-12-05T08:00:00Z', head: 'a', base: null },
            { id: 2, createdAt: '2026-12-05T09:00:00Z', head: 'b', base: null },
          ],
          prMarks: async (_p: string, _r: string, id: number) =>
            // 9: the newest version was read. 10: only an earlier one.
            prMarksOf(
              [status('checked · Bo’s computer', id === 9 ? 2 : 1)],
              'pr-reviewer',
            ),
        }),
      );
    const items = h({ tracker })['bot:items'];
    expect(await items(P, '', 'pr-reviewer')).toEqual([
      expect.objectContaining({
        id: prKey(9),
        title: 'Retry uploads',
        type: 'api',
        state: 'triaged',
        by: 'Anna Peeters',
        changedAt: '2026-12-05T09:00:00Z',
      }),
      expect.objectContaining({ id: prKey(10), state: 'new' }),
    ]);
    expect((await items(P, 'typo', 'pr-reviewer')).map((i) => i.id)).toEqual([
      prKey(10),
    ]);
    expect((await items(P, '#9', 'pr-reviewer')).map((i) => i.id)).toEqual([
      prKey(9),
    ]);
    // A pull request this computer left is given back without a word to Azure DevOps.
    await store.itemFailed(P, prKey(9));
    expect(store.skippedItems(P, 3_600_000)).toEqual([String(prKey(9))]);
    await h({ tracker })['bot:retry'](P, prKey(9), 'pr-reviewer');
    expect(store.skippedItems(P, 3_600_000)).toEqual([]);
  });

  it('a bot that keeps the wiki is tried on merged pull requests, and Try again takes its mark off', async () => {
    set({ enabled: true });
    await h()['bot:add'](P, 'wiki-keeper');
    expect(page('wiki-keeper')).toMatchObject({
      ok: true,
      bot: {
        blocks: {
          starts: 'merged-pull-request',
          reads: ['pull-requests', 'wiki', 'repos', 'brain'],
          writes: ['wiki'],
        },
      },
    });
    const real = deps().tracker(P)!;
    const merged = (id: number, title: string, commit: string | null) => ({
      id,
      repo: 'api',
      repoId: 'r1',
      title,
      description: '',
      author: 'Anna Peeters',
      source: 'f',
      target: 'main',
      isDraft: false,
      createdAt: '2026-12-05T08:00:00Z',
      closedAt: '2026-12-06T08:00:00Z',
      ...(commit ? { merged: { commit, onto: null } } : {}),
      url: `https://ado.example/pr/${id}`,
    });
    let marks = [mergedMark('wiki-keeper', 8).replace(/^refs\//, '')];
    const deleted: string[] = [];
    const all = [
      merged(8, 'Retry uploads', 'a'.repeat(40)),
      merged(7, 'Fix typo', 'b'.repeat(40)),
      // Abandoned: nothing was merged.
      merged(6, 'Dropped', null),
    ];
    const tracker = () =>
      overlay(
        real,
        inParts({
          closed: async () => all,
          'pulls.forBot': async (_p: string, id: number) =>
            all.find((p) => p.id === id) ?? null,
          refsUnder: async () => marks,
          deleteRef: async (_p: string, _r: string, name: string) => {
            deleted.push(name);
            marks = [];
            return true;
          },
        }),
      );
    const items = h({ tracker })['bot:items'];
    expect(await items(P, '', 'wiki-keeper')).toEqual([
      expect.objectContaining({
        id: prKey(8),
        title: 'Retry uploads',
        type: 'api',
        state: 'triaged',
        changedAt: '2026-12-06T08:00:00Z',
      }),
      expect.objectContaining({ id: prKey(7), state: 'new' }),
    ]);
    expect((await items(P, 'typo', 'wiki-keeper')).map((i) => i.id)).toEqual([
      prKey(7),
    ]);
    await store.itemFailed(P, prKey(8));
    await h({ tracker })['bot:retry'](P, prKey(8), 'wiki-keeper');
    expect(scheduler.s.forgotten).toEqual([{ itemId: prKey(8), repo: null }]);
    expect(scheduler.s.looked).toEqual([P]);
    expect(deleted).toEqual([mergedMark('wiki-keeper', 8)]);
    expect(store.skippedItems(P, 3_600_000)).toEqual([]);

    // An old failed row: a newer run waits, is going or posted, so its mark stays and nothing is asked for.
    const retry = (repo: string | null = null) =>
      h({ tracker })['bot:retry'](P, prKey(8), 'wiki-keeper', repo);
    const wiki = (over: Partial<BotRun>) =>
      run({ botId: 'wiki-keeper', itemId: prKey(8), ...over });
    await store.start(P, wiki({ id: 'old', outcome: 'failed', posted: false }));
    deleted.length = 0;
    scheduler.s.looked = [];
    scheduler.s.waits = true;
    await expect(retry()).rejects.toThrow(NEWER_GOING);
    scheduler.s.waits = false;
    await store.start(P, wiki({ id: 'new', outcome: 'posted' }));
    await expect(retry()).rejects.toThrow(NEWER_DONE);
    expect((await h()['bot:run'](P, 'old'))?.newer).toBe(NEWER_DONE);
    expect(deleted).toEqual([]);
    expect(scheduler.s.looked).toEqual([]);
    // The same number in another repository is another pull request.
    await retry('web');
    expect(deleted).toHaveLength(1);
  });

  it('two clicks on Try again take the mark off once', async () => {
    await h()['bot:add'](P, 'wiki-keeper');
    let asked = 0;
    const tracker = () =>
      overlay(
        deps().tracker(P)!,
        inParts({
          'pulls.forBot': async () => {
            asked += 1;
            return null;
          },
        }),
      );
    const handlers = h({ tracker });
    const click = () => handlers['bot:retry'](P, prKey(8), 'wiki-keeper');
    const both = await Promise.allSettled([click(), click()]);
    expect(both.map((b) => b.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(asked).toBe(1);
  });

  it('a failed-build bot is tried on failed builds, its fix waits in the view, and the colleague decides', async () => {
    set({ enabled: true });
    await h()['bot:add'](P, 'ci-fixer');
    const real = deps().tracker(P)!;
    const failed = (id: number, branch: string) => ({
      id,
      number: `20261206.${id}`,
      pipelineId: 4,
      pipeline: 'CI',
      repo: 'api',
      repoId: 'r1',
      branch,
      commit: 'a'.repeat(40),
      prId: null as number | null,
      prAuthorId: null as string | null,
      finishedAt: '2026-12-06T11:00:00Z',
      url: `https://ado.example/build/${id}`,
    });
    const tracker = () =>
      overlay(
        real,
        inParts({
          failedBuilds: async () => [
            failed(31, 'main'),
            failed(32, 'feature/x'),
            // A pull request by someone outside the team: a try may take it, a real run would not.
            { ...failed(33, 'theirs'), prId: 12, prAuthorId: 'id-of-stranger' },
          ],
          refsUnder: async () => [
            buildMark('ci-fixer', 31).replace(/^refs\//, ''),
          ],
        }),
      );
    const items = h({
      tracker,
      teamMembers: async () => new Set(['id-of-ada']),
    })['bot:items'];
    expect(await items(P, '', 'ci-fixer')).toEqual([
      expect.objectContaining({
        id: buildKey(31),
        title: 'CI 20261206.31 on main',
        type: 'api',
        state: 'triaged',
      }),
      expect.objectContaining({ id: buildKey(32), state: 'new' }),
      expect.objectContaining({ id: buildKey(33), notTeam: true }),
    ]);
    expect((await items(P, '', 'ci-fixer'))[1]).not.toHaveProperty('notTeam');
    // The team could not be read: GitHub's own reason shows; any other failure keeps the usual words.
    const unread = (e: Error) =>
      h({ tracker, teamMembers: () => Promise.reject(e) })['bot:items'](
        P,
        '',
        'ci-fixer',
      );
    const said =
      'GitHub did not list the repository’s collaborators, so nobody counts as team.';
    expect((await unread(new TrackerTeamUnread(said, 403)))[2]).toMatchObject({
      notTeam: true,
      notTeamWhy: said,
    });
    const plain = (await unread(new Error('offline')))[2];
    expect(plain).toMatchObject({ notTeam: true });
    expect(plain).not.toHaveProperty('notTeamWhy');
    expect((await items(P, 'feature', 'ci-fixer')).map((i) => i.id)).toEqual([
      buildKey(32),
    ]);
    expect((await items(P, 'build 31', 'ci-fixer')).map((i) => i.id)).toEqual([
      buildKey(31),
    ]);

    const fix = {
      buildId: 31,
      buildNumber: '20261206.31',
      pipeline: 'CI',
      repo: 'api',
      repoId: 'r1',
      branch: 'main',
      prId: null,
      url: 'https://ado.example/build/31',
      step: 'Run tests',
      why: 'It tried twice.',
      base: 'a'.repeat(40),
      commit: 'b'.repeat(40),
      files: ['upload.ts'],
      left: [],
      diff: '+x',
      state: 'waiting' as const,
    };
    const made = run({
      id: 'fx',
      kind: 'custom',
      botId: 'ci-fixer',
      itemId: buildKey(31),
      itemTitle: 'CI 20261206.31 on main',
      comment: null,
      fix,
    } as never);
    await store.start(P, made);
    const acts: string[] = [];
    Object.assign(scheduler.bots, {
      fixAct: async (_p: string, runId: string, what: string) => {
        acts.push(`${what} ${runId}`);
        return { ok: true };
      },
    });
    const v = await h()['bot:get'](P);
    expect(v.fixes).toEqual([
      expect.objectContaining({ runId: 'fx', botId: 'ci-fixer', diff: '+x' }),
    ]);
    // A row of the list carries the fix without its diff; the run's page has it.
    expect(v.runs[0].fix).toMatchObject({ step: 'Run tests' });
    expect(v.runs[0].fix).not.toHaveProperty('diff');
    expect((await h()['bot:run'](P, 'fx'))?.run.fixDiff).toBe('+x');
    expect(await h()['bot:fix'](P, 'fx', 'open')).toEqual({ ok: true });
    await expect(h()['bot:fix'](P, 'fx', 'merge' as never)).rejects.toThrow(
      'Not something to do with a fix',
    );
    expect(acts).toEqual(['open fx']);
    // Only a try's fix goes with the try: this run is none.
    await h()['bot:dropTry'](P, 'fx');
    expect(acts).toEqual(['open fx']);
    expect(store.run(P, 'fx')?.fix?.state).toBe('waiting');
    // A fix that was decided on waits no more.
    await store.finish(P, 'fx', { fix: { ...fix, state: 'pushed' } });
    expect((await h()['bot:get'](P)).fixes).toEqual([]);
    // A build this computer left is forgotten here, without a word to Azure DevOps.
    await store.itemFailed(P, buildKey(32));
    await h()['bot:retry'](P, buildKey(32), 'ci-fixer');
    expect(scheduler.s.forgotten).toEqual([
      { itemId: buildKey(32), repo: null },
    ]);
    expect(scheduler.s.looked).toEqual([P]);
    expect(store.skippedItems(P, 3_600_000)).toEqual([]);
  });

  it('items to try, and an item given back, go by the marks of the bot that is asked about', async () => {
    await h()['bot:add'](P, 'scope-guard');
    ado.add(21, { 'System.Title': 'Checked by the guard' });
    ado.retag(21, 'scope-guard-checked; scope-out');
    ado.add(22, { 'System.Title': 'Left by the guard' });
    ado.retag(22, 'triaged; scope-guard-check-failed');
    const state = async (id: number, botId?: string) =>
      (await h()['bot:items'](P, `#${id}`, botId))[0].state;
    expect(await state(21, 'scope-guard')).toBe('triaged');
    expect(await state(21)).toBe('new');
    expect(await state(22, 'scope-guard')).toBe('left');
    expect(await state(22)).toBe('triaged');
    await h()['bot:retry'](P, 22, 'scope-guard');
    expect(ado.tags(22)).toEqual(['triaged']);
  });

  it('the Implementer’s items go by its own marks, never Triage’s', async () => {
    await h()['bot:add'](P, 'implementer');
    ado.add(23, { 'System.Title': 'Left by the Implementer' });
    ado.retag(23, 'triaged; implementer-check-failed');
    const state = async (botId?: string) =>
      (await h()['bot:items'](P, '#23', botId))[0].state;
    expect(await state('implementer')).toBe('left');
    await h()['bot:retry'](P, 23, 'implementer');
    expect(ado.tags(23)).toEqual(['triaged']);
  });

  it('keeps with which agent the Implementer was allowed, and refuses an OK read for the other', async () => {
    await h()['bot:add'](P, 'implementer');
    const p = page('implementer');
    if (!p.ok) throw new Error('no page');
    set({ enabled: true, agents: { implementer: 'lab/m1' } });
    const accept = (model: string) =>
      h()['bot:accept'](P, 'implementer', botSeen(p.bot, model));
    await expect(accept('claude-code:haiku')).rejects.toThrow(
      BOT_REFUSALS.changed,
    );
    expect((await accept('lab/m1')).accepted.implementer).toBe(
      botGrant(p.bot, 'lab/m1'),
    );
    const on = await h()['bot:switchOn'](P, {
      implementer: botSeen(p.bot, 'lab/m1'),
    });
    expect(on.accepted.implementer).toBe(botGrant(p.bot, 'lab/m1'));
  });

  it('adds the Implementer once, practising', async () => {
    await h()['bot:add'](P, 'implementer');
    expect(page('implementer')).toMatchObject({
      ok: true,
      bot: { id: 'implementer', kind: 'implementer', shadow: true },
    });
    expect((await h()['bot:get'](P)).addable).not.toContain('implementer');
    await expect(h()['bot:add'](P, 'implementer')).rejects.toThrow(
      BOT_REFUSALS.exists,
    );
  });

  it.each([
    'implementer-asked',
    'implementer-clear',
    'Implementer-Check-Failed; implementer-asked; implementer-clear',
  ])('Try again of the Implementer takes off %s', async (tags) => {
    await h()['bot:add'](P, 'implementer');
    ado.add(23);
    ado.retag(23, `triaged; size-s; ${tags}; implementer-working`);
    await store.itemFailed(P, 23);
    await h()['bot:retry'](P, 23, 'implementer');
    expect(ado.tags(23)).toEqual(['triaged', 'size-s', 'implementer-working']);
    expect(store.itemFailures(P, 23)).toBeNull();
    expect(scheduler.s.forgotten).toEqual([{ itemId: 23, repo: null }]);
    expect(scheduler.s.looked).toEqual([P]);
  });

  it('is tested on finished items, with a model that is chosen, and no other bot is', async () => {
    await h()['bot:add'](P, 'implementer');
    await h()['bot:add'](P, 'triage');
    set({ model: null, testedModel: null });
    await expect(
      h()['bot:pastTest'](P, 'implementer', false),
    ).rejects.toThrow();
    tested();
    await expect(h()['bot:pastTest'](P, 'triage', false)).rejects.toThrow(
      /Only a bot that builds/,
    );
    expect(scheduler.s.past).toEqual([]);
    await h()['bot:pastTest'](P, 'implementer', true);
    await h()['bot:pastStop'](P);
    expect(scheduler.s.past).toEqual([`${P} implementer true`, `stop ${P}`]);
  });

  it('shows its builds only when they are on, and a build on the page of its run', async () => {
    await h()['bot:add'](P, 'implementer');
    await store.start(
      P,
      run({
        id: 'im1',
        botId: 'implementer',
        kind: 'implementer',
        implement: {
          result: 'clear',
          criteria: [],
          repositories: [],
          approach: null,
          questions: [],
          round: 1,
          asked: false,
        },
      }),
    );
    expect(await h()['bot:get'](P)).toMatchObject({
      builds: [],
      building: null,
    });
    expect(await h()['bot:run'](P, 'im1')).not.toHaveProperty('build');
    expect(await h()['build:stop'](P, 'b1')).toMatchObject({ ok: false });

    const build = aBuild({ project: P, runId: 'im1', state: 'stuck' });
    const lane = {
      all: () => [build],
      whyNoOpencode: () => null,
      state: () => ({
        current: null,
        going: false,
        wait: null,
        unreadable: [],
        owed: [],
        resting: [],
        forgotten: [],
      }),
    };
    const on = h({
      builds: { all: () => [build], usedToday: () => ({ tokens: 7, eur: 0 }) },
      bots: () => ({ ...scheduler.bots, lane }) as unknown as Bots,
    });
    expect(await on['bot:get'](P)).toMatchObject({
      builds: [{ id: 'b1', state: 'stuck' }],
      building: {
        limits: {
          implementer: {
            limit: { kind: 'tokens', perDay: 20_000_000 },
            used: { tokens: 7 },
          },
        },
      },
    });
    expect((await on['bot:run'](P, 'im1'))?.build?.id).toBe('b1');
  });

  it('lets a build be kept that nobody took over only when the project cannot be shown', async () => {
    const build = aBuild({ project: P, state: 'stuck' });
    const keep = vi.fn(async () => ({ ok: false, reason: 'the lane' }));
    const lane = {
      keep,
      all: () => [build],
      whyNoOpencode: () => null,
      state: () => ({
        current: null,
        going: false,
        wait: null,
        standsStill: false,
        unreadable: [],
        owed: [],
        resting: [],
        forgotten: [],
      }),
    };
    const on = (over: Partial<BotHandlerDeps> = {}) =>
      h({
        builds: {
          all: () => [build],
          usedToday: () => ({ tokens: 0, eur: 0 }),
        },
        tasks: () => [testTask({ id: 't1', botBuild: build.id })],
        bots: () => ({ ...scheduler.bots, lane }) as unknown as Bots,
        ...over,
      });
    expect(await on()['build:keep'](P, 'b1')).toMatchObject({
      reason: 'Take this build over first. Then you can keep it.',
    });
    expect(keep).not.toHaveBeenCalled();
    const gone = on({ connection: () => null });
    await expect(gone['bot:get'](P)).rejects.toThrow('not in Shellie');
    expect(await gone['build:keep'](P, 'b1')).toMatchObject({
      reason: 'the lane',
    });
  });

  it('shows a build whose run is not kept any more, and tells the lane of a pause at once', async () => {
    const build = aBuild({ project: P, runId: 'gone', state: 'ready' });
    const recheck = vi.fn(async () => undefined);
    const lane = {
      recheck,
      all: () => [build],
      state: () => ({
        current: null,
        going: false,
        wait: null,
        standsStill: false,
        unreadable: [],
        owed: [],
        resting: [],
        forgotten: [],
      }),
    };
    const on = h({
      builds: { all: () => [build], usedToday: () => ({ tokens: 0, eur: 0 }) },
      bots: () => ({ ...scheduler.bots, lane }) as unknown as Bots,
    });
    expect(await on['bot:run'](P, 'gone')).toMatchObject({
      run: { id: 'gone', implement: { result: 'clear' } },
      build: { id: 'b1' },
    });
    await on['bot:pause'](P, true);
    await on['bot:pause'](P, false);
    expect(recheck).toHaveBeenCalledTimes(2);
  });

  it('Try again leaves an item that a build on this computer is stuck on', async () => {
    await h()['bot:add'](P, 'implementer');
    ado.add(23);
    const tags = 'triaged; implementer-check-failed';
    ado.retag(23, tags);
    const stuck = aBuild({
      project: P,
      state: 'stuck',
      item: { ...aBuild().item, itemId: 23 },
    });
    let builds = [stuck];
    const retry = () =>
      h({
        builds: { all: () => builds, usedToday: () => ({ tokens: 0, eur: 0 }) },
      })['bot:retry'](P, 23, 'implementer');
    await expect(retry()).rejects.toThrow(
      'A build on this computer is stuck on this item. Press Try again on the build, or let go of it there.',
    );
    expect(ado.tags(23)).toEqual(tags.split('; '));
    // It ended since, or it is about another item.
    builds = [{ ...stuck, state: 'let-go' }];
    await retry();
    expect(ado.tags(23)).toEqual(['triaged']);
  });

  it('Try again leaves an item that a build has', async () => {
    await h()['bot:add'](P, 'implementer');
    ado.add(23);
    const tags = 'triaged; implementer-working; implementer-working-00c1a1';
    ado.retag(23, tags);
    await expect(h()['bot:retry'](P, 23, 'implementer')).rejects.toThrow(
      'This item is being built',
    );
    expect(ado.tags(23)).toEqual(tags.split('; '));
  });

  it.each([
    ['feature', 'implementer-check-failed'],
    ['person', 'implementer-check-failed'],
    ['gave-up', 'implementer-check-failed'],
    ['clear', 'implementer-clear'],
    ['asked', 'implementer-asked'],
    ['too-big', 'implementer-asked'],
  ] as const)(
    'Try again works on the Implementer’s own posted run: %s',
    async (result, tag) => {
      await h()['bot:add'](P, 'implementer');
      ado.add(23);
      ado.retag(23, `triaged; ${tag}`);
      const checked = (over: Partial<BotRun>) =>
        run({ botId: 'implementer', kind: 'implementer', itemId: 23, ...over });
      await store.start(P, checked({ id: 'old', outcome: 'failed' }));
      await store.start(
        P,
        checked({
          id: 'new',
          implement: {
            result,
            criteria: [],
            repositories: [],
            approach: null,
            questions: [],
            round: 0,
            asked: tag === 'implementer-asked',
          },
        }),
      );
      const retry = () => h()['bot:retry'](P, 23, 'implementer');
      // One that waits or is going has the item: its marks are that run's.
      scheduler.s.waits = true;
      await expect(retry()).rejects.toThrow(NEWER_GOING);
      scheduler.s.waits = false;
      expect(ado.tags(23)).toEqual(['triaged', tag]);
      // An older failed run still says that a newer one had the item.
      expect((await h()['bot:run'](P, 'old'))?.newer).toBe(NEWER_DONE);

      await retry();
      expect(ado.tags(23)).toEqual(['triaged']);
      expect(scheduler.s.forgotten).toEqual([{ itemId: 23, repo: null }]);
      expect(scheduler.s.looked).toEqual([P]);

      await store.start(P, checked({ id: 'going', outcome: 'running' }));
      await expect(retry()).rejects.toThrow(NEWER_GOING);
    },
  );

  it('an older check says that a newer run looked at the item again', async () => {
    await h()['bot:add'](P, 'implementer');
    const implement = {
      result: 'asked' as const,
      criteria: [],
      repositories: [],
      approach: null,
      questions: [],
      round: 1,
      asked: true,
    };
    const add = (id: string, over: Partial<BotRun> = {}) =>
      store.start(
        P,
        run({
          id,
          botId: 'implementer',
          kind: 'implementer',
          itemId: 23,
          implement,
          ...over,
        }),
      );
    const newer = async (id: string) => (await h()['bot:run'](P, id))?.newer;
    await add('old');
    await add('other', { itemId: 24 });
    await add('failed', { outcome: 'failed', implement: undefined });
    await add('going', { outcome: 'running', implement: undefined });
    await add('draft', { outcome: 'tried', posted: false, draft: true });
    // None of these came to anything on this item.
    expect(await newer('old')).toBeUndefined();
    await add('new', { outcome: 'tried', posted: false });
    expect(await newer('old')).toBe(NEWER_CHECKED);
    expect(await newer('new')).toBeUndefined();
    expect(await newer('other')).toBeUndefined();
  });

  describe('the Implementer’s runs on this computer', () => {
    const implement = {
      result: 'asked' as const,
      criteria: [],
      repositories: [],
      approach: null,
      questions: [],
      round: 1,
      asked: false,
    };
    const add = (id: string, over: Partial<BotRun> = {}) =>
      store.start(
        P,
        run({
          id,
          botId: 'implementer',
          kind: 'implementer',
          itemId: 23,
          outcome: 'tried',
          posted: false,
          shadow: true,
          implement,
          ...over,
        }),
      );
    const failed = {
      outcome: 'failed',
      implement: undefined,
      shadow: undefined,
    } as const;
    beforeEach(() => h()['bot:add'](P, 'implementer'));

    it('Try again means a try for a person’s own try and for an item one picked', async () => {
      const byTry = async (id: string) => (await h()['bot:run'](P, id))?.byTry;
      await add('try', { shadow: undefined, try: true });
      await add('fell', { ...failed, try: true, itemId: 24 });
      await add('own', { ...failed, itemId: 25 });
      expect(await byTry('try')).toBe(true);
      expect(await byTry('fell')).toBe(true);
      expect(await byTry('own')).toBeUndefined();

      await add('pick', {
        outcome: 'posted',
        shadow: undefined,
        itemId: 25,
        implement: { ...implement, asked: true, picked: true },
      });
      await add('after', { ...failed, itemId: 25 });
      expect(await byTry('after')).toBe(true);
      // The list of runs gives an item back with the other call, which would take its open question off.
      const { rows } = await h()['bot:runs'](P, 'implementer', { skip: 0 });
      expect(rows.filter((r) => r.byTry).map((r) => r.id)).toEqual([
        'after',
        'pick',
        'own',
        'fell',
        'try',
      ]);
    });

    it('Try again means a try where a question a person posted stands', async () => {
      const byTry = async (id: string) => (await h()['bot:run'](P, id))?.byTry;
      const posted = (over: Partial<BotRun> = {}): Partial<BotRun> => ({
        outcome: 'posted',
        posted: true,
        implement: { ...implement, asked: true },
        ...over,
      });
      // The bot's own, live: as before, also when it practises on the item later.
      await add('live', posted({ shadow: undefined, itemId: 24 }));
      await add('practised', { itemId: 24 });
      expect(await byTry('live')).toBeUndefined();
      expect(await byTry('practised')).toBeUndefined();

      await add('hand', posted());
      expect(await byTry('hand')).toBe(true);
      // The next round of it is the bot's own, and a run that failed since changes nothing on the item.
      await add('round2', posted({ shadow: undefined }));
      await add('fell', failed);
      const { rows } = await h()['bot:runs'](P, 'implementer', { skip: 0 });
      expect(rows.filter((r) => r.byTry).map((r) => r.id)).toEqual([
        'fell',
        'round2',
        'hand',
      ]);
      // Answered and found clear: no question stands any more.
      await add(
        'clear',
        posted({
          shadow: undefined,
          implement: { ...implement, result: 'clear' },
        }),
      );
      expect(await byTry('clear')).toBeUndefined();
      expect(await byTry('hand')).toBeUndefined();
    });

    it('the tags of an item say when it is closed', async () => {
      ado.add(26);
      expect(await h()['bot:teamRun'](P, 26, null)).not.toHaveProperty(
        'closed',
      );
      ado.items.get(26)!.fields['Microsoft.VSTS.Common.ClosedDate'] =
        '2026-12-22T09:00:00Z';
      expect((await h()['bot:teamRun'](P, 26, null)).closed).toBe(true);
    });

    it('a failed run says what follows for its item', async () => {
      const next = async (id: string) => (await h()['bot:run'](P, id))?.next;
      await add('a', failed);
      // Not the item's fault: it was not counted.
      expect(await next('a')).toBeUndefined();
      await store.itemFailed(P, 23);
      expect(await next('a')).toBe('once-more');
      await store.itemFailed(P, 23);
      expect(await next('a')).toBe('left');
      await add('t', { ...failed, try: true });
      expect(await next('t')).toBeUndefined();
    });

    it('the questions that wait to be posted come from every run that is kept', async () => {
      const asks = async () => (await h()['bot:get'](P)).asks.map((r) => r.id);
      await add('q');
      for (let i = 0; i < 60; i += 1)
        await store.start(P, run({ id: `t${i}`, itemId: 100 + i }));
      expect(await asks()).toEqual(['q']);
      await add('other', { repo: 'web' });
      await add('off', { itemId: 30, feedback: { right: false, note: '' } });
      await add('clear', {
        itemId: 31,
        implement: { ...implement, result: 'clear' },
      });
      expect(await asks()).toEqual(['other', 'q']);
      // What a draft says is not the bot's, so it answers nothing.
      await add('draft', { shadow: undefined, try: true, draft: true });
      expect(await asks()).toEqual(['other', 'q']);
      await add('newer');
      expect(await asks()).toEqual(['newer', 'other']);
      await add('mine', { shadow: undefined, try: true });
      expect(await asks()).toEqual(['other']);
    });
  });

  it('Try again is still refused on an item Triage handled', async () => {
    ado.add(23);
    ado.retag(23, 'triaged; triage-failed');
    await store.start(P, run({ id: 'new', itemId: 23 }));
    await expect(h()['bot:retry'](P, 23)).rejects.toThrow(NEWER_DONE);
    expect(ado.tags(23)).toEqual(['triaged', 'triage-failed']);
    expect(scheduler.s.looked).toEqual([]);
  });

  it('Try again of another bot leaves the Implementer’s marks', async () => {
    ado.add(23);
    ado.retag(23, 'triage-failed; implementer-asked');
    await h()['bot:retry'](P, 23);
    expect(ado.tags(23)).toEqual(['implementer-asked']);
  });

  it('gives the Implementer an item, and only its name and job can be drafted', async () => {
    tested();
    await h()['bot:add'](P, 'implementer');
    await expect(
      h()['bot:draftEdit'](P, 'implementer', { name: 'X', job: 'y' }),
    ).rejects.toThrow(BOT_REFUSALS.fixed);
    await deps().drafts.update(P, 'implementer', () => ({
      text: {
        name: 'Builder',
        job: 'Else.',
        blocks: starterBlocks([]),
      },
      base: null,
      asks: [],
    }));
    expect(await h()['bot:try'](P, 'implementer', 23, true)).toEqual({
      queued: false,
    });
    expect(scheduler.s.tries).toEqual([
      { project: P, botId: 'implementer', itemId: 23 },
    ]);
    expect(scheduler.s.drafts).toEqual([{ name: 'Builder', job: 'Else.' }]);
  });

  it('shows what the Implementer’s check came to, and why it does not look', async () => {
    await h()['bot:add'](P, 'implementer');
    const said = {
      result: 'asked' as const,
      criteria: [],
      repositories: ['web'],
      approach: null,
      questions: [{ question: 'Which list?', why: 'w', otherwise: 'o' }],
      round: 1,
      asked: true,
    };
    ado.add(23, { 'System.Tags': 'triaged' });
    await store.start(
      P,
      run({
        id: 'im',
        botId: 'implementer',
        kind: 'implementer',
        itemId: 23,
        implement: { ...said, given: { comments: 'abc', assignedTo: 'bo' } },
      }),
    );
    Object.assign(scheduler.bots, {
      status: () => ({
        wait: 'nothing-new',
        broken: [],
        lookFailed: [{ id: 'implementer', reason: 'web is public.' }],
      }),
    });
    const v = await h()['bot:get'](P);
    expect(v.runs[0].implement).toEqual(said);
    expect(v.bots[0].lookFailed).toBe('web is public.');
    expect((await h()['bot:run'](P, 'im'))?.run.implement).toEqual(said);
    // Checked here is not triaged here.
    expect((await h()['bot:team'](P)).triaged[0].mine).toBeUndefined();
  });

  it('a run of the Implementer says when it asked about the item before', async () => {
    const checked = (id: string, at: string, over: Partial<BotRun> = {}) =>
      run({
        id,
        botId: 'implementer',
        kind: 'implementer',
        itemId: 23,
        startedAt: at,
        ...over,
      });
    const came = (result: 'asked' | 'person') => ({
      implement: {
        result,
        criteria: [],
        repositories: [],
        approach: null,
        questions: [],
        round: result === 'asked' ? 1 : 0,
        asked: result === 'asked',
      },
    });
    await store.start(
      P,
      checked('first', '2026-12-05T08:00:00.000Z', came('person')),
    );
    await store.start(
      P,
      checked('ask', '2026-12-05T09:00:00.000Z', came('asked')),
    );
    await store.start(
      P,
      checked('other', '2026-12-05T10:00:00.000Z', {
        ...came('person'),
        itemId: 24,
      }),
    );
    await store.start(
      P,
      checked('last', '2026-12-05T10:00:00.000Z', came('person')),
    );
    const before = async (id: string) =>
      (await h()['bot:run'](P, id))?.askedBefore;
    expect(await before('last')).toBe(true);
    expect(await before('first')).toBeUndefined();
    expect(await before('other')).toBeUndefined();
    expect(await before('ask')).toBeUndefined();
  });

  it('shows what waits, with the page’s title and whether it still fits', async () => {
    await note(proposal(), true);
    const v = await h()['bot:get'](P);
    expect(v.proposals).toMatchObject([
      {
        id: 'p1',
        pageTitle: 'Orders',
        fits: true,
        itemUrl: expect.stringContaining('/_workitems/edit/7'),
      },
    ]);
    expect(v.questions).toMatchObject([
      { id: 'q1', itemUrl: expect.stringContaining('/_workitems/edit/9') },
    ]);
    expect(v.keeperUnreadable).toBe(false);
    fs.writeFileSync(path.join(brain!, 'wiki', 'orders.md'), '# Orders\n');
    expect((await h()['bot:get'](P)).proposals[0].fits).toBe(false);
  });

  it('what a removed keeper left open stays, and the view still shows it', async () => {
    await h()['bot:add'](P, 'keeper');
    await note(proposal(), true);
    await h()['bot:remove'](P, 'keeper');
    const v = await h()['bot:get'](P);
    expect(v.bots).toEqual([]);
    expect(v.proposals.map((p) => p.id)).toEqual(['p1']);
    expect(v.questions.map((q) => q.id)).toEqual(['q1']);
    expect(await h()['bot:proposal'](P, 'p1', { accept: false })).toBe('ok');
  });
  it('a connection without a tracker gives no link, and the view still shows', async () => {
    await note(proposal(), true);
    for (const tracker of [
      () => null,
      () => {
        throw new Error('GitHub connections are not supported yet');
      },
    ]) {
      const v = await h({ tracker })['bot:get'](P);
      expect(v.proposals).toMatchObject([{ id: 'p1', itemUrl: null }]);
      expect(v.questions).toMatchObject([{ id: 'q1', itemUrl: null }]);
    }
  });

  it('accepting changes the page in the colleague’s name and sends the brain on', async () => {
    await note(proposal());
    expect(await h()['bot:proposal'](P, 'p1', { accept: true })).toBe('ok');
    expect(pageNow()).toContain('copies only orderable lines');
    expect(git(brain!, 'log', '-1', '--format=%an|%s').trim()).toBe(
      'Dries Hoebeke|Brain: bot keeper, wiki/orders.md from #7',
    );
    expect(sent).toEqual(['b1']);
    expect((await h()['bot:get'](P)).proposals).toEqual([]);
    expect(await h()['bot:proposal'](P, 'p1', { accept: false })).toBe(
      'answered',
    );
    expect(sent).toEqual(['b1']);
  });

  it('accepts as edited, declines with a reason, and counts the team’s answers', async () => {
    await note(proposal());
    await note(proposal({ id: 'p2', section: 'Other', itemId: 8, prs: [] }));
    await h()['bot:add'](P, 'keeper');
    expect(
      await h()['bot:proposal'](P, 'p1', {
        accept: true,
        after: 'copies what can still be ordered',
      }),
    ).toBe('ok');
    expect(pageNow()).toContain('Reordering copies what can still be ordered.');
    // The page moved on under the second one.
    expect(await h()['bot:proposal'](P, 'p2', { accept: true })).toBe('stale');
    expect(
      await h()['bot:proposal'](P, 'p2', {
        accept: false,
        reason: 'Out of date.',
      }),
    ).toBe('ok');
    const file = await readKeeper(brain!);
    expect(file.proposals.map((p) => [p.state, p.answered?.reason])).toEqual([
      ['accepted', undefined],
      ['declined', 'Out of date.'],
    ]);
    expect((await h()['bot:get'](P)).bots[0].keeper).toMatchObject({
      accepted: 1,
      declined: 1,
    });
  });

  it('a run says what became of its proposal: open, who answered, or gone from the brain', async () => {
    await h()['bot:add'](P, 'keeper');
    const kept = (id: string, ref: string, result: 'proposal' | 'question') =>
      store.start(P, run({ id, botId: 'keeper', keeper: { result, ref } }));
    await kept('k1', 'p1', 'proposal');
    await kept('k2', 'q1', 'question');
    await kept('k3', 'lost', 'proposal');
    await note(proposal(), true);
    const answers = async () =>
      Object.fromEntries(
        (await h()['bot:runs'](P, 'keeper', { skip: 0 })).rows.map((r) => [
          r.id,
          r.keeperAnswer,
        ]),
      );
    expect(await answers()).toEqual({
      k1: { id: 'p1', state: 'open' },
      k2: { id: 'q1', state: 'open' },
      k3: { id: 'lost', state: 'gone' },
    });
    await h()['bot:proposal'](P, 'p1', { accept: false, reason: 'No.' });
    const declined = {
      id: 'p1',
      state: 'declined',
      by: 'Dries Hoebeke',
      at: new Date(NOW).toISOString(),
      reason: 'No.',
    };
    expect((await answers()).k1).toEqual(declined);
    expect((await h()['bot:run'](P, 'k1'))?.run.keeperAnswer).toEqual(declined);
    expect(
      (await h()['bot:get'](P)).runs.find((r) => r.id === 'k1')?.keeperAnswer,
    ).toEqual(declined);
    // A file a newer Shellie wrote says nothing about it: no answer is made up.
    fs.writeFileSync(path.join(brain!, 'brain', 'keeper.json'), '{"format":2}');
    expect((await answers()).k1).toBeUndefined();
  });

  it('logs an accepted proposal as a keeper run that changed the brain, a declined one as nothing, once each', async () => {
    const recorded: RunInput[] = [];
    const runs = { record: (r: RunInput) => recorded.push(r) };
    await note(proposal());
    await note(proposal({ id: 'p2', section: 'Other', itemId: 8, prs: [] }));
    expect(await h({ runs })['bot:proposal'](P, 'p1', { accept: true })).toBe(
      'ok',
    );
    // Stale, then answered already: no run.
    expect(await h({ runs })['bot:proposal'](P, 'p2', { accept: true })).toBe(
      'stale',
    );
    expect(await h({ runs })['bot:proposal'](P, 'p1', { accept: false })).toBe(
      'answered',
    );
    expect(await h({ runs })['bot:proposal'](P, 'p2', { accept: false })).toBe(
      'ok',
    );
    expect(recorded).toEqual([
      {
        brainId: 'b1',
        channel: 'keeper',
        outcome: 'changed',
        startedAt: new Date(NOW).toISOString(),
        byHand: true,
        counts: { accepted: 1 },
      },
      expect.objectContaining({
        brainId: 'b1',
        channel: 'keeper',
        outcome: 'nothing',
        counts: { declined: 1 },
      }),
    ]);
  });

  it('a record that throws does not fail an answer to a proposal', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await note(proposal());
    const runs = {
      record: () => {
        throw new Error('disk full');
      },
    };
    expect(await h({ runs })['bot:proposal'](P, 'p1', { accept: true })).toBe(
      'ok',
    );
    expect(sent).toEqual(['b1']);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('a question is answered or set aside, once', async () => {
    await note(null, true);
    expect(
      await h()['bot:question'](P, 'q1', { answer: ' They do, for 30 days. ' }),
    ).toBe('ok');
    expect((await readKeeper(brain!)).questions[0]).toMatchObject({
      state: 'answered',
      answered: { by: 'Dries Hoebeke', answer: 'They do, for 30 days.' },
    });
    expect(await h()['bot:question'](P, 'q1', { dismiss: true })).toBe(
      'answered',
    );
    expect((await h()['bot:get'](P)).questions).toEqual([]);
  });

  it('a keeper file from a newer Shellie is shown as nothing, and said so', async () => {
    fs.writeFileSync(
      path.join(brain!, 'brain', 'keeper.json'),
      '{"format":2,"proposals":[{}]}',
    );
    const v = await h()['bot:get'](P);
    expect(v.keeperUnreadable).toBe(true);
    expect(v.proposals).toEqual([]);
    await expect(
      h()['bot:proposal'](P, 'p1', { accept: true }),
    ).rejects.toThrow('cannot be read');
  });

  it('a keeper’s run row says what it came to, and its week is counted', async () => {
    await h()['bot:add'](P, 'keeper');
    for (const [id, result] of [
      ['k1', 'proposal'],
      ['k2', 'nothing'],
      ['k3', 'skipped'],
      ['k4', 'question'],
    ] as const)
      await store.start(
        P,
        run({
          id,
          botId: 'keeper',
          kind: 'keeper',
          outcome: 'posted',
          report: null,
          keeper: { result, ref: null },
        }),
      );
    const v = await h()['bot:get'](P);
    expect(v.runs.map((r) => r.keeper).sort()).toEqual([
      'nothing',
      'proposal',
      'question',
      'skipped',
    ]);
    expect(v.bots[0].keeper).toMatchObject({
      checked: 4,
      proposed: 1,
      covered: 2,
      asked: 1,
    });
  });
});

describe('asking for a change to a bot', () => {
  const writes =
    (reply: unknown): AskCall =>
    async (o) => {
      fs.writeFileSync(path.join(o.out, 'report.json'), JSON.stringify(reply));
    };
  const settled = async (a: ReturnType<typeof api>) => {
    for (let i = 0; i < 200; i += 1) {
      if ((await a.handlers['bot:get'](P)).asking === null) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('The ask did not end');
  };
  /** A project with Triage and a tested model, and what one ask leaves. */
  const ready = async () => {
    tested();
    const a = api();
    await a.handlers['bot:add'](P);
    return a;
  };
  const ask = async (
    a: ReturnType<typeof api>,
    text: string,
    reply: unknown,
  ) => {
    scheduler.s.askCall = writes(reply);
    await a.handlers['bot:ask'](P, 'triage', text, null);
    await settled(a);
  };
  const draftOf = async (a: ReturnType<typeof api>) =>
    (await a.handlers['bot:get'](P)).bots[0].draft;
  const textOfPage = () => {
    const p = page('triage');
    if (!p.ok) throw new Error('No page');
    return { name: p.bot.name, job: p.bot.job };
  };

  it('refuses without a tested model, a bot, a text, or while another ask is going', async () => {
    await h()['bot:add'](P);
    await expect(h()['bot:ask'](P, 'triage', 'Shorter', null)).rejects.toThrow(
      BOT_REFUSALS.model,
    );
    tested();
    const a = api();
    await expect(a.handlers['bot:ask'](P, 'nope', 'x', null)).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
    await expect(
      a.handlers['bot:ask'](P, 'triage', '  ', null),
    ).rejects.toThrow('Type what should change first');
    await expect(
      a.handlers['bot:ask'](P, 'triage', 'x'.repeat(2001), null),
    ).rejects.toThrow('The ask is too long');
    let end!: () => void;
    scheduler.s.askCall = () => new Promise<void>((r) => (end = r));
    await a.handlers['bot:ask'](P, 'triage', 'Shorter', null);
    await expect(
      a.handlers['bot:ask'](P, 'triage', 'Again', null),
    ).rejects.toThrow(BOT_REFUSALS.asking);
    await expect(a.handlers['bot:askUndo'](P, 'triage')).rejects.toThrow(
      BOT_REFUSALS.asking,
    );
    await expect(a.handlers['bot:draftSave'](P, 'triage')).rejects.toThrow(
      BOT_REFUSALS.asking,
    );
    await vi.waitFor(() => expect(end).toBeDefined());
    end();
    await settled(a);
  });

  it('an ask runs with that bot’s model, also without a default', async () => {
    await h()['bot:add'](P);
    set({ agents: { triage: OTHER } });
    const a = api();
    await ask(a, 'Shorter', { answer: 'It is short.' });
    expect(scheduler.s.asked.at(-1)?.model).toBe(OTHER);
    await expect(
      a.handlers['bot:ask'](P, NEW_BOT, 'Find doubles', null),
    ).rejects.toThrow(BOT_REFUSALS.model);
  });

  it('an ask that waited for a run takes the model as it is then', async () => {
    const a = await ready();
    scheduler.s.busy = true;
    await a.handlers['bot:ask'](P, 'triage', 'Shorter', null);
    set({ agents: { triage: OTHER } });
    scheduler.s.turn!();
    await settled(a);
    expect(scheduler.s.asked.map((o) => o.model)).toEqual([OTHER]);
  });

  it.each([
    [
      'no model any more',
      () => set({ model: null, testedModel: null }),
      BOT_REFUSALS.model,
    ],
    [
      'a model without a price',
      () =>
        set({
          agents: { triage: UNPRICED },
          limit: { kind: 'eur', perDay: 5 },
        }),
      NO_PRICE,
    ],
    [
      'a model switched off by the run',
      () => {
        scheduler.s.held.triage = { hold: 'agent-off', reason: 'Signed out' };
      },
      'Signed out',
    ],
  ])(
    'an ask that waited and finds %s ends with why',
    async (_what, change, why) => {
      const a = await ready();
      scheduler.s.busy = true;
      await a.handlers['bot:ask'](P, 'triage', 'Shorter', null);
      change();
      scheduler.s.turn!();
      await settled(a);
      expect(scheduler.s.asked).toEqual([]);
      expect((await draftOf(a))?.asks.at(-1)).toMatchObject({
        outcome: 'failed',
        note: why,
      });
    },
  );

  it('an ask with a model without a price is refused under a limit in euros', async () => {
    await h()['bot:add'](P);
    set({
      agents: { triage: UNPRICED },
      limit: { kind: 'eur', perDay: 5 },
    });
    await expect(h()['bot:ask'](P, 'triage', 'Shorter', null)).rejects.toThrow(
      NO_PRICE,
    );
  });

  it('an ask may change what a bot made of blocks is made of; saved, every colleague ticks again', async () => {
    tested();
    const a = api();
    await a.handlers['bot:add'](P, 'scope-guard');
    await a.handlers['bot:accept'](P, 'scope-guard', seen('scope-guard'));
    const guard = async () =>
      (await a.handlers['bot:get'](P)).bots.find(
        (b) => b.bot.id === 'scope-guard',
      )!;
    expect((await guard()).state).not.toBe('needs-tick');
    let prompt = '';
    scheduler.s.askCall = async (o) => {
      prompt = o.prompt;
      await writes({
        name: 'Scope guard',
        job: 'Guard the scope. Read the code too.',
        reads: ['brain', 'work-items', 'repos'],
        tags: ['scope-in', 'scope-out', 'scope-unclear', 'scope-later'],
        note: 'It reads the code and can tag for later.',
      })(o);
    };
    await a.handlers['bot:ask'](P, 'scope-guard', 'Read the code too', null);
    await settled(a);
    expect(prompt).toContain('## What it is made of');
    expect(prompt).toContain('"starts": "new-work-item"');
    const card = await guard();
    expect(card.draft?.text?.blocks).toMatchObject({
      reads: ['brain', 'work-items', 'repos'],
      tags: ['scope-in', 'scope-out', 'scope-unclear', 'scope-later'],
    });
    // Nothing of it is the team's yet.
    expect(card.bot.blocks?.reads).toEqual(['brain', 'work-items']);
    expect(card.state).not.toBe('needs-tick');

    await a.handlers['bot:draftSave'](P, 'scope-guard');
    const saved = page('scope-guard');
    expect(saved).toMatchObject({
      ok: true,
      bot: {
        job: 'Guard the scope. Read the code too.',
        blocks: {
          reads: ['brain', 'work-items', 'repos'],
          tags: ['scope-in', 'scope-out', 'scope-unclear', 'scope-later'],
          creature: 'puffer',
        },
      },
    });
    // What was ticked is no longer what the bot may do.
    const ticked = (await a.handlers['bot:get'](P)).settings.accepted[
      'scope-guard'
    ];
    expect(saved.ok && ticked !== botGrant(saved.bot)).toBe(true);
    expect(saved.ok && ticked === botGrant(card.bot)).toBe(true);
  });

  it('a draft from before drafts had blocks is the page’s bot, and a wording draft keeps what a colleague made of the blocks', async () => {
    tested();
    await h()['bot:add'](P, 'scope-guard');
    const was = page('scope-guard');
    if (!was.ok) throw new Error('No page');
    const old = { name: was.bot.name, job: was.bot.job };
    await createDraftStore(path.join(data, 'bots')).update(
      P,
      'scope-guard',
      () => ({
        text: { ...old, job: 'Guard the scope well.' },
        base: old,
        asks: [],
      }),
    );
    const a = api();
    const card = (await a.handlers['bot:get'](P)).bots[0];
    expect(card.draft?.text?.blocks).toEqual(was.bot.blocks);
    expect(card.draft?.base?.blocks).toEqual(was.bot.blocks);
    // A colleague takes a tag away meanwhile.
    await saveBot(
      {
        git: new GitClient(),
        person: { installId: 'other', name: 'Anna Peeters' },
      },
      brain!,
      {
        ...was.bot,
        blocks: { ...was.bot.blocks!, tags: ['scope-in', 'scope-out'] },
      },
    );
    await a.handlers['bot:draftSave'](P, 'scope-guard');
    expect(page('scope-guard')).toMatchObject({
      ok: true,
      bot: {
        job: 'Guard the scope well.',
        blocks: { tags: ['scope-in', 'scope-out'] },
      },
    });
  });

  it('an ask that would make a bot Shellie cannot run fails, and leaves no draft', async () => {
    tested();
    const a = api();
    await a.handlers['bot:add'](P, 'scope-guard');
    scheduler.s.askCall = writes({
      job: 'Close what is out of scope.',
      writes: ['comment', 'tags', 'state'],
      tags: ['triaged'],
    });
    await a.handlers['bot:ask'](P, 'scope-guard', 'Close them', null);
    await settled(a);
    const card = (await a.handlers['bot:get'](P)).bots[0];
    expect(card.draft?.text).toBeNull();
    expect(card.draft?.asks.at(-1)).toMatchObject({
      outcome: 'failed',
      note: expect.stringContaining('The agent made a bot Shellie cannot run'),
    });
  });

  it('a change becomes a draft on this computer, and the brain keeps its page', async () => {
    const a = await ready();
    const was = page('triage');
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    scheduler.s.askCall = async (o) => {
      await held;
      await writes({
        job: 'Rate it. Name the customer.',
        note: 'Added the customer.',
      })(o);
    };
    await a.handlers['bot:ask'](
      P,
      'triage',
      ' Name the customer ',
      ' Say how big ',
    );
    expect((await a.handlers['bot:get'](P)).asking).toMatchObject({
      botId: 'triage',
      ask: 'Name the customer',
      quote: 'Say how big',
      waits: false,
    });
    go();
    await settled(a);
    const d = await draftOf(a);
    expect(d?.text).toEqual({
      name: 'Triage',
      job: 'Rate it. Name the customer.',
    });
    expect(d?.asks).toMatchObject([
      {
        ask: 'Name the customer',
        quote: 'Say how big',
        outcome: 'changed',
        note: 'Added the customer.',
        after: { job: 'Rate it. Name the customer.' },
      },
    ]);
    expect(page('triage')).toEqual(was);
    expect(sent).toEqual(['b1']);
    // The agent ran in the asks' own folder with the bot, the ask and what it is about.
    const o = scheduler.s.asked[0];
    expect(o.work).toBe(path.join(data, 'bots', P, 'ask', 'work'));
    expect(o.model).toBe(MODEL);
    expect(o.prompt).toMatch(/<ask-\w+>\nName the customer\n<\/ask-\w+>/);
    expect(o.prompt).toContain('"Say how big"');
  });

  it('the next ask is about the draft and is told what was asked before and what the bot did', async () => {
    const a = await ready();
    await store.start(P, run({ comment: 'Size M, risk high.' }));
    await ask(a, 'Name the customer', { job: 'Draft one.', note: 'Did it.' });
    await ask(a, 'Shorter', { job: 'Draft two.', note: 'Cut.' });
    const prompt = scheduler.s.asked[1].prompt;
    expect(prompt).toMatch(/<job-\w+>\nDraft one\.\n<\/job-\w+>/);
    expect(prompt).toContain(
      '- Asked: "Name the customer". It changed the bot: Did it.',
    );
    expect(prompt).toContain(
      '- "Export fails": posted a comment. It said: Size M, risk high.',
    );
    const d = await draftOf(a);
    expect(d?.asks[1].before).toEqual({ name: 'Triage', job: 'Draft one.' });
    expect(d?.text?.job).toBe('Draft two.');
  });

  it('an answer and a failure change nothing and stay listed', async () => {
    const a = await ready();
    await ask(a, 'What does it do?', { answer: 'It rates items.' });
    await ask(a, 'Break', { job: '' });
    scheduler.s.askCall = async () => undefined;
    await a.handlers['bot:ask'](P, 'triage', 'Nothing', null);
    await settled(a);
    const d = await draftOf(a);
    expect(d?.text).toBeNull();
    expect(d?.asks.map((r) => [r.outcome, r.note])).toEqual([
      ['answer', 'It rates items.'],
      ['failed', 'The agent handed back an empty job'],
      ['failed', 'The agent handed back nothing readable'],
    ]);
  });

  it('an ask waits for the run that is going, and can be stopped while it waits', async () => {
    const a = await ready();
    scheduler.s.busy = true;
    scheduler.s.askCall = writes({ job: 'Never.' });
    await a.handlers['bot:ask'](P, 'triage', 'Shorter', null);
    expect((await a.handlers['bot:get'](P)).asking?.waits).toBe(true);
    await a.handlers['bot:askStop'](P);
    const v = await a.handlers['bot:get'](P);
    expect(v.asking).toBeNull();
    expect(v.bots[0].draft?.asks).toMatchObject([
      { outcome: 'stopped', tookMs: null },
    ]);
    // Its turn comes later: nothing runs and nothing more is written.
    scheduler.s.turn?.();
    await new Promise((r) => setTimeout(r, 20));
    expect(scheduler.s.asked).toEqual([]);
    expect((await draftOf(a))?.asks).toHaveLength(1);
  });

  it('stop ends the ask that is being worked on', async () => {
    const a = await ready();
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    scheduler.s.askCall = (o) =>
      new Promise((_, reject) => {
        started();
        o.signal.addEventListener('abort', () =>
          reject(new BotCallFailed('stopped')),
        );
      });
    await a.handlers['bot:ask'](P, 'triage', 'Shorter', null);
    await running;
    await a.handlers['bot:askStop'](P);
    await settled(a);
    expect((await draftOf(a))?.asks).toMatchObject([{ outcome: 'stopped' }]);
  });

  it('undo takes changes back one by one and redo puts them back', async () => {
    const a = await ready();
    await ask(a, 'One', { job: 'Draft one.' });
    await ask(a, 'Two', { job: 'Draft two.' });
    await a.handlers['bot:askUndo'](P, 'triage');
    expect((await draftOf(a))?.text?.job).toBe('Draft one.');
    await a.handlers['bot:askUndo'](P, 'triage');
    let d = await draftOf(a);
    expect(d?.text).toBeNull();
    expect(d?.asks.map((r) => r.undone)).toEqual([true, true]);
    await a.handlers['bot:askRedo'](P, 'triage');
    expect((await draftOf(a))?.text?.job).toBe('Draft one.');
    await a.handlers['bot:askRedo'](P, 'triage');
    d = await draftOf(a);
    expect(d?.text?.job).toBe('Draft two.');
    expect(d?.asks.map((r) => r.undone)).toEqual([undefined, undefined]);
    // Nothing more to put back: it stays as it is.
    await a.handlers['bot:askRedo'](P, 'triage');
    expect((await draftOf(a))?.text?.job).toBe('Draft two.');
  });

  it('a change made after an undo ends what was taken back, for good', async () => {
    const a = await ready();
    await ask(a, 'One', { job: 'Draft one.' });
    await ask(a, 'Two', { job: 'Draft two.' });
    await a.handlers['bot:askUndo'](P, 'triage');
    // Made from "Draft one.": "Two" stood on it too, and can never come back over this.
    await ask(a, 'Three', { job: 'Draft three.' });
    await a.handlers['bot:askUndo'](P, 'triage');
    expect((await draftOf(a))?.text?.job).toBe('Draft one.');
    await a.handlers['bot:askRedo'](P, 'triage');
    const d = await draftOf(a);
    expect(d?.text?.job).toBe('Draft three.');
    expect(d?.asks.map((r) => [r.ask, r.undone, r.spent])).toEqual([
      ['One', undefined, undefined],
      ['Two', true, true],
      ['Three', undefined, undefined],
    ]);
  });

  it('undo keeps the draft when the asks it began with are no longer kept', async () => {
    const a = await ready();
    const first = { name: 'Triage', job: 'Draft 0.' };
    await ask(a, 'Ask 0', { job: first.job });
    // Twenty more asks: the first change is no longer among the rows.
    for (let i = 1; i <= 20; i += 1)
      await ask(a, `Ask ${i}`, { answer: `Answer ${i}` });
    await ask(a, 'Last', { job: 'Draft last.' });
    let d = await draftOf(a);
    expect(d?.asks).toHaveLength(20);
    expect(d?.asks.some((r) => r.ask === 'Ask 0')).toBe(false);
    expect(d?.base).toEqual(textOfPage());
    await a.handlers['bot:askUndo'](P, 'triage');
    d = await draftOf(a);
    // The first change still stands: the draft is not dropped with the newest.
    expect(d?.text).toEqual(first);
    expect(d?.base).toEqual(textOfPage());
  }, 30_000);

  it('an ask is over only once its draft is kept, so no view says so and shows the one from before', async () => {
    tested();
    const kept = createDraftStore(path.join(data, 'bots'));
    let write!: () => void;
    const held = new Promise<void>((r) => (write = r));
    let writing = false;
    const a = api({
      drafts: {
        ...kept,
        update: async (...args) => {
          writing = true;
          await held;
          return kept.update(...args);
        },
      },
    });
    await a.handlers['bot:add'](P);
    scheduler.s.askCall = writes({ job: 'Draft one.' });
    await a.handlers['bot:ask'](P, 'triage', 'One', null);
    await expect.poll(() => writing).toBe(true);
    expect((await a.handlers['bot:get'](P)).asking?.ask).toBe('One');
    write();
    await settled(a);
    expect((await draftOf(a))?.text?.job).toBe('Draft one.');
  });

  it('an ask back to what the page says ends the draft, and a job saved by hand stays', async () => {
    const a = await ready();
    const was = textOfPage();
    await ask(a, 'One', { job: 'Draft one.' });
    await ask(a, 'Back', { job: was.job });
    expect(await draftOf(a)).toMatchObject({ text: null, base: null });
    await a.handlers['bot:saveJob'](
      P,
      'triage',
      'Written by hand.',
      jobOf('triage'),
    );
    expect((await draftOf(a))?.text).toBeNull();
    // A draft left hidden (it said what the page said) does not come back over what was written by hand.
    await ask(a, 'Two', { job: 'Draft two.' });
    await a.handlers['bot:saveJob'](P, 'triage', 'Draft two.', jobOf('triage'));
    await a.handlers['bot:saveJob'](
      P,
      'triage',
      'By hand again.',
      jobOf('triage'),
    );
    expect((await draftOf(a))?.text).toBeNull();
  });

  it('two asks at once: one is taken, the other refused', async () => {
    const a = await ready();
    let end!: () => void;
    scheduler.s.askCall = () => new Promise<void>((r) => (end = r));
    const both = await Promise.allSettled([
      a.handlers['bot:ask'](P, 'triage', 'One', null),
      a.handlers['bot:ask'](P, 'triage', 'Two', null),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await a.handlers['bot:get'](P)).asking?.ask).toBe('One');
    await vi.waitFor(() => expect(end).toBeDefined());
    end();
    await settled(a);
    expect(scheduler.s.asked).toHaveLength(1);
  });

  it('nothing changes a draft while it is being saved for the team', async () => {
    const a = await ready();
    await ask(a, 'One', { job: 'Draft one.' });
    const saving = a.handlers['bot:draftSave'](P, 'triage');
    await expect(a.handlers['bot:askUndo'](P, 'triage')).rejects.toThrow(
      BOT_REFUSALS.asking,
    );
    await saving;
    expect(page('triage')).toMatchObject({ bot: { job: 'Draft one.' } });
    const rows = (await draftOf(a))?.asks ?? [];
    expect(rows.map((r) => [r.saved, r.undone])).toEqual([[true, undefined]]);
  });

  it('save for the team writes the page and ends the draft; its asks stay as history', async () => {
    const a = await ready();
    await ask(a, 'Rename', { name: 'Intake', job: 'Draft one.' });
    sent = [];
    await a.handlers['bot:draftSave'](P, 'triage');
    expect(page('triage')).toMatchObject({
      ok: true,
      bot: { name: 'Intake', job: 'Draft one.', kind: 'triage' },
    });
    expect(sent).toEqual(['b1']);
    const d = await draftOf(a);
    expect(d?.text).toBeNull();
    expect(d?.asks).toMatchObject([{ saved: true }]);
    await a.handlers['bot:askUndo'](P, 'triage');
    expect((await draftOf(a))?.text).toBeNull();
    await expect(a.handlers['bot:draftSave'](P, 'triage')).rejects.toThrow(
      BOT_REFUSALS.noDraft,
    );
  });

  it('discard drops the draft and its asks, and keeps what was saved before', async () => {
    const a = await ready();
    await ask(a, 'One', { job: 'Draft one.' });
    await a.handlers['bot:draftSave'](P, 'triage');
    await ask(a, 'Two', { job: 'Draft two.' });
    await a.handlers['bot:draftDrop'](P, 'triage');
    const d = await draftOf(a);
    expect(d?.text).toBeNull();
    expect(d?.asks.map((r) => r.ask)).toEqual(['One']);
    expect(page('triage')).toMatchObject({ bot: { job: 'Draft one.' } });
  });

  it('a page the team changed under a draft leaves the draft, and the view gives both', async () => {
    const a = await ready();
    const was = textOfPage();
    await ask(a, 'One', { job: 'Draft one.' });
    // A colleague's change arrives with the brain.
    const team = (job: string) => {
      const p = page('triage');
      if (!p.ok) throw new Error('No page');
      fs.writeFileSync(
        path.join(brain!, 'bots', 'triage.md'),
        renderBotPage({ ...p.bot, job }),
      );
      git(brain!, 'commit', '-qam', 'A colleague changed the bot');
    };
    team('The team wrote this.');
    const card = (await a.handlers['bot:get'](P)).bots[0];
    expect(card.bot.job).toBe('The team wrote this.');
    expect(card.draft?.text?.job).toBe('Draft one.');
    // What the draft began on is kept, so the page can say the team changed the bot since.
    expect(card.draft?.base).toEqual(was);
    // A draft that says what the page now says is no draft.
    team('Draft one.');
    expect((await draftOf(a))?.text).toBeNull();
  });

  it('a try can run the draft, and needs one to do so', async () => {
    const a = await ready();
    await expect(a.handlers['bot:try'](P, 'triage', 7, true)).rejects.toThrow(
      BOT_REFUSALS.noDraft,
    );
    await ask(a, 'One', { job: 'Draft one.' });
    await a.handlers['bot:try'](P, 'triage', 7, true);
    expect(scheduler.s.drafts).toEqual([{ name: 'Triage', job: 'Draft one.' }]);
    scheduler.s.endTry?.({ outcome: 'tried', runId: null });
    await new Promise((r) => setTimeout(r, 0));
    await a.handlers['bot:try'](P, 'triage', 7);
    expect(scheduler.s.drafts[1]).toBeUndefined();
  });

  it('a run with a draft says so in its row', async () => {
    await store.start(P, run({ id: 'd1', outcome: 'tried', draft: true }));
    await store.start(P, run({ id: 'd2' }));
    const rows = (await (await ready()).handlers['bot:get'](P)).runs;
    expect(rows.map((r) => [r.id, r.draft])).toEqual([
      ['d2', false],
      ['d1', true],
    ]);
  });
});

describe('making a bot by hand', () => {
  const BLOCKS = {
    starts: 'closed-work-item' as const,
    reads: ['work-items' as const, 'brain' as const],
    writes: ['comment' as const],
    tags: [],
    creature: 'crab' as const,
  };
  const start = async () => {
    const a = api();
    await a.handlers['bot:add'](P);
    return a;
  };
  const making = async (a: ReturnType<typeof api>) =>
    (await a.handlers['bot:get'](P)).making!;

  it('keeps what the form holds as the draft, with no model and no agent', async () => {
    const a = await start();
    await a.handlers['bot:draftEdit'](P, NEW_BOT, {
      name: 'Closer',
      job: '',
      blocks: BLOCKS,
    });
    expect(await making(a)).toMatchObject({
      asId: 'closer',
      bot: { name: 'Closer', job: '', blocks: BLOCKS },
      draft: { text: { name: 'Closer' } },
    });
    // Unfinished: it is kept, and it cannot join the crew yet.
    await expect(a.handlers['bot:addMade'](P)).rejects.toThrow(
      'The job cannot be empty',
    );
    await a.handlers['bot:draftEdit'](P, NEW_BOT, {
      name: 'Closer',
      job: 'Say what was learned.',
      blocks: BLOCKS,
    });
    await expect(a.handlers['bot:addMade'](P)).resolves.toBe('closer');
    expect(page('closer')).toMatchObject({
      ok: true,
      bot: {
        id: 'closer',
        kind: 'custom',
        job: 'Say what was learned.',
        shadow: true,
        blocks: { ...BLOCKS, reads: expect.arrayContaining(BLOCKS.reads) },
      },
    });
  });

  it('typing is one change among the asks: Undo takes all of it back', async () => {
    const a = await start();
    for (const name of ['C', 'Cl', 'Closer'])
      await a.handlers['bot:draftEdit'](P, NEW_BOT, {
        name,
        job: '',
        blocks: BLOCKS,
      });
    const draft = (await making(a)).draft!;
    expect(draft.asks).toHaveLength(1);
    expect(draft.asks[0]).toMatchObject({
      ask: 'Edited by hand',
      hand: true,
      outcome: 'changed',
      before: { name: '' },
      after: { name: 'Closer' },
    });
    await a.handlers['bot:askUndo'](P, NEW_BOT);
    expect(await making(a)).toMatchObject({
      bot: { name: '' },
      draft: { text: null },
    });
    await a.handlers['bot:askRedo'](P, NEW_BOT);
    expect((await making(a)).bot.name).toBe('Closer');
  });

  it('an edit back to the blank bot leaves no draft, and the same text twice changes nothing', async () => {
    const a = await start();
    const blank = (await making(a)).bot;
    await a.handlers['bot:draftEdit'](P, NEW_BOT, {
      name: 'X',
      job: '',
      blocks: blank.blocks,
    });
    await a.handlers['bot:draftEdit'](P, NEW_BOT, {
      name: 'X',
      job: '',
      blocks: blank.blocks,
    });
    expect((await making(a)).draft!.asks).toHaveLength(1);
    await a.handlers['bot:draftEdit'](P, NEW_BOT, {
      name: '',
      job: '',
      blocks: blank.blocks,
    });
    expect((await making(a)).draft).toMatchObject({ text: null });
  });

  it('keeps blocks that cannot run yet, and refuses them at the crew’s door', async () => {
    const a = await start();
    await a.handlers['bot:draftEdit'](P, NEW_BOT, {
      name: 'Tagger',
      job: 'Tag it.',
      blocks: { ...BLOCKS, writes: ['tags'], tags: [] },
    });
    expect((await making(a)).bot.blocks?.writes).toEqual(['tags']);
    await expect(a.handlers['bot:addMade'](P)).rejects.toThrow(
      'It writes tags and names none',
    );
  });

  it('takes the menu’s values only, and no form for Triage', async () => {
    const a = await start();
    await expect(
      a.handlers['bot:draftEdit'](P, NEW_BOT, {
        name: 'X',
        job: '',
        blocks: { ...BLOCKS, writes: ['merge'] },
      } as never),
    ).rejects.toThrow('This cannot be kept as a bot');
    await expect(
      a.handlers['bot:draftEdit'](P, NEW_BOT, {
        name: 'X',
        job: '',
        blocks: { ...BLOCKS, writes: ['proposal'] },
      } as never),
    ).rejects.toThrow('This cannot be kept as a bot');
    await expect(
      a.handlers['bot:draftEdit'](P, 'triage', {
        name: 'X',
        job: 'y',
        blocks: BLOCKS,
      }),
    ).rejects.toThrow('What this bot is made of is fixed');
  });

  it('a custom bot’s face is part of its draft, and saving writes it, but only when the draft changed it', async () => {
    const a = await start();
    await a.handlers['bot:draftEdit'](P, NEW_BOT, {
      name: 'Closer',
      job: 'Say what was learned.',
      blocks: BLOCKS,
    });
    await a.handlers['bot:addMade'](P);
    await a.handlers['bot:draftEdit'](P, 'closer', {
      name: 'Closer',
      job: 'Say it briefly.',
      blocks: { ...BLOCKS, creature: 'jelly' },
    });
    const card = (await a.handlers['bot:get'](P)).bots.find(
      (c) => c.bot.id === 'closer',
    )!;
    expect(card.draft?.text).toMatchObject({
      job: 'Say it briefly.',
      blocks: { creature: 'jelly' },
    });
    // Nothing of it is the team's before it is saved.
    expect(page('closer')).toMatchObject({
      ok: true,
      bot: { blocks: { creature: 'crab' } },
    });
    await a.handlers['bot:draftSave'](P, 'closer');
    expect(page('closer')).toMatchObject({
      ok: true,
      bot: { job: 'Say it briefly.', blocks: { creature: 'jelly' } },
    });
    // A face only, and the blocks as they were: the OK of a colleague still stands.
    const saved = page('closer');
    if (!saved.ok) throw new Error('No page');
    expect(botGrant(saved.bot)).toBe(
      botGrant({ kind: 'custom', blocks: BLOCKS }),
    );

    // A draft that leaves the face alone keeps the face a colleague gave it meanwhile.
    await a.handlers['bot:draftEdit'](P, 'closer', {
      name: 'Closer',
      job: 'Say it in a line.',
      blocks: { ...BLOCKS, creature: 'jelly' },
    });
    await saveBot(
      {
        git: new GitClient(),
        person: { installId: 'other', name: 'Anna Peeters' },
      },
      brain!,
      { ...saved.bot, blocks: { ...saved.bot.blocks!, creature: 'snail' } },
    );
    await a.handlers['bot:draftSave'](P, 'closer');
    expect(page('closer')).toMatchObject({
      ok: true,
      bot: { job: 'Say it in a line.', blocks: { creature: 'snail' } },
    });
  });

  it('saving a draft takes of it only what it changed: a colleague’s newer job, name and blocks stay', async () => {
    const a = await start();
    await a.handlers['bot:draftEdit'](P, NEW_BOT, {
      name: 'Closer',
      job: 'J0',
      blocks: BLOCKS,
    });
    await a.handlers['bot:addMade'](P);
    const colleague = async (
      over: (
        bot: Extract<ReturnType<typeof page>, { ok: true }>['bot'],
      ) => object,
    ) => {
      const now = page('closer');
      if (!now.ok) throw new Error('No page');
      await saveBot(
        {
          git: new GitClient(),
          person: { installId: 'other', name: 'Anna Peeters' },
        },
        brain!,
        { ...now.bot, ...over(now.bot) },
      );
    };
    // A unticks a read (the job stays J0), B saves a new job and name, A saves.
    await a.handlers['bot:draftEdit'](P, 'closer', {
      name: 'Closer',
      job: 'J0',
      blocks: { ...BLOCKS, reads: ['work-items'] },
    });
    await colleague(() => ({ name: 'Closer two', job: 'J1' }));
    await a.handlers['bot:draftSave'](P, 'closer');
    expect(page('closer')).toMatchObject({
      ok: true,
      bot: { name: 'Closer two', job: 'J1', blocks: { reads: ['work-items'] } },
    });

    // A changes the job only, B lets it read the code: both are kept.
    await a.handlers['bot:draftEdit'](P, 'closer', {
      name: 'Closer two',
      job: 'J2',
      blocks: { ...BLOCKS, reads: ['work-items'] },
    });
    await colleague((b) => ({
      blocks: { ...b.blocks!, reads: ['work-items', 'repos'] },
    }));
    await a.handlers['bot:draftSave'](P, 'closer');
    expect(page('closer')).toMatchObject({
      ok: true,
      bot: { job: 'J2', blocks: { reads: ['work-items', 'repos'] } },
    });

    // Both change the job: the draft's is written.
    await a.handlers['bot:draftEdit'](P, 'closer', {
      name: 'Closer two',
      job: 'Mine',
      blocks: { ...BLOCKS, reads: ['work-items', 'repos'] },
    });
    await colleague(() => ({ job: 'Theirs' }));
    await a.handlers['bot:draftSave'](P, 'closer');
    expect(page('closer')).toMatchObject({ ok: true, bot: { job: 'Mine' } });
  });
});

describe('making a bot by asking', () => {
  const REPLY = {
    name: 'Duplicate finder',
    job: 'Look for an item that asks the same. Say which, or say nothing.',
    reads: ['work-items'],
    writes: ['comment', 'tags'],
    tags: ['duplicate'],
    note: 'It looks for doubles among the work items.',
  };
  const settled = async (a: ReturnType<typeof api>) => {
    for (let i = 0; i < 200; i += 1) {
      if ((await a.handlers['bot:get'](P)).asking === null) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('The ask did not end');
  };
  const made = async (
    reply: unknown = REPLY,
    again?: ReturnType<typeof api>,
  ) => {
    if (!again) tested();
    const a = again ?? api();
    if (!again) await a.handlers['bot:add'](P);
    scheduler.s.askCall = async (o) => {
      fs.writeFileSync(path.join(o.out, 'report.json'), JSON.stringify(reply));
    };
    await a.handlers['bot:ask'](P, NEW_BOT, 'Find duplicates', null);
    await settled(a);
    return a;
  };

  it('offers a blank bot with a face nobody has, and drafts the whole bot from one ask', async () => {
    tested();
    const a = api();
    await a.handlers['bot:add'](P);
    const blank = (await a.handlers['bot:get'](P)).making;
    expect(blank).toMatchObject({
      bot: { id: NEW_BOT, kind: 'custom', name: '', job: '' },
      creature: 'markup',
      draft: null,
    });
    const b = await made(REPLY, a);
    expect(scheduler.s.asked.at(-1)?.prompt).toContain(
      'You help a team make a new bot.',
    );
    expect(scheduler.s.asked.at(-1)?.prompt).toContain('bots called "Triage"');
    const v = await b.handlers['bot:get'](P);
    expect(v.making).toMatchObject({
      asId: 'duplicate-finder',
      state: 'not-on',
      bot: {
        id: NEW_BOT,
        name: 'Duplicate finder',
        blocks: {
          starts: 'new-work-item',
          reads: ['work-items'],
          writes: ['comment', 'tags'],
          tags: ['duplicate'],
          creature: 'markup',
        },
      },
      draft: { text: { name: 'Duplicate finder' } },
    });
    // Nothing of it is in the brain, and the crew is as it was.
    expect(v.bots.map((c) => c.bot.id)).toEqual(['triage']);
    expect(() => page('duplicate-finder')).toThrow();
  });

  it('a second ask refines the draft, and Undo of the first ask leaves no bot', async () => {
    const a = await made();
    scheduler.s.askCall = async (o) => {
      fs.writeFileSync(
        path.join(o.out, 'report.json'),
        JSON.stringify({ ...REPLY, name: 'Double finder', note: 'Renamed.' }),
      );
    };
    await a.handlers['bot:ask'](P, NEW_BOT, 'Call it Double finder', null);
    await settled(a);
    const prompt = scheduler.s.asked.at(-1)?.prompt ?? '';
    expect(prompt).toContain('You help a team change one of their bots.');
    expect(prompt).toContain('Name: Duplicate finder');
    expect((await a.handlers['bot:get'](P)).making).toMatchObject({
      asId: 'double-finder',
      bot: { name: 'Double finder' },
    });
    await a.handlers['bot:askUndo'](P, NEW_BOT);
    await a.handlers['bot:askUndo'](P, NEW_BOT);
    expect((await a.handlers['bot:get'](P)).making).toMatchObject({
      bot: { name: '' },
      draft: { text: null },
    });
  });

  describe('from a brief', () => {
    const CHOSEN = {
      starts: 'closed-work-item' as const,
      reads: ['work-items' as const, 'brain' as const],
      writes: ['comment' as const],
      tags: [],
      creature: 'crab' as const,
    };
    const BRIEF = 'Find duplicates of new items and say which.';
    const typed = async (name: string) => {
      tested();
      const a = api();
      await a.handlers['bot:add'](P);
      await a.handlers['bot:draftEdit'](P, NEW_BOT, {
        name,
        job: BRIEF,
        blocks: CHOSEN,
      });
      scheduler.s.askCall = async (o) => {
        fs.writeFileSync(
          path.join(o.out, 'report.json'),
          JSON.stringify({ ...REPLY, starts: 'new-work-item' }),
        );
      };
      return a;
    };

    it('the agent drafts the whole bot though the job holds the brief, and its job replaces the brief', async () => {
      const a = await typed('');
      await a.handlers['bot:ask'](P, NEW_BOT, BRIEF, null, true);
      await settled(a);
      const prompt = scheduler.s.asked.at(-1)?.prompt ?? '';
      expect(prompt).toContain('You help a team make a new bot.');
      expect(prompt).toContain(BRIEF);
      expect((await a.handlers['bot:get'](P)).making).toMatchObject({
        bot: {
          name: 'Duplicate finder',
          job: REPLY.job,
          blocks: {
            starts: 'new-work-item',
            reads: ['work-items'],
            writes: ['comment', 'tags'],
            tags: ['duplicate'],
            creature: 'crab',
          },
        },
      });
    });

    it('keeps a name typed before, starts from the parts chosen by hand, and Undo brings back all that was typed', async () => {
      const a = await typed('Closer');
      await a.handlers['bot:ask'](P, NEW_BOT, BRIEF, null, true);
      await settled(a);
      const prompt = scheduler.s.asked.at(-1)?.prompt ?? '';
      expect(prompt).toContain('"Closer"');
      expect(prompt).toContain('when a work item is closed');
      const v = (await a.handlers['bot:get'](P)).making!;
      expect(v.bot).toMatchObject({ name: 'Closer', job: REPLY.job });
      expect(v.draft!.asks.at(-1)).toMatchObject({
        ask: BRIEF,
        outcome: 'changed',
        before: { name: 'Closer', job: BRIEF, blocks: CHOSEN },
        after: { name: 'Closer', job: REPLY.job },
      });
      await a.handlers['bot:askUndo'](P, NEW_BOT);
      expect((await a.handlers['bot:get'](P)).making!.bot).toMatchObject({
        name: 'Closer',
        job: BRIEF,
        blocks: CHOSEN,
      });
    });

    it('refuses an empty or too long brief, and a brief for a bot that is not being made', async () => {
      const a = await typed('');
      await expect(
        a.handlers['bot:ask'](P, NEW_BOT, '  ', null, true),
      ).rejects.toThrow('Type what the bot should do first');
      await expect(
        a.handlers['bot:ask'](P, NEW_BOT, 'x'.repeat(2001), null, true),
      ).rejects.toThrow('The brief is too long');
      await expect(
        a.handlers['bot:ask'](P, 'triage', BRIEF, null, true),
      ).rejects.toThrow('Only a new bot is filled in from a brief');
      expect(scheduler.s.asked).toHaveLength(0);
    });

    it('refuses a typed name another bot has, or one that is too long, before any agent runs', async () => {
      const a = await typed(' triage ');
      await expect(
        a.handlers['bot:ask'](P, NEW_BOT, BRIEF, null, true),
      ).rejects.toThrow(
        'The project already has a bot called triage. Choose another name first.',
      );
      // The form cuts a typed name to fit; a draft kept by an older Shellie may not be.
      await deps().drafts.update(P, NEW_BOT, (cur) => ({
        ...cur,
        text: {
          name: 'x'.repeat(BOT_NAME_MAX + 1),
          job: BRIEF,
          blocks: CHOSEN,
        },
      }));
      await expect(
        a.handlers['bot:ask'](P, NEW_BOT, BRIEF, null, true),
      ).rejects.toThrow('The name is too long. Make it shorter first.');
      expect(scheduler.s.asked).toHaveLength(0);
      expect((await a.handlers['bot:get'](P)).asking).toBeNull();
    });

    it('without a brief, an ask about a new bot with a job changes that job', async () => {
      // A plain ask keeps no typed name: the agent may rename the bot, as it may any bot it is asked about.
      const a = await typed('Closer');
      await a.handlers['bot:ask'](P, NEW_BOT, 'Shorter', null);
      await settled(a);
      const prompt = scheduler.s.asked.at(-1)?.prompt ?? '';
      expect(prompt).toContain('You help a team change one of their bots.');
      expect((await a.handlers['bot:get'](P)).making!.bot.name).toBe(
        'Duplicate finder',
      );
    });
  });

  it('adds it to the crew under an id from its name, for every colleague to tick', async () => {
    const a = await made();
    await expect(a.handlers['bot:addMade'](P)).resolves.toBe(
      'duplicate-finder',
    );
    expect(page('duplicate-finder')).toMatchObject({
      ok: true,
      bot: {
        id: 'duplicate-finder',
        kind: 'custom',
        name: 'Duplicate finder',
        job: REPLY.job,
        blocks: { tags: ['duplicate'], creature: 'markup' },
      },
    });
    const v = await a.handlers['bot:get'](P);
    expect(v.bots.map((c) => c.bot.id).sort()).toEqual([
      'duplicate-finder',
      'triage',
    ]);
    expect(v.making).toMatchObject({ bot: { name: '' }, draft: null });
    await expect(a.handlers['bot:addMade'](P)).rejects.toThrow(
      BOT_REFUSALS.noDraft,
    );
  });

  it('the model picked while making it goes to the bot, and goes with a dropped draft', async () => {
    const a = await made();
    // Left by a bot that had this id before.
    set({
      agents: {
        [NEW_BOT]: OTHER,
        triage: MODEL,
        'duplicate-finder': 'claude-code:opus',
      },
      limits: { 'duplicate-finder': 5 },
    });
    await a.handlers['bot:addMade'](P);
    expect(botsOf(all, P)).toMatchObject({
      agents: { triage: MODEL, 'duplicate-finder': OTHER },
      limits: {},
    });
    expect(botsOf(all, P).agents[NEW_BOT]).toBeUndefined();
    set({ agents: { triage: MODEL, [NEW_BOT]: OTHER } });
    await a.handlers['bot:draftDrop'](P, 'triage');
    expect(botsOf(all, P).agents).toEqual({ triage: MODEL, [NEW_BOT]: OTHER });
    await a.handlers['bot:draftDrop'](P, NEW_BOT);
    expect(botsOf(all, P).agents).toEqual({ triage: MODEL });
  });

  it('what an earlier bot with its id left is gone before its page is there', async () => {
    await made();
    set({
      accepted: { 'duplicate-finder': 'g' },
      agents: { [NEW_BOT]: OTHER, 'duplicate-finder': MODEL },
    });
    const update = deps().settings.updateBotsOf;
    const steps: string[] = [];
    const a = api({
      settings: {
        get: () => ({ bots: all }),
        updateBotsOf: async (id, fn) => {
          const there = git(brain!, 'ls-files', 'bots/duplicate-finder.md');
          await update(id, fn);
          const s = botsOf(all, P);
          steps.push(
            `${there.trim() ? 'page' : 'no page'}, ${s.accepted['duplicate-finder'] ? 'OK' : 'no OK'}, ${s.agents['duplicate-finder'] ?? 'no agent'}`,
          );
        },
      },
    });
    await a.handlers['bot:addMade'](P);
    expect(steps).toEqual([
      'no page, no OK, no agent',
      `page, no OK, ${OTHER}`,
    ]);
  });

  it('a test that answers after the draft was dropped leaves nothing for the next new bot', async () => {
    await made();
    let answer!: (f: null) => void;
    const a = api({
      testModel: () => new Promise((resolve) => (answer = resolve)),
    });
    const going = a.handlers['bot:test'](P, OTHER, NEW_BOT);
    await vi.waitFor(() => expect(answer).toBeDefined());
    await a.handlers['bot:draftDrop'](P, NEW_BOT);
    answer(null);
    await going;
    expect(botsOf(all, P).agents).toEqual({});
  });

  it('refuses a name the crew has, and gives a second bot of a like name its own id', async () => {
    const a = await made({ ...REPLY, name: 'triage' });
    await expect(a.handlers['bot:addMade'](P)).rejects.toThrow(
      'The project already has a bot called triage. Ask for another name first.',
    );
    await a.handlers['bot:draftDrop'](P, NEW_BOT);
    const b = await made({ ...REPLY, name: 'Scope guard!' }, a);
    await b.handlers['bot:add'](P, 'scope-guard');
    await expect(b.handlers['bot:addMade'](P)).resolves.toBe('scope-guard-2');
  });

  it('a change by asking cannot give a bot another bot’s name either', async () => {
    const a = await made();
    await a.handlers['bot:addMade'](P);
    scheduler.s.askCall = async (o) => {
      fs.writeFileSync(
        path.join(o.out, 'report.json'),
        JSON.stringify({ ...REPLY, name: ' TRIAGE ', note: 'Renamed.' }),
      );
    };
    await a.handlers['bot:ask'](P, 'duplicate-finder', 'Call it Triage', null);
    await settled(a);
    await expect(
      a.handlers['bot:draftSave'](P, 'duplicate-finder'),
    ).rejects.toThrow('The project already has a bot called TRIAGE');
  });

  it('takes another face when the crew took its own meanwhile, and a run of a bot without a page is nobody’s to retry', async () => {
    const a = await made();
    // The draft was given Scope guard's face, before Scope guard joined.
    const text = (await a.handlers['bot:get'](P)).making!.draft!.text!;
    await a.handlers['bot:draftEdit'](P, NEW_BOT, {
      ...text,
      blocks: { ...text.blocks!, creature: 'puffer' },
    } as Parameters<(typeof a.handlers)['bot:draftEdit']>[2]);
    await a.handlers['bot:add'](P, 'scope-guard');
    await a.handlers['bot:addMade'](P);
    const p = page('duplicate-finder');
    expect(p.ok && p.bot.blocks?.creature).toBe('markup');
    await expect(a.handlers['bot:retry'](P, 12, 'never-added')).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
  });

  it('is tried as it is drafted, under the id it would get', async () => {
    const a = await made();
    await a.handlers['bot:try'](P, NEW_BOT, 12, true);
    expect(scheduler.s.tries.at(-1)).toMatchObject({
      botId: 'duplicate-finder',
      itemId: 12,
    });
    expect(scheduler.s.fresh.at(-1)).toMatchObject({
      id: 'duplicate-finder',
      kind: 'custom',
      name: 'Duplicate finder',
      blocks: { tags: ['duplicate'] },
    });
    expect(
      (await a.handlers['bot:get'](P)).queuedTry ?? { itemId: 12 },
    ).toEqual({
      itemId: 12,
    });
  });

  it('cannot be tried or added before anything is drafted, nor saved as a change', async () => {
    tested();
    const a = api();
    await a.handlers['bot:add'](P);
    await expect(a.handlers['bot:try'](P, NEW_BOT, 12, true)).rejects.toThrow(
      BOT_REFUSALS.noDraft,
    );
    await expect(a.handlers['bot:addMade'](P)).rejects.toThrow(
      BOT_REFUSALS.noDraft,
    );
    await expect(a.handlers['bot:draftSave'](P, NEW_BOT)).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
  });
});

it('a task says what its bot does by the name the bot has', async () => {
  set({ enabled: true });
  await store.start(
    P,
    run({ id: 'im1', kind: 'implementer', botName: 'Fixer $1' }),
  );
  const build = aBuild({
    project: P,
    id: 'b1',
    runId: 'im1',
    taskId: 't1',
    state: 'ready',
  });
  const bots = {
    ...scheduler.bots,
    lane: {
      all: () => [build],
      state: () => ({ current: null, owed: [], resting: [], forgotten: [] }),
    },
  } as unknown as Bots;
  const task = { id: 't1', repoId: 'r1', extraWorkspaces: [] } as never;
  expect(
    await h({ bots: () => bots, tasks: () => [task] })['bot:work'](),
  ).toMatchObject({
    t1: { says: 'Fixer $1 is done, your turn', bot: 'Fixer $1' },
  });
});
