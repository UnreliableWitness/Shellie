import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BrainSchema,
  type Brain,
  type ConfluenceWiki,
} from '../../../shared/brain';
import { GitClient } from '../../services/GitClient';
import { scaffoldBrain } from '../scaffold';
import { renderSource, sha256 } from '../sourceFile';
import { acquireLock, releaseLock } from '../state';
import { SITE, fakeConfluence, json, type FakeSite } from './fakeConfluence';
import { refreshConfluence, type RefreshDeps } from './refresh';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const choice: ConfluenceWiki = {
  kind: 'confluence',
  siteUrl: SITE,
  spaceId: '1',
  spaceKey: 'HB',
  spaceName: 'Handbook',
  rootPageId: null,
  rootTitle: null,
};
const signIn = {
  siteUrl: SITE,
  email: 'ann@acme.example',
  token: 't',
  apiBase: SITE,
};
const two = [
  { id: '10', title: 'Handbook', body: '<p>Hi</p>' },
  { id: '11', title: 'Secret', parentId: '10' },
];

let dir: string;
let brain: Brain;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-conf-refresh-'));
  await scaffoldBrain(git, dir, 'Acme');
  brain = BrainSchema.parse({
    id: 'b',
    name: 'Acme',
    connectionId: 'c',
    project: 'p',
    path: dir,
    createdAt: 't',
    confluence: choice,
  });
});
afterEach(() =>
  fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
);

const locked = () =>
  fs.access(path.join(dir, 'brain', 'lock')).then(
    () => true,
    () => false,
  );
const head = async () => (await git.run(dir, ['rev-parse', 'HEAD'])).trim();

function make(over: Partial<FakeSite> = {}, deps: Partial<RefreshDeps> = {}) {
  const fake = fakeConfluence({ pages: two, ...over });
  const waits: number[] = [];
  const d: RefreshDeps = {
    git,
    signIn: async () => signIn,
    now: () => new Date('2026-12-23T10:00:00.000Z'),
    fetchImpl: fake.fetch,
    wait: async (ms) => {
      waits.push(ms);
    },
    still: async () => brain,
    ...deps,
  };
  return {
    ...fake,
    waits,
    run: (accept?: number) => refreshConfluence(d, accept),
  };
}

/** `n` pages of the site in the copy, as an earlier refresh left them. */
async function copied(n: number) {
  const at = path.join(dir, 'sources', 'wiki');
  await fs.mkdir(at, { recursive: true });
  for (let i = 0; i < n; i++)
    await fs.writeFile(
      path.join(at, `${i}.md`),
      renderSource(
        {
          title: `${i}`,
          source_url: `${SITE}/wiki/spaces/HB/pages/${1000 + i}`,
          ingested_at: '2026-12-22T08:00:00.000Z',
          content_type: 'wiki-page',
          sha256: sha256(''),
        },
        '',
      ),
    );
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', 'Brain: refresh wiki mirror']);
}

describe('refreshConfluence', () => {
  it('copies the pages, and says how many it left out', async () => {
    const r = await make({ restrictions: { '11': 'VIEW_RESTRICTED' } }).run();
    expect(r).toMatchObject({
      ran: true,
      result: { ok: true, added: 1, pages: 1, leftOut: 1 },
    });
    expect(
      await fs.readFile(path.join(dir, 'sources/wiki/Handbook.md'), 'utf8'),
    ).toContain('Hi');
  });

  it('leaves the brain free while it reads, and holds it while it writes', async () => {
    const whileReading: Promise<boolean>[] = [];
    const seen: boolean[] = [];
    const m = make(
      {
        before: () => {
          whileReading.push(locked());
          return undefined;
        },
      },
      {
        still: async () => {
          seen.push(await locked());
          return brain;
        },
      },
    );
    expect((await m.run()).result.ok).toBe(true);
    expect(new Set(await Promise.all(whileReading))).toEqual(new Set([false]));
    // Asked before anything is read, and again once the lock is held.
    expect([seen[0], seen.at(-1)]).toEqual([false, true]);
    expect(await locked()).toBe(false);
  });

  it('waits for a job that has the brain, up to half a minute', async () => {
    await acquireLock(dir);
    const before = await head();
    const busy = make();
    expect(await busy.run()).toEqual({
      ran: false,
      result: {
        ok: false,
        message: 'A brain job is running; try again later',
      },
    });
    expect(busy.waits).toEqual(Array(30).fill(1000));
    expect(await head()).toBe(before);

    let waited = 0;
    const freed = make(
      {},
      {
        wait: async () => {
          if (++waited === 3) await releaseLock(dir);
        },
      },
    );
    expect((await freed.run()).result.ok).toBe(true);
    expect(waited).toBe(3);
  });

  it('writes nothing when the brain may no longer be refreshed, or follows something else by then', async () => {
    const before = await head();
    for (const later of [
      'This brain is archived',
      { ...brain, confluence: { ...choice, spaceId: '2' } },
      { ...brain, confluence: null },
    ]) {
      let asked = 0;
      const r = await make(
        {},
        { still: async () => (asked++ === 0 ? brain : later) },
      ).run();
      expect(r).toMatchObject({ ran: false, result: { ok: false } });
      expect(await head()).toBe(before);
      expect(await locked()).toBe(false);
    }
  });

  it('leaves no folder behind for a brain deleted while it was read', async () => {
    let asked = 0;
    const r = await make(
      {
        pages: [
          {
            id: '10',
            title: 'Handbook',
            body: '<ac:image><ri:attachment ri:filename="a.png" /></ac:image>',
          },
        ],
        attachments: [
          { id: 'att1', pageId: '10', title: 'a.png', data: Buffer.from('x') },
        ],
      },
      {
        still: async () => {
          if (asked++ === 0) return brain;
          await fs.rm(path.join(dir, 'brain'), {
            recursive: true,
            force: true,
          });
          await fs.rm(path.join(dir, 'SCHEMA.md'), { force: true });
          return 'Unknown brain b';
        },
      },
    ).run();
    expect(r).toMatchObject({ ran: false, result: { ok: false } });
    await expect(fs.access(path.join(dir, '.mirror'))).rejects.toThrow();
  });

  it('asks nothing of the site when it may not refresh at all', async () => {
    const m = make({}, { still: async () => "This is Ann's to refresh" });
    expect(await m.run()).toEqual({
      ran: false,
      result: { ok: false, message: "This is Ann's to refresh" },
    });
    expect(m.requests).toEqual([]);
  });

  it('says when the sign-in is what is wrong', async () => {
    expect(await make({}, { signIn: async () => null }).run()).toMatchObject({
      ran: true,
      problem: { signIn: true },
      result: { ok: false, message: 'Connect acme.atlassian.net first' },
    });
    expect(await make({ before: () => json({}, 401) }).run()).toMatchObject({
      ran: true,
      problem: { signIn: true },
      result: { ok: false },
    });
    // An expired token: the site does not refuse it, it answers as to an anonymous visitor.
    for (const open of [false, true])
      expect(await make({ token: 'another', open }).run()).toMatchObject({
        ran: true,
        problem: { signIn: true },
        result: {
          ok: false,
          message: 'acme.atlassian.net did not accept the sign-in',
        },
      });
    // Another failure is not the sign-in's.
    const other = await make({ before: () => json({}, 400) }).run();
    expect(other).toMatchObject({ ran: true, result: { ok: false } });
    expect(other.problem).toBeUndefined();
  });

  it('asks before it removes many lost pages, and again when it became more', async () => {
    await copied(39);
    expect(await make().run()).toMatchObject({
      ran: true,
      problem: { lost: 39 },
      result: { ok: false },
    });
    expect(await make().run(38)).toMatchObject({ problem: { lost: 39 } });
    expect(await make().run(39)).toMatchObject({
      result: { ok: true, removed: 39 },
    });
  });
});
