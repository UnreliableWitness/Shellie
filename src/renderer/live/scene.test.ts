import { describe, expect, it } from 'vitest';
import type { LiveBranch, LiveFacts, LiveRepo } from '../../shared/liveView';
import { sceneOf, splitRepo, type Moment, type Stream } from './scene';

const NOW = Math.round(new Date(2026, 11, 29, 15).getTime() / 1000);
const HOUR = 3600;
const repo = (over: Partial<LiveRepo> = {}): LiveRepo => {
  const files = over.files ?? [
    ['src/app/a.ts', 300],
    ['src/server/b.ts', 400],
    ['README.md', 20],
  ];
  return {
    id: 'r1',
    name: 'shop',
    commit: 'c',
    marks: new Uint8Array(files.reduce((n, f) => n + f[1], 0) * 4).fill(1),
    changes: [],
    tags: [],
    ...over,
    files,
  };
};
const facts = (over: Partial<LiveFacts> = {}): LiveFacts => ({
  stamp: 's',
  project: 'Shop',
  readAt: NOW,
  repos: [repo()],
  pulls: [],
  failed: [],
  missing: [],
  ...over,
});
/** At the end of the recording. */
const end = (
  streams: Stream[],
  branches: LiveBranch[] | null = [],
): Moment => ({
  count: (of) => streams.filter(of).reduce((n, s) => n + s.events.length, 0),
  last: (of) => streams.find(of)?.events.at(-1) ?? null,
  fresh: () => null,
  branches,
});

describe('splitRepo', () => {
  it('goes into the folder that has most, down to where it branches', () => {
    expect(
      splitRepo('shop', repo().files).map((s) => [s.name, s.files]),
    ).toEqual([
      ['src/server', [1]],
      ['src/app', [0]],
      ['Everything else', [2]],
    ]);
  });

  it('keeps a small or flat repository whole', () => {
    expect(splitRepo('shop', [['a.ts', 5]])).toMatchObject([{ name: 'shop' }]);
    expect(splitRepo('shop', [])).toHaveLength(1);
    expect(
      splitRepo('shop', [
        ['src/a.ts', 5],
        ['src/b.ts', 9],
      ]),
    ).toMatchObject([{ name: 'shop', files: [0, 1] }]);
  });
});

describe('sceneOf', () => {
  it('gives each repository a block when there are more', () => {
    const s = sceneOf(
      facts({ repos: [repo(), repo({ id: 'r2', name: 'api' })] }),
    );
    expect(s.blocks.map((b) => b.name)).toEqual(['shop', 'api']);
    const ids = s.sheets.map((x) => `${x.repoId}/${x.path}`);
    expect(new Set(ids).size).toBe(6);
    expect(s.marks).toHaveLength(2 * 720 * 4);
  });

  it('makes a pulse of a merge, with the files it changed and its tile', () => {
    const s = sceneOf(
      facts({
        repos: [
          repo({
            changes: [
              {
                id: 'old',
                at: NOW - 30 * 24 * HOUR,
                who: 'you',
                title: 'Old',
                pull: null,
                files: [],
              },
              {
                id: 'abc',
                at: NOW - HOUR,
                who: 'bots',
                title: 'Faster (#7)',
                pull: 7,
                files: [0],
              },
            ],
          }),
        ],
        pulls: [
          {
            repoId: 'r1',
            id: 7,
            title: 'Faster',
            who: 'bots',
            opened: NOW - 2 * HOUR,
            ended: NOW - HOUR,
            merged: true,
          },
        ],
      }),
    );
    const app = s.blocks.find((b) => b.name === 'src/app')!;
    const merged = s.streams.find((x) => x.to === 'below')!;
    expect(merged).toMatchObject({ from: app.key, color: 'green' });
    const [e] = merged.events;
    expect(s.sheets[e!.sheets[0]!]!.path).toBe('src/app/a.ts');
    expect(s.sheets[e!.tile!]!.text).toEqual(['#7  14:00', 'Faster']);
    // Opened in the block it changed later.
    expect(s.streams.find((x) => x.from === 'bots')!.to).toBe(app.key);
    expect(s.sheets.filter((x) => x.kind === 'tile')).toHaveLength(2);
    expect(s.lid('bots', end(s.streams))).toEqual({
      big: '1',
      unit: 'pull request',
      rows: [{ text: '1 merged', tone: 'dim' }],
    });
  });

  it('says who writes, and what waits', () => {
    const s = sceneOf(facts());
    const branch: LiveBranch = {
      key: 'k',
      taskId: 't',
      repoId: 'r1',
      title: 'Wrong VAT',
      who: 'bot',
      waiting: false,
      building: true,
      files: [{ path: 'src/app/a.ts', changed: [[0, 1]], marks: null }],
      pages: [],
    };
    const app = s.blocks.find((b) => b.name === 'src/app')!;
    expect(s.lid(app.key, end([], [branch])).rows[0]!.text).toBe(
      'A bot is writing here',
    );
    expect(s.status(end([], [branch])).text).toBe('A bot works on: Wrong VAT');
    expect(
      s.status(end([], [{ ...branch, building: false, waiting: true }])).text,
    ).toBe('One branch waits for a person.');
  });

  it('draws a project without code or tracker', () => {
    const s = sceneOf(facts({ repos: [] }));
    expect(s.blocks).toEqual([]);
    expect(s.cards.map((c) => c.key)).toEqual(['you', 'failed', 'releases']);
    expect(s.clock.length).toBe(30);
  });
});
