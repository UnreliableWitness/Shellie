import fs from 'node:fs';
import { releaseOwnClaims } from './run/itemLock';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  botGrant,
  defaultBots,
  type BotPage,
  type BotsSettings,
} from '../../shared/bots';
import { AdoClient } from '../services/AdoClient';
import { adoItems, type AdoItems } from '../test-helpers/adoItems';
import { startAdoServer, type AdoServer } from '../test-helpers/adoServer';
import { AzureDevOpsTracker } from '../trackers/AzureDevOpsTracker';
import { BotStore } from './BotStore';
import type { RunFolder } from './prepare';
import { LOOK_MS, startBotScheduler } from './scheduler';
import { triageItem, tryItem, type TriageDeps, type TriageJob } from './triage';

/**
 * Two colleagues' computers share nothing but Azure DevOps. Here two of them, each with its own store and its own
 * agent, go for the same items at the same moment, with the timing shaken differently every round.
 */
const MODEL = 'opencode/glm-5.3';
const bot: BotPage = {
  id: 'triage',
  name: 'Triage',
  kind: 'triage',
  since: '2026-12-01T00:00:00.000Z',
  job: 'Rate it.',
};

/** A small seeded generator, so a failing round can be run again. */
const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let server: AdoServer;
let ado: AdoItems;
let root: string;

async function computer(name: string, random: () => number) {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const store = new BotStore(dir);
  await store.load();
  const real = new AzureDevOpsTracker(
    new AdoClient(server.url, async () => 'pat'),
    server.url,
  );
  // Every call to Azure DevOps leaves a little later, by a different amount.
  const slow = <T extends object>(part: T): T =>
    new Proxy(part, {
      get: (target, key) => {
        const fn = target[key as keyof typeof target] as unknown;
        if (typeof fn !== 'function') return fn;
        return async (...args: unknown[]) => {
          await sleep(random() * 5);
          return (fn as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
  const tracker = Object.fromEntries(
    Object.entries(real).map(([name, part]) => [name, slow(part)]),
  ) as typeof real;
  let n = 0;
  const folder: RunFolder = {
    work: dir,
    out: path.join(dir, 'out'),
    repos: [],
    notes: [],
    brain: { sources: false, ontology: false, related: false, ways: false },
    ways: [],
    hasPage: () => false,
    pageText: () => null,
    prs: [],
    prFiles: [],
    pageTitle: (p) => p,
    fileLines: () => null,
    hasItem: () => false,
  };
  const deps: TriageDeps = {
    tracker,
    store,
    prepare: async () => folder,
    call: async (o) => {
      await sleep(random() * 5);
      fs.writeFileSync(
        path.join(o.out, 'report.json'),
        JSON.stringify({ size: 'm', risk: 'low', summary: `By ${name}.` }),
      );
      return { sessionId: `ses_${name}_${(n += 1)}`, others: [] };
    },
    usage: () => ({ tokens: 1, eur: 0 }),
    workItemUrl: (id) => `https://ado.example/${id}`,
    wait: async (ms) => {
      await sleep(ms / 4000);
    },
    random,
    now: Date.now,
    newId: () => `${name}-${(n += 1)}`,
  };
  return { deps, store, tracker };
}

beforeEach(async () => {
  server = await startAdoServer();
  ado = adoItems(server, { org: '', project: 'Shellie' });
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-two-'));
});
afterEach(async () => {
  await server.close();
  fs.rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

describe('two computers, one Azure DevOps', () => {
  it('two computers want the same item: one comment, one set of tags', async () => {
    for (let round = 0; round < 50; round += 1) {
      const id = 100 + round;
      ado.add(id);
      const a = await computer(`a${round}`, seeded(round * 2 + 1));
      const b = await computer(`b${round}`, seeded(round * 7 + 3));
      const job = (signal: AbortSignal): TriageJob => ({
        project: 'c1',
        place: 'Shellie',
        bot,
        itemId: id,
        repo: null,
        model: MODEL,
        signal,
      });
      const outcomes = (
        await Promise.all([
          triageItem(a.deps, job(new AbortController().signal)),
          triageItem(b.deps, job(new AbortController().signal)),
        ])
      ).map((r) => r.outcome);
      expect(outcomes.sort(), `round ${round}`).toEqual([
        'lost-claim',
        'posted',
      ]);
      expect(ado.comments(id), `round ${round}`).toHaveLength(1);
      expect(ado.tags(id), `round ${round}`).toEqual([
        'triaged',
        'size-m',
        'risk-low',
      ]);
    }
  }, 60_000);

  it('two computers take over the same old claim: still one comment', async () => {
    // Changes are stamped with the real time here, as Azure DevOps does: a claim just taken is new.
    const live = adoItems(server, {
      org: '',
      project: 'Shellie',
      now: Date.now,
    });
    for (let round = 0; round < 30; round += 1) {
      const id = 500 + round;
      live.add(id, { 'System.Tags': 'triaging' });
      live.items.get(id)!.fields['System.ChangedDate'] = '2026-12-01T08:00:00Z';
      const a = await computer(`ta${round}`, seeded(round * 5 + 1));
      const b = await computer(`tb${round}`, seeded(round * 3 + 2));
      const job = (): TriageJob => ({
        project: 'c1',
        place: 'Shellie',
        bot,
        itemId: id,
        repo: null,
        model: MODEL,
        signal: new AbortController().signal,
        takeOver: true,
      });
      // The second computer comes a moment later, as its own wait before a claim makes it.
      const first = triageItem(a.deps, job());
      await sleep((round % 6) * 3);
      const outcomes = (
        await Promise.all([first, triageItem(b.deps, job())])
      ).map((r) => r.outcome);
      expect(outcomes.sort(), `round ${round}`).toEqual([
        'lost-claim',
        'posted',
      ]);
      expect(live.comments(id), `round ${round}`).toHaveLength(1);
    }
  }, 60_000);

  it('three items, two computers: each item is triaged exactly once', async () => {
    for (const id of [1, 2, 3]) ado.add(id);
    const settings: BotsSettings = {
      ...defaultBots(),
      enabled: true,
      model: MODEL,
      testedModel: MODEL,
      accepted: { triage: botGrant('triage') },
    };
    let now = Date.parse('2026-12-05T10:00:00Z');
    const start = async (name: string, seed: number) => {
      const c = await computer(name, seeded(seed));
      let tick!: () => Promise<void>;
      startBotScheduler({
        installId: name,
        settings: () => ({ projects: { c1: settings } }),
        store: c.store,
        project: () => ({
          place: 'Shellie',
          brainDir: '/brain',
          onFor: 'org/shellie',
        }),
        readPages: async () => ({ bots: [bot], broken: [] }),
        tracker: () => c.tracker,
        keeper: async () => ({ outcome: 'lost-claim', runId: null }),
        keeperLook: async () => [],
        implement: async () => ({ outcome: 'lost-claim', runId: null }),
        tryImplement: async () => ({ outcome: 'lost-claim', runId: null }),
        implementLook: async () => ({ found: [] }),
        custom: async () => ({ outcome: 'lost-claim', runId: null }),
        tryCustom: async () => ({ outcome: 'lost-claim', runId: null }),
        pr: async () => ({ outcome: 'lost-claim', runId: null }),
        tryPr: async () => ({ outcome: 'lost-claim', runId: null }),
        prLook: async () => [],
        merged: async () => ({ outcome: 'lost-claim', runId: null }),
        tryMerged: async () => ({ outcome: 'lost-claim', runId: null }),
        mergedLook: async () => ({ found: [] }),
        fix: async () => ({ outcome: 'lost-claim', runId: null }),
        tryFix: async () => ({ outcome: 'lost-claim', runId: null }),
        fixLook: async () => [],
        modelKnown: () => true,
        modelPriced: () => true,
        hasRoom: () => true,
        agentWorking: () => false,
        onBattery: () => false,
        dreamRunning: () => false,
        triage: (job) => triageItem(c.deps, job),
        tryItem: (job) => tryItem(c.deps, job),
        releaseOwnClaims: (o) => releaseOwnClaims(c.deps, o),
        now: () => now,
        every: (_ms, fn) => {
          tick = fn;
          return () => undefined;
        },
        changed: () => undefined,
        forgetBots: async () => undefined,
        noteSince: async () => undefined,
        notePlace: async () => undefined,
        forgetSwitchOn: async () => undefined,
      });
      return { ...c, tick: () => tick() };
    };
    const a = await start('a', 11);
    const b = await start('b', 23);
    for (let round = 0; round < 6; round += 1) {
      await Promise.all([a.tick(), b.tick()]);
      now += LOOK_MS;
    }
    for (const id of [1, 2, 3]) {
      expect(ado.comments(id), `item ${id}`).toHaveLength(1);
      expect(ado.tags(id), `item ${id}`).toEqual([
        'triaged',
        'size-m',
        'risk-low',
      ]);
    }
    const posted = [...a.store.runs('c1'), ...b.store.runs('c1')].filter(
      (r) => r.outcome === 'posted',
    );
    expect(posted.map((r) => r.itemId).sort()).toEqual([1, 2, 3]);
  }, 60_000);
});
