import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderQuestions } from '../../../shared/botImplement';
import type { BotPage } from '../../../shared/bots';
import { AdoClient } from '../../services/AdoClient';
import { adoItems, type AdoItems } from '../../test-helpers/adoItems';
import { startAdoServer, type AdoServer } from '../../test-helpers/adoServer';
import { AzureDevOpsTracker } from '../../trackers/AzureDevOpsTracker';
import { BotStore } from '../BotStore';
import type { BotJob } from '../run/driver';
import { STALE_CLAIM_MS } from '../run/itemLock';
import { clearItem, type ImplementDeps } from './clear';

/** Two colleagues' computers see the same answer at the same moment, with the timing shaken differently every round. */
const bot: BotPage = {
  id: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
  since: '2026-12-01T00:00:00Z',
  job: 'Work as we do here.',
};
const question = (q: string) => ({ question: q, why: 'w', otherwise: 'o' });
const Q1 = renderQuestions({
  questions: [question('Which list?')],
  approach: null,
});

/** A small seeded generator, so a failing round can be run again. */
const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

let server: AdoServer;
let ado: AdoItems;
let root: string;

async function computer(
  name: string,
  random: () => number,
  during: () => Promise<unknown> = () => sleep(random() * 5),
) {
  const dir = path.join(root, name);
  const out = path.join(dir, 'out');
  fs.mkdirSync(out, { recursive: true });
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
    Object.entries(real).map(([part, x]) => [part, slow(x)]),
  ) as typeof real;
  let n = 0;
  const deps: ImplementDeps = {
    tracker,
    store,
    me: null,
    github: false,
    brain: true,
    hasTask: () => false,
    workRepositories: async () => [
      { name: 'web', here: true, place: 'Shellie', path: '/code' },
    ],
    prepare: async () => ({
      work: dir,
      out,
      repos: ['web'],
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
    }),
    call: async (o) => {
      await during();
      fs.writeFileSync(
        path.join(o.out, 'report.json'),
        JSON.stringify({
          verdict: 'unclear',
          questions: [question(`And ${name}?`)],
        }),
      );
      return { sessionId: `ses_${name}`, others: [] };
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
  return { deps, store };
}

const job = (itemId: number, over: Partial<BotJob> = {}): BotJob => ({
  project: 'c1',
  place: 'Shellie',
  bot,
  itemId,
  repo: null,
  model: 'opencode/glm-5.3',
  signal: new AbortController().signal,
  ...over,
});

/** An item with one question on it, answered ten minutes ago. */
const answered = (id: number) => {
  ado.add(id, {
    'System.WorkItemType': 'Bug',
    'System.Tags': 'triaged; size-s; risk-low; implementer-asked',
  });
  ado.items
    .get(id)!
    .comments.push(
      { text: Q1, by: 'Robin', at: ago(60) },
      { text: 'The second', by: 'Robin', at: ago(10) },
    );
};
const ASKED = ['triaged', 'size-s', 'risk-low', 'implementer-asked'];

beforeEach(async () => {
  server = await startAdoServer();
  ado = adoItems(server, { org: '', project: 'Shellie', now: Date.now });
  server.route('GET', '/Shellie/_apis/wit/workitemtypes', {
    body: { value: [{ name: 'To Do', category: 'Proposed' }] },
  });
  server.route('GET', '/_apis/projects/', { body: { visibility: 'private' } });
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-two-clear-'));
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

describe('two computers, one answer', () => {
  it('one runs, and one comment is posted', async () => {
    for (let round = 0; round < 30; round += 1) {
      const id = 100 + round;
      answered(id);
      const a = await computer(`a${round}`, seeded(round * 2 + 1));
      const b = await computer(`b${round}`, seeded(round * 7 + 3));
      const outcomes = (
        await Promise.all([
          clearItem(a.deps, job(id)),
          clearItem(b.deps, job(id)),
        ])
      ).map((r) => r.outcome);
      expect(outcomes.sort(), `round ${round}`).toEqual([
        'lost-claim',
        'posted',
      ]);
      expect(ado.comments(id), `round ${round}`).toHaveLength(3);
      expect(ado.tags(id), `round ${round}`).toEqual(ASKED);
      const kept = [...a.store.runs('c1'), ...b.store.runs('c1')];
      expect(kept, `round ${round}`).toHaveLength(1);
    }
  }, 60_000);

  it('one that slept through its run finds the other’s claim: still one comment', async () => {
    answered(7);
    const b = await computer('b', seeded(5));
    let taken: Promise<{ outcome: string }> | undefined;
    // While the agent of the first runs, its claim gets old and the second computer takes the item over.
    const a = await computer('a', seeded(3), async () => {
      ado.items.get(7)!.fields['System.ChangedDate'] = new Date(
        Date.now() - STALE_CLAIM_MS - 1000,
      ).toISOString();
      taken = clearItem(b.deps, job(7, { takeOver: true }));
      await expect
        .poll(() => b.store.runs('c1').length, { interval: 5 })
        .toBe(1);
    });
    expect((await clearItem(a.deps, job(7))).outcome).toBe('lost-claim');
    expect((await taken!).outcome).toBe('posted');
    expect(ado.comments(7)).toHaveLength(3);
    expect(ado.comments(7).at(-1)).toContain('And b?');
    expect(ado.tags(7)).toEqual(ASKED);
  });
});
