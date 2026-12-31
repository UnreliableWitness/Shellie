import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitClient } from '../../services/GitClient';
import { applyTemplates, scaffoldBrain } from '../scaffold';
import {
  isPersonFree,
  JOIN_MESSAGE,
  KEEPER_MESSAGE,
  ONTOLOGY_EDITED_MESSAGE,
  MERGE_MESSAGE,
  parseJobSubject,
  SHARE_MESSAGE,
  SHARED_FACTS_MESSAGE,
  SQUASH_MESSAGE,
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
  OUTSIDE_EDIT_MESSAGE,
} from '../brainCommits';
import { PROJECT_MODULE_MARK } from '../templates';
import { copyTemplate } from '../../test-helpers/gitTemplate';
import { keepLearned, readSightings, readWays } from '../ways/store';
import { mergeServer } from './merge';
import {
  PROJECT_PAGE as PROJECT_PAGE_PATH,
  readRepositoryPage,
  repositoryPageName,
} from '../../../shared/projectPages';
import { noTidying } from '../../test-helpers/noTidying';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const NOW = new Date('2026-11-13T10:00:00Z');

let root: string;
let a: string;
let b: string;

const write = async (dir: string, rel: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await fs.writeFile(path.join(dir, rel), text);
};
const read = (dir: string, rel: string) =>
  fs.readFile(path.join(dir, rel), 'utf8');
const commit = async (dir: string, message: string) => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message]);
};
const push = (dir: string) => git.run(dir, ['push', '-q', 'origin', 'main']);
const fetch = (dir: string) => git.run(dir, ['fetch', '-q', 'origin']);
const json = async (dir: string, rel: string) =>
  JSON.parse(await read(dir, rel)) as Record<string, unknown>;

/** B's change goes to the server first; A fetches and merges it. */
async function serverThenMerge() {
  await push(b);
  await fetch(a);
  return mergeServer(git, a, 'origin/main', NOW);
}

async function expectCleanTree(dir: string) {
  expect(await git.run(dir, ['status', '--porcelain'])).toBe('');
  const markers = await git
    .run(dir, ['grep', '-n', '^<<<<<<<'])
    .catch(() => '');
  expect(markers).toBe('');
}

const parents = async (dir: string) =>
  (await git.run(dir, ['log', '-1', '--format=%P'])).trim().split(' ');

const PAGE = (lines: string[]) =>
  `---\ntype: topic\n---\n# X\n\n${lines.join('\n')}\n`;

/** A brain on a server (`server.git`, from `seed`) and two clones of it, A and B: built once, copied per test. */
async function serverAndTwoClones(root: string) {
  const seed = path.join(root, 'seed');
  const server = path.join(root, 'server.git');
  await scaffoldBrain(git, seed, 'Acme');
  await write(seed, 'wiki/x.md', PAGE(['one', 'two', 'three', 'four', 'five']));
  await commit(seed, 'Brain: capture sources/seed.md');
  await git.run(root, ['init', '-q', '--bare', '-b', 'main', server]);
  await noTidying(server);
  await git.run(seed, ['remote', 'add', 'origin', server]);
  await push(seed);
  for (const dir of [path.join(root, 'a'), path.join(root, 'b')]) {
    await git.run(root, [
      'clone',
      '-q',
      '-c',
      'core.autocrlf=false',
      server,
      dir,
    ]);
    await git.run(dir, ['config', 'user.name', 'Shellie']);
    await git.run(dir, ['config', 'user.email', 'shellie@localhost']);
  }
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-merge-'));
  await copyTemplate('server and two clones', root, serverAndTwoClones);
  a = path.join(root, 'a');
  b = path.join(root, 'b');
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('isPersonFree', () => {
  it("knows Shellie's own person-free commits by their constants, and not the fold", () => {
    for (const s of [
      MERGE_MESSAGE,
      JOIN_MESSAGE,
      KEEPER_MESSAGE,
      SHARED_FACTS_MESSAGE,
      SHARE_MESSAGE,
      'Brain: index',
      'Brain: verified wiki/x.md',
    ])
      expect(isPersonFree(s)).toBe(true);
    for (const s of [SQUASH_MESSAGE, 'Brain: scrub', OUTSIDE_EDIT_MESSAGE])
      expect(isPersonFree(s)).toBe(false);
  });
});

describe('parseJobSubject', () => {
  it('reads a job from its commit subject', () => {
    expect(parseJobSubject('Brain: capture sources/a.md')).toEqual({
      kind: 'capture',
      source: 'sources/a.md',
      target: null,
    });
    expect(parseJobSubject('Brain: write reads/x.md')).toEqual({
      kind: 'write',
      source: null,
      target: 'reads/x.md',
    });
    expect(parseJobSubject('Brain: write chapter:Orders and returns')).toEqual({
      kind: 'write',
      source: null,
      target: 'chapter:Orders and returns',
    });
    expect(parseJobSubject('Brain: sync')).toEqual({
      kind: 'sync',
      source: null,
      target: null,
    });
    expect(parseJobSubject('Brain: write')).toEqual({
      kind: 'write',
      source: null,
      target: null,
    });
  });

  it('reads a settle job with its conflict id as the target', () => {
    expect(parseJobSubject('Brain: settle c1')).toEqual({
      kind: 'settle',
      source: null,
      target: 'c1',
    });
  });

  it('is null for other commits', () => {
    for (const s of [
      'Brain: index',
      'Brain: settle conflict',
      'Brain: retry settle',
      'Brain: add source a.md',
      'Brain: verified wiki/x.md',
      'Brain: refresh wiki mirror (+1 ~0 -0)',
      'Brain: merge from colleagues',
      'Brain created',
      OUTSIDE_EDIT_MESSAGE,
      'Fix a typo',
    ])
      expect(parseJobSubject(s)).toBeNull();
  });
});

describe('mergeServer', () => {
  it('a clash in a bot page takes the server side', async () => {
    await write(a, 'bots/triage.md', 'job by A\n');
    await commit(a, 'Brain: bot triage');
    await write(b, 'bots/triage.md', 'job by B\n');
    await commit(b, 'Brain: bot triage');
    const r = await serverThenMerge();
    expect(r).toEqual({ merged: true, rerun: [], notes: [] });
    expect(await read(a, 'bots/triage.md')).toBe('job by B\n');
    await expectCleanTree(a);
  });

  it('a clash in the bot runners keeps both computers', async () => {
    const runners = (id: string) =>
      `${JSON.stringify({ format: 1, runners: [{ installId: id, name: id, since: '2026-12-05T09:00:00Z' }] }, null, 2)}\n`;
    await write(a, 'brain/bots.json', runners('a'));
    await commit(a, 'Brain: bot runners');
    await write(b, 'brain/bots.json', runners('b'));
    await commit(b, 'Brain: bot runners');
    await serverThenMerge();
    const merged = (await json(a, 'brain/bots.json')) as {
      runners: { installId: string }[];
    };
    expect(merged.runners.map((x) => x.installId)).toEqual(['a', 'b']);
    await expectCleanTree(a);
  });

  it('a clash in the team’s pause: the pause wins over a resume', async () => {
    const file = (paused: unknown) =>
      `${JSON.stringify({ format: 1, paused }, null, 2)}\n`;
    const pause = {
      by: 'Bram',
      installId: 'b',
      at: '2026-12-07T13:05:00.000Z',
      reason: 'the reviewer posts twice',
    };
    // Here a pause, on the server a resume, made before either saw the other: the server's side would win a
    // file without a rule.
    await write(a, 'brain/bots-pause.json', file(pause));
    await commit(a, 'Brain: bot pause for the whole team');
    await write(b, 'brain/bots-pause.json', file(null));
    await commit(b, 'Brain: bot resume for the whole team');
    await serverThenMerge();
    expect(await json(a, 'brain/bots-pause.json')).toEqual({
      format: 1,
      paused: pause,
    });
    await expectCleanTree(a);
  });

  it('a clash in the mail decisions keeps both computers’ pages, the later one for a page both noted', async () => {
    const file = (decisions: unknown[]) =>
      `${JSON.stringify({ version: 1, decisions }, null, 2)}\n`;
    const d = (page: string, by: string, at: string) => ({
      page,
      by,
      source: 'sources/m.md',
      at,
    });
    await write(
      a,
      'brain/mail-decisions.json',
      file([
        d('wiki/decision-a.md', 'a@example.com', '2026-12-20T10:00:00Z'),
        d('wiki/decision-both.md', 'a@example.com', '2026-12-21T10:00:00Z'),
      ]),
    );
    await commit(a, 'Brain: mail decisions noted');
    await write(
      b,
      'brain/mail-decisions.json',
      file([
        d('wiki/decision-b.md', 'b@example.com', '2026-12-20T10:00:00Z'),
        d('wiki/decision-both.md', 'b@example.com', '2026-12-20T10:00:00Z'),
      ]),
    );
    await commit(b, 'Brain: mail decisions noted');
    const r = await serverThenMerge();
    expect(r).toEqual({ merged: true, rerun: [], notes: [] });
    const merged = (await json(a, 'brain/mail-decisions.json')) as {
      decisions: { page: string; by: string }[];
    };
    expect(merged.decisions.map((x) => [x.page, x.by])).toEqual([
      ['wiki/decision-a.md', 'a@example.com'],
      ['wiki/decision-b.md', 'b@example.com'],
      ['wiki/decision-both.md', 'a@example.com'],
    ]);
    await expectCleanTree(a);
  });

  it('a clash in the Confluence choice keeps the later one', async () => {
    const file = (spaceName: string, at: string) =>
      `${JSON.stringify({
        format: 1,
        confluence: {
          kind: 'confluence',
          siteUrl: 'https://acme.atlassian.net',
          spaceId: '1',
          spaceKey: 'HB',
          spaceName,
          rootPageId: null,
          rootTitle: null,
        },
        at,
      })}\n`;
    await write(
      a,
      'brain/confluence.json',
      file('Later', '2026-12-21T10:00:00.000Z'),
    );
    await commit(a, 'Brain: shared facts');
    await write(
      b,
      'brain/confluence.json',
      file('Earlier', '2026-12-20T10:00:00.000Z'),
    );
    await commit(b, 'Brain: shared facts');
    await serverThenMerge();
    expect(await json(a, 'brain/confluence.json')).toMatchObject({
      confluence: { spaceName: 'Later' },
    });
    await expectCleanTree(a);
  });

  it('(a) merges two new sources cleanly', async () => {
    await write(a, 'sources/a.md', 'from A\n');
    await commit(a, 'Brain: add source a.md');
    await write(b, 'sources/b.md', 'from B\n');
    await commit(b, 'Brain: add source b.md');
    const r = await serverThenMerge();
    expect(r).toEqual({ merged: true, rerun: [], notes: [] });
    expect(await read(a, 'sources/a.md')).toBe('from A\n');
    expect(await read(a, 'sources/b.md')).toBe('from B\n');
    expect(await parents(a)).toHaveLength(2);
    expect((await git.run(a, ['log', '-1', '--format=%s'])).trim()).toBe(
      'Brain: merge from colleagues',
    );
    await expectCleanTree(a);
  });

  it('(b) takes the server side of a job clash and asks for the job again', async () => {
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'TWO by A', 'three', 'four', 'five']),
    );
    await commit(a, 'Brain: capture sources/a.md');
    await write(
      b,
      'wiki/x.md',
      PAGE(['one', 'TWO by B', 'three', 'four', 'five']),
    );
    await commit(b, 'Brain: capture sources/b.md');
    const r = await serverThenMerge();
    expect(r).toEqual({
      merged: true,
      rerun: [{ kind: 'capture', source: 'sources/a.md', target: null }],
      notes: [],
    });
    expect(await read(a, 'wiki/x.md')).toContain('TWO by B');
    expect(await read(a, 'wiki/x.md')).not.toContain('TWO by A');
    expect(await parents(a)).toHaveLength(2);
    await expectCleanTree(a);
  });

  it('(c) lets git merge changes to different parts of the same page', async () => {
    await write(
      a,
      'wiki/x.md',
      PAGE(['ONE by A', 'two', 'three', 'four', 'five']),
    );
    await commit(a, 'Brain: capture sources/a.md');
    await write(
      b,
      'wiki/x.md',
      PAGE(['one', 'two', 'three', 'four', 'FIVE by B']),
    );
    await commit(b, 'Brain: capture sources/b.md');
    const r = await serverThenMerge();
    expect(r).toEqual({ merged: true, rerun: [], notes: [] });
    expect(await read(a, 'wiki/x.md')).toBe(
      PAGE(['ONE by A', 'two', 'three', 'four', 'FIVE by B']),
    );
    await expectCleanTree(a);
  });

  it('(d) keeps a clashing outside edit as a source note', async () => {
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'two edited by hand', 'three', 'four', 'five']),
    );
    await commit(a, OUTSIDE_EDIT_MESSAGE);
    await write(
      b,
      'wiki/x.md',
      PAGE(['one', 'TWO by B', 'three', 'four', 'five']),
    );
    await commit(b, 'Brain: capture sources/b.md');
    const r = await serverThenMerge();
    const note = 'sources/notes/2026-11-13-x-local.md';
    expect(r).toEqual({ merged: true, rerun: [], notes: [note] });
    expect(await read(a, 'wiki/x.md')).toContain('TWO by B');
    expect(await read(a, note)).toContain('two edited by hand');
    expect(await read(a, note)).toContain('wiki/x.md');
    await expectCleanTree(a);
  });

  it('keeps a hand edit of the own ontology that lost a clash as a source note', async () => {
    const MODULE = (d: string) =>
      `module: acme\nversion: 2\ntypes:\n  note: { kind: page, description: "${d}", file: "note-*" }\n`;
    await write(a, 'ontology/acme.yaml', MODULE('Mine, by hand.'));
    await commit(a, 'Brain: ontology edited');
    await write(b, 'ontology/acme.yaml', MODULE('Theirs.'));
    await commit(b, 'Brain: ontology edited');
    const r = await serverThenMerge();
    const note = 'sources/notes/2026-11-13-acme-local.md';
    expect(r).toEqual({ merged: true, rerun: [], notes: [note] });
    expect(await read(a, 'ontology/acme.yaml')).toContain('Theirs.');
    expect(await read(a, note)).toContain('Mine, by hand.');
    await expectCleanTree(a);
  });

  it('(e) merges the brain files by rule, with no conflict markers left', async () => {
    const seedFiles = async (dir: string) => {
      await write(
        dir,
        'brain/conflicts.json',
        JSON.stringify({ version: 1, conflicts: {} }, null, 2) + '\n',
      );
      await write(
        dir,
        'brain/book.json',
        JSON.stringify(
          {
            chapters: [
              { title: 'Start', summary: '', intro: '', pages: ['wiki/x.md'] },
            ],
          },
          null,
          2,
        ) + '\n',
      );
      await write(
        dir,
        'brain/reads.json',
        JSON.stringify({ reads: {} }, null, 2) + '\n',
      );
      await write(
        dir,
        'brain/tidy.json',
        JSON.stringify({ version: 1, findings: {} }, null, 2) + '\n',
      );
    };
    await seedFiles(a);
    await commit(a, 'Brain: seed files');
    await push(a);
    await git.run(b, ['pull', '-q', 'origin', 'main']);

    const side = async (dir: string, who: 'A' | 'B', at: string) => {
      await write(dir, 'log.md', `# Log\n\n- ${at} capture by ${who}\n`);
      await write(
        dir,
        'brain/state.json',
        JSON.stringify(
          {
            schemaVersion: 1,
            lastSyncCommit: null,
            lastLintAt:
              who === 'A' ? '2026-11-12T00:00:00Z' : '2026-11-11T00:00:00Z',
            captured: { [`sources/${who}.md`]: { at, sessionId: null } },
            findings: [],
          },
          null,
          2,
        ) + '\n',
      );
      await write(
        dir,
        'brain/conflicts.json',
        JSON.stringify(
          {
            version: 1,
            conflicts: {
              [`c${who}`]: { parked: { at } },
            },
          },
          null,
          2,
        ) + '\n',
      );
      await write(
        dir,
        'brain/book.json',
        JSON.stringify(
          {
            chapters: [
              {
                title: 'Start',
                summary: '',
                intro: '',
                pages: ['wiki/x.md', `wiki/${who}.md`],
              },
            ],
          },
          null,
          2,
        ) + '\n',
      );
      await write(
        dir,
        'brain/reads.json',
        JSON.stringify(
          { reads: { [`reads/${who}.md`]: { at, pages: {} } } },
          null,
          2,
        ) + '\n',
      );
      await write(
        dir,
        'brain/tidy.json',
        JSON.stringify(
          {
            version: 1,
            findings: {
              [`f${who}`]: { attempts: 1 },
              both: { attempts: who === 'A' ? 2 : 1 },
            },
          },
          null,
          2,
        ) + '\n',
      );
      await commit(dir, 'Brain: sync');
    };
    await side(a, 'A', '2026-11-13T09:00:00Z');
    await side(b, 'B', '2026-11-13T08:00:00Z');
    const r = await serverThenMerge();
    expect(r.merged).toBe(true);
    expect(r.notes).toEqual([]);
    await expectCleanTree(a);

    expect(await read(a, 'log.md')).toBe(
      '# Log\n\n- 2026-11-13T09:00:00Z capture by A\n- 2026-11-13T08:00:00Z capture by B\n',
    );
    const state = await json(a, 'brain/state.json');
    expect(Object.keys(state.captured as object).sort()).toEqual([
      'sources/A.md',
      'sources/B.md',
    ]);
    expect(state.lastLintAt).toBe('2026-11-12T00:00:00Z');
    expect((await json(a, 'brain/tidy.json')).findings).toEqual({
      fA: { attempts: 1 },
      fB: { attempts: 1 },
      both: { attempts: 2 },
    });
    const conflicts = await json(a, 'brain/conflicts.json');
    expect(Object.keys(conflicts.conflicts as object).sort()).toEqual([
      'cA',
      'cB',
    ]);
    const book = (await json(a, 'brain/book.json')) as {
      chapters: { pages: string[] }[];
    };
    expect(book.chapters[0].pages).toEqual([
      'wiki/x.md',
      'wiki/B.md',
      'wiki/A.md',
    ]);
    const reads = (await json(a, 'brain/reads.json')) as { reads: object };
    expect(Object.keys(reads.reads).sort()).toEqual([
      'reads/A.md',
      'reads/B.md',
    ]);
  });

  it('(f) merges several local commits at once and reruns only the job', async () => {
    await write(a, 'sources/n.md', 'a note\n');
    await commit(a, 'Brain: add source n.md');
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'TWO by A', 'three', 'four', 'five']),
    );
    await commit(a, 'Brain: capture sources/n.md');
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'TWO by A, then by hand', 'three', 'four', 'five']),
    );
    await commit(a, OUTSIDE_EDIT_MESSAGE);
    await write(
      b,
      'wiki/x.md',
      PAGE(['one', 'TWO by B', 'three', 'four', 'five']),
    );
    await commit(b, 'Brain: capture sources/b.md');
    const before = (await git.run(a, ['rev-parse', 'HEAD'])).trim();
    const r = await serverThenMerge();
    expect(r.rerun).toEqual([
      { kind: 'capture', source: 'sources/n.md', target: null },
    ]);
    expect(r.notes).toEqual(['sources/notes/2026-11-13-x-local.md']);
    const commits = (
      await git.run(a, ['rev-list', '--merges', `${before}..HEAD`])
    ).trim();
    expect(commits.split('\n')).toHaveLength(1);
    expect(await read(a, 'sources/n.md')).toBe('a note\n');
    expect(await read(a, 'wiki/x.md')).toContain('TWO by B');
    await expectCleanTree(a);
  });

  it("counts neither an earlier merge nor Shellie's own commits as an outside edit", async () => {
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'TWO by A', 'three', 'four', 'five']),
    );
    await commit(a, 'Brain: capture sources/a.md');
    await write(b, 'sources/b.md', 'B\n');
    await commit(b, 'Brain: add source b.md');
    expect((await serverThenMerge()).notes).toEqual([]);
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'TWO by A', 'three', 'four', 'five', 'verified']),
    );
    await commit(a, 'Brain: verified wiki/x.md');
    await git.run(b, ['pull', '-q', 'origin', 'main']);
    await write(
      b,
      'wiki/x.md',
      PAGE(['one', 'TWO by B', 'three', 'four', 'five']),
    );
    await commit(b, 'Brain: capture sources/b.md');
    const r = await serverThenMerge();
    expect(r).toEqual({
      merged: true,
      rerun: [{ kind: 'capture', source: 'sources/a.md', target: null }],
      notes: [],
    });
    await expectCleanTree(a);
  });

  it('asks for a write job again by its target when a read clashes', async () => {
    await write(a, 'reads/r.md', 'A read\n');
    await write(b, 'reads/r.md', 'B read\n');
    await commit(a, 'Brain: write chapter:Orders');
    await commit(b, 'Brain: write chapter:Orders');
    const r = await serverThenMerge();
    expect(r.rerun).toEqual([
      { kind: 'write', source: null, target: 'chapter:Orders' },
    ]);
    expect(await read(a, 'reads/r.md')).toBe('B read\n');
    await expectCleanTree(a);
  });

  it('keeps both sides of a source clash, the local one renamed; the mirror takes the server', async () => {
    await write(a, 'sources/s.md', 'A\n');
    await write(a, 'sources/wiki/p.md', 'A\n');
    await commit(a, 'Brain: add source s.md');
    await write(b, 'sources/s.md', 'B\n');
    await write(b, 'sources/wiki/p.md', 'B\n');
    await commit(b, 'Brain: add source s.md');
    const r = await serverThenMerge();
    expect(r).toEqual({ merged: true, rerun: [], notes: [] });
    expect(await read(a, 'sources/s.md')).toBe('B\n');
    expect(await read(a, 'sources/s-local.md')).toBe('A\n');
    expect(await read(a, 'sources/wiki/p.md')).toBe('B\n');
    await expect(read(a, 'sources/wiki/p-local.md')).rejects.toThrow();
    await expectCleanTree(a);
  });

  it('takes the server side of a clash on an Azure file, with no local copy', async () => {
    await write(a, 'sources/azure/prod/overview.md', '# Azure: prod\n\nA\n');
    await commit(a, 'Brain: Azure read');
    await write(b, 'sources/azure/prod/overview.md', '# Azure: prod\n\nB\n');
    await commit(b, 'Brain: Azure read');
    const r = await serverThenMerge();
    expect(r).toEqual({ merged: true, rerun: [], notes: [] });
    expect(await read(a, 'sources/azure/prod/overview.md')).toBe(
      '# Azure: prod\n\nB\n',
    );
    await expect(
      read(a, 'sources/azure/prod/overview-local.md'),
    ).rejects.toThrow();
    await expectCleanTree(a);
  });

  it.each([
    ['ours has more ways', ['x', 'y'], ['z'], ['x', 'y']],
    ['the server has more ways', ['x'], ['y', 'z'], ['y', 'z']],
    ['a tie', ['x'], ['z'], ['z']],
    ['ours cannot be read', null, ['z'], ['z']],
    ['the server’s cannot be read', ['x'], null, ['x']],
  ])(
    'keeps one side of a clash on where a way was seen, with no local copy: %s',
    async (_name, ours, theirs, kept) => {
      const rel = 'sources/ways/item-1-aaaaaaaa.json';
      const text = (ways: string[] | null) =>
        ways ? `${JSON.stringify({ ways })}\n` : '{\n';
      await write(a, rel, text(ours));
      await commit(a, WAYS_LEARNED_MESSAGE);
      await write(b, rel, text(theirs));
      await commit(b, WAYS_LEARNED_MESSAGE);
      const r = await serverThenMerge();
      expect(r).toEqual({ merged: true, rerun: [], notes: [] });
      expect((await json(a, rel)).ways).toEqual(kept);
      expect(await fs.readdir(path.join(a, 'sources/ways'))).toEqual([
        'item-1-aaaaaaaa.json',
      ]);
      await expectCleanTree(a);
    },
  );

  const usedAt = (day: number, end: string | null = null) => ({
    format: 1,
    work: 'item-1',
    title: 'Bug 1',
    at: `2026-12-0${day}T09:00:00.000Z`,
    install: 'aaaaaaaa',
    by: 'person',
    ways: [],
    end,
    endAt: null,
  });
  it.each([
    ['ours ended', usedAt(1, 'bad'), usedAt(2), 'ours'],
    ['the server’s ended', usedAt(2), usedAt(1, 'good'), 'theirs'],
    [
      'the server’s ended, with what the work cost',
      usedAt(2),
      {
        ...usedAt(1, 'good'),
        given: ['wiki/way-a.md'],
        size: 's',
        cost: { tokens: 900, eur: 0.31 },
        days: 2.5,
        rounds: 1,
      },
      'theirs',
    ],
    ['both ended, ours is newer', usedAt(2, 'bad'), usedAt(1, 'good'), 'ours'],
    ['none ended, ours is newer', usedAt(2), usedAt(1), 'ours'],
    ['none ended, the server’s is newer', usedAt(1), usedAt(2), 'theirs'],
    ['ours cannot be read', null, usedAt(1), 'theirs'],
    ['the server’s cannot be read', usedAt(1), null, 'ours'],
  ])(
    'keeps one side of a clash on how a way was used, with no note: %s',
    async (_name, ours, theirs, kept) => {
      const rel = 'sources/way-uses/item-1-aaaaaaaa.json';
      const text = (use: object | null) =>
        use ? `${JSON.stringify(use)}\n` : '{\n';
      await write(a, rel, text(ours));
      await commit(a, WAYS_USED_MESSAGE);
      await write(b, rel, text(theirs));
      await commit(b, WAYS_USED_MESSAGE);
      const r = await serverThenMerge();
      expect(r).toEqual({ merged: true, rerun: [], notes: [] });
      expect(await json(a, rel)).toEqual(kept === 'ours' ? ours : theirs);
      expect(await fs.readdir(path.join(a, 'sources/way-uses'))).toEqual([
        'item-1-aaaaaaaa.json',
      ]);
      await expectCleanTree(a);
    },
  );

  it('two computers that accepted a way at one path: the server’s page, both sightings, ours as a note', async () => {
    const learn = (dir: string, install: string, what: string) =>
      keepLearned(git, dir, {
        work: 'item-1',
        title: 'Bug 1',
        install,
        from: 'finish',
        today: '2026-12-24',
        at: '2026-12-24T09:00:00.000Z',
        ways: [
          {
            known: null,
            when: 'Always.',
            steps: [{ do: what, needs: '', outside: false }],
            ends: '',
          },
        ],
      });
    await learn(a, 'aaaaaaaa', 'Ours.');
    await learn(b, 'bbbbbbbb', 'Theirs.');
    const { notes, ...r } = await serverThenMerge();
    expect(r).toEqual({ merged: true, rerun: [] });
    expect(notes).toHaveLength(1);
    expect(await read(a, notes[0])).toContain('Ours.');
    const ways = await readWays(a);
    expect(ways.map((w) => [w.page, w.steps.map((s) => s.do)])).toEqual([
      ['wiki/way-always.md', ['Theirs.']],
    ]);
    expect((await readSightings(a)).map((s) => s.install)).toEqual([
      'aaaaaaaa',
      'bbbbbbbb',
    ]);
    await expectCleanTree(a);
  });

  it('keeps where a way was seen when one side removed the file', async () => {
    const rel = 'sources/ways/item-1-aaaaaaaa.json';
    await write(a, rel, '{"ways":["x"]}\n');
    await commit(a, WAYS_LEARNED_MESSAGE);
    await push(a);
    await git.run(b, ['pull', '-q', 'origin', 'main']);
    await write(a, rel, '{"ways":["x","y"]}\n');
    await commit(a, WAYS_LEARNED_MESSAGE);
    await fs.rm(path.join(b, rel));
    await commit(b, 'Edited outside a capture');
    await serverThenMerge();
    expect((await json(a, rel)).ways).toEqual(['x', 'y']);
    await expectCleanTree(a);
  });

  it('picks a free name for the local side when <name>-local is taken', async () => {
    await write(a, 'sources/s-local.md', 'kept\n');
    await commit(a, 'Brain: add source s-local.md');
    await push(a);
    await git.run(b, ['pull', '-q', 'origin', 'main']);
    await write(a, 'sources/s.md', 'A\n');
    await commit(a, 'Brain: add source s.md');
    await write(b, 'sources/s.md', 'B\n');
    await commit(b, 'Brain: add source s.md');
    await serverThenMerge();
    expect(await read(a, 'sources/s-local.md')).toBe('kept\n');
    expect(await read(a, 'sources/s-local-2.md')).toBe('A\n');
    expect(await read(a, 'sources/s.md')).toBe('B\n');
    await expectCleanTree(a);
  });

  it.each([
    'Brain: changes since the last send',
    'Brain: task closed',
    'Brain: something a newer Shellie makes',
  ])(
    'keeps the local text of a clashing page from %j as a source note',
    async (subject) => {
      await write(
        a,
        'wiki/x.md',
        PAGE(['one', 'two edited by hand', 'three', 'four', 'five']),
      );
      await commit(a, subject);
      await write(
        b,
        'wiki/x.md',
        PAGE(['one', 'TWO by B', 'three', 'four', 'five']),
      );
      await commit(b, 'Brain: capture sources/b.md');
      const r = await serverThenMerge();
      expect(r.notes).toEqual(['sources/notes/2026-11-13-x-local.md']);
      expect(await read(a, r.notes[0])).toContain('two edited by hand');
      await expectCleanTree(a);
    },
  );

  it.each([
    'Brain: index',
    'Brain: verified wiki/x.md',
    'Brain: shared facts',
    'Brain: keeper',
    'Brain: joined',
    'Brain: shared',
  ])(
    'writes no note for %j, a commit with no person in it',
    async (subject) => {
      await write(
        a,
        'wiki/x.md',
        PAGE(['one', 'two by Shellie', 'three', 'four', 'five']),
      );
      await commit(a, subject);
      await write(
        b,
        'wiki/x.md',
        PAGE(['one', 'TWO by B', 'three', 'four', 'five']),
      );
      await commit(b, 'Brain: capture sources/b.md');
      expect((await serverThenMerge()).notes).toEqual([]);
      await expectCleanTree(a);
    },
  );

  it("keeps the scrubbed page when the server's still holds the scrubbed value", async () => {
    const SECRET = 'hunter2-very-secret';
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', `pw ${SECRET}`, 'three', 'four', 'five']),
    );
    await commit(a, 'Brain: capture sources/a.md');
    await push(a);
    await git.run(b, ['pull', '-q', 'origin', 'main']);
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'pw REDACTED', 'three', 'four', 'five']),
    );
    await commit(a, 'Brain: scrub');
    await write(
      b,
      'wiki/x.md',
      PAGE(['one', `pw ${SECRET} (B)`, 'three', 'four', 'five']),
    );
    await commit(b, 'Brain: capture sources/b.md');
    const r = await serverThenMerge();
    expect(await read(a, 'wiki/x.md')).not.toContain(SECRET);
    expect(await read(a, 'wiki/x.md')).toContain('pw REDACTED');
    // No note of a scrubbed page: nothing of it is lost, and nothing goes back in.
    expect(r.notes).toEqual([]);
    await expectCleanTree(a);
  });

  it("takes the server's page over a scrub when it no longer holds the value, keeping a note", async () => {
    const SECRET = 'hunter2-very-secret';
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', `pw ${SECRET}`, 'three', 'four', 'five']),
    );
    await commit(a, 'Brain: capture sources/a.md');
    await push(a);
    await git.run(b, ['pull', '-q', 'origin', 'main']);
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'pw REDACTED', 'three', 'four', 'five']),
    );
    await commit(a, 'Brain: scrub');
    await write(
      b,
      'wiki/x.md',
      PAGE(['one', 'rewritten by B', 'three', 'four', 'five']),
    );
    await commit(b, 'Brain: capture sources/b.md');
    const r = await serverThenMerge();
    expect(await read(a, 'wiki/x.md')).toContain('rewritten by B');
    expect(r.notes).toHaveLength(1);
    expect(await read(a, r.notes[0])).not.toContain(SECRET);
    await expectCleanTree(a);
  });

  it('takes the skills of the side with the higher templates version', async () => {
    const shared = (v: number) =>
      JSON.stringify({
        format: 1,
        wiki: null,
        lastRefreshAt: null,
        lastDigestAt: null,
        templatesVersion: v,
        updatedAt: {
          wiki: '1970-01-01T00:00:00.000Z',
          lastRefreshAt: '1970-01-01T00:00:00.000Z',
          lastDigestAt: '1970-01-01T00:00:00.000Z',
          templatesVersion: `2026-11-1${v - 9}T00:00:00.000Z`,
        },
      }) + '\n';
    await write(a, 'SCHEMA.md', 'A schema v11\n');
    await write(a, 'brain/shared.json', shared(11));
    await commit(a, 'Brain: update skills to v11');
    await write(b, 'SCHEMA.md', 'B schema v10\n');
    await write(b, 'brain/shared.json', shared(10));
    await commit(b, 'Brain: update skills to v10');
    await serverThenMerge();
    expect(await read(a, 'SCHEMA.md')).toBe('A schema v11\n');
    expect((await json(a, 'brain/shared.json')).templatesVersion).toBe(11);
    await expectCleanTree(a);
  });

  it('resolves a clash on ontology/core.yaml like SCHEMA.md', async () => {
    const shared = (v: number) =>
      JSON.stringify({
        format: 1,
        wiki: null,
        lastRefreshAt: null,
        lastDigestAt: null,
        templatesVersion: v,
        updatedAt: {
          wiki: '1970-01-01T00:00:00.000Z',
          lastRefreshAt: '1970-01-01T00:00:00.000Z',
          lastDigestAt: '1970-01-01T00:00:00.000Z',
          templatesVersion: `2026-11-1${v - 9}T00:00:00.000Z`,
        },
      }) + '\n';
    await write(a, 'ontology/core.yaml', 'module: core\nversion: 2\n');
    await write(a, 'brain/shared.json', shared(18));
    await commit(a, 'Brain: update skills to v18');
    await write(b, 'ontology/core.yaml', 'module: core\nversion: 1\n');
    await write(b, 'brain/shared.json', shared(17));
    await commit(b, 'Brain: update skills to v17');
    await serverThenMerge();
    expect(await read(a, 'ontology/core.yaml')).toBe(
      'module: core\nversion: 2\n',
    );
    await expectCleanTree(a);
  });

  describe('the page of a service', () => {
    const PAGE = 'wiki/shellie-service-shop.md';
    const page = (code: string, said: string, day = '2026-12-28') =>
      `---\ntitle: shop\nsummary: Runs.\ntype: shellieService\n${code}\nlast_updated: ${day}\n---\n\n# shop\n\nRuns in dev.\n\n## Code\n\n${said}\n`;
    const open = (day?: string) => page('code: not-known', 'Not known.', day);
    const REPO = 'wiki/shellie-repo-shop.md';

    it('keeps what a person said here beside the server’s newer read', async () => {
      await write(a, PAGE, open());
      await commit(a, 'Brain: Azure read');
      await push(a);
      await git.run(b, ['pull', '-q', 'origin', 'main']);
      const said = `code: known\nrunsRepository: ${REPO}`;
      await write(a, PAGE, page(said, 'It is in shop.'));
      await commit(a, 'Brain: repositories of the services');
      await write(
        b,
        PAGE,
        open('2026-12-29').replace('Runs in dev.', 'Runs in dev and test.'),
      );
      await commit(b, 'Brain: Azure read');
      await serverThenMerge();
      expect(await read(a, PAGE)).toBe(
        page(said, 'It is in shop.', '2026-12-29').replace(
          'Runs in dev.',
          'Runs in dev and test.',
        ),
      );
      await expectCleanTree(a);
    });

    it('takes the server’s when both said something', async () => {
      await write(a, PAGE, page('code: not-ours', 'Not ours.'));
      await commit(a, 'Brain: repositories of the services');
      const theirs = page(
        `code: known\nrunsRepository: ${REPO}`,
        'It is in shop.',
      );
      await write(b, PAGE, theirs);
      await commit(b, 'Brain: repositories of the services');
      await serverThenMerge();
      expect(await read(a, PAGE)).toBe(theirs);
      await expectCleanTree(a);
    });
  });

  describe("Shellie's project and repository pages", () => {
    const REPO = 'wiki/shellie-repo-api.md';
    const page = (fields: string[], body = '# api\n') =>
      `---\ntitle: api\nsummary: The API.\ntype: shellieRepository\naddress: https://github.com/acme/api\n${fields.join('\n')}\nsources: []\nlast_updated: 2026-12-20\n---\n\n${body}`;

    it('two colleagues saving the same new page get one page: our keys only we have, theirs where both differ', async () => {
      await write(
        a,
        REPO,
        page(['role: work', 'defaultBranch: main', 'owner: Ann']),
      );
      await commit(a, 'Brain: project pages');
      await write(b, REPO, page(['role: reference', 'defaultBranch: main']));
      await commit(b, 'Brain: project pages');
      const r = await serverThenMerge();
      expect(r).toEqual({ merged: true, rerun: [], notes: [] });
      expect(await read(a, REPO)).toBe(
        page(['role: reference', 'defaultBranch: main', 'owner: Ann']),
      );
      await expectCleanTree(a);
    });

    it('keeps a key only we changed, the server’s other changes and its body', async () => {
      await write(a, REPO, page(['role: work', 'defaultBranch: main']));
      await commit(a, 'Brain: project pages');
      await push(a);
      await git.run(b, ['pull', '-q', 'origin', 'main']);
      await write(a, REPO, page(['role: sample', 'defaultBranch: main']));
      await commit(a, 'Brain: project pages');
      await write(
        b,
        REPO,
        page(
          ['role: work', 'defaultBranch: develop', 'owner: Bram'],
          '# api\n\nAsk Bram.\n',
        ).replace('last_updated: 2026-12-20', 'last_updated: 2026-12-21'),
      );
      await commit(b, 'Edited outside a capture');
      const r = await serverThenMerge();
      expect(r.notes).toEqual([]);
      expect(await read(a, REPO)).toBe(
        page(
          ['role: sample', 'defaultBranch: develop', 'owner: Bram'],
          '# api\n\nAsk Bram.\n',
        ).replace('last_updated: 2026-12-20', 'last_updated: 2026-12-21'),
      );
      await expectCleanTree(a);
    });

    it('both bodies changed: the page rule takes the server’s body, our key change stays, our hand edit is kept as a note', async () => {
      await write(a, REPO, page(['role: work']));
      await commit(a, 'Brain: project pages');
      await push(a);
      await git.run(b, ['pull', '-q', 'origin', 'main']);
      await write(a, REPO, page(['role: sample'], '# api\n\nFrom A.\n'));
      await commit(a, 'Edited outside a capture');
      await write(b, REPO, page(['role: work'], '# api\n\nFrom B.\n'));
      await commit(b, 'Edited outside a capture');
      const r = await serverThenMerge();
      expect(r.notes).toHaveLength(1);
      expect(await read(a, REPO)).toBe(
        page(['role: sample'], '# api\n\nFrom B.\n'),
      );
      await expectCleanTree(a);
    });

    it('two different repositories at one path both keep a page, never blended', async () => {
      const other = (address: string, role: string) =>
        page([`role: ${role}`]).replace(
          'address: https://github.com/acme/api',
          `address: ${address}`,
        );
      await write(a, REPO, other('https://github.com/acme/api', 'work'));
      await commit(a, 'Brain: project pages');
      await write(b, REPO, other('https://github.com/other/api', 'sample'));
      await commit(b, 'Brain: project pages');
      const r = await serverThenMerge();
      expect(r.notes).toEqual([]);
      expect(await read(a, REPO)).toBe(
        other('https://github.com/other/api', 'sample'),
      );
      const ours = repositoryPageName(
        'github.com/acme/api',
        new Map([[REPO, 'github.com/other/api']]),
      );
      expect(ours).not.toBe(REPO);
      expect(await read(a, ours)).toBe(
        other('https://github.com/acme/api', 'work'),
      );
      await expectCleanTree(a);
    });

    it('a side whose address cannot be read is never blended: the server’s page stays, ours is a note', async () => {
      await write(
        a,
        REPO,
        page(['role: work']).replace(
          'https://github.com/acme/api',
          '/srv/git/api',
        ),
      );
      await commit(a, 'Brain: project pages');
      await write(b, REPO, page(['role: sample']));
      await commit(b, 'Brain: project pages');
      const r = await serverThenMerge();
      expect(r.notes).toHaveLength(1);
      expect(await read(a, REPO)).toBe(page(['role: sample']));
      await expectCleanTree(a);
    });

    it('lists merge as sets: an add on either side stays, a removal on either side stays removed', async () => {
      const lists = (calls: string[], needs: string[]) =>
        page([
          'role: work',
          'defaultBranch: main',
          `callsRepository: [${calls.join(', ')}]`,
          `needs: [${needs.join(', ')}]`,
        ]);
      const n = (tool: string, range: string) =>
        `{ tool: ${tool}, range: "${range}" }`;
      await write(
        a,
        REPO,
        lists(
          ['wiki/shellie-repo-x.md', 'wiki/shellie-repo-gone.md'],
          [n('node', '>=20'), n('dotnet', '8'), n('java', '17')],
        ),
      );
      await commit(a, 'Brain: project pages');
      await push(a);
      await git.run(b, ['pull', '-q', 'origin', 'main']);
      // A adds db and drops gone; changes node; drops java.
      await write(
        a,
        REPO,
        lists(
          ['wiki/shellie-repo-x.md', 'wiki/shellie-repo-db.md'],
          [n('node', '>=22'), n('dotnet', '9')],
        ),
      );
      await commit(a, 'Brain: project pages');
      // B adds web; changes dotnet too; adds python.
      await write(
        b,
        REPO,
        lists(
          [
            'wiki/shellie-repo-x.md',
            'wiki/shellie-repo-gone.md',
            'wiki/shellie-repo-web.md',
          ],
          [
            n('node', '>=20'),
            n('dotnet', '10'),
            n('java', '17'),
            n('python', '3'),
          ],
        ),
      );
      await commit(b, 'Brain: project pages');
      await serverThenMerge();
      const merged = readRepositoryPage(await read(a, REPO));
      expect(merged.ok && merged.facts.callsRepository).toEqual([
        'wiki/shellie-repo-x.md',
        'wiki/shellie-repo-web.md',
        'wiki/shellie-repo-db.md',
      ]);
      expect(merged.ok && merged.facts.needs).toEqual([
        { tool: 'node', range: '>=22' },
        { tool: 'dotnet', range: '10' },
        { tool: 'python', range: '3' },
      ]);
      await expectCleanTree(a);
    });

    describe('the commands on a repository page', () => {
      /** Both start from `base`; A saves `ours`, B `theirs` first; what A has after the merge. */
      const settle = async (
        base: string[],
        ours: string[],
        theirs: string[],
      ) => {
        const p = (fields: string[]) =>
          page(['role: work', 'defaultBranch: main', ...fields]);
        await write(a, REPO, p(base));
        await commit(a, 'Brain: project pages');
        await push(a);
        await git.run(b, ['pull', '-q', 'origin', 'main']);
        await write(a, REPO, p(ours));
        await commit(a, 'Brain: project pages');
        await write(b, REPO, p(theirs));
        await commit(b, 'Brain: project pages');
        const { notes } = await serverThenMerge();
        await expectCleanTree(a);
        const now = readRepositoryPage(await read(a, REPO));
        if (!now.ok) throw new Error(now.problems[0].message);
        return { notes, settings: now.facts.settings };
      };

      it('setup changed on both sides is the server’s whole list, and ours is kept as a note', async () => {
        const r = await settle(
          ['setupCommands: [npm ci]'],
          ['setupCommands: [npm ci, npm run gen]'],
          ['setupCommands: [pnpm i]'],
        );
        expect(r.settings).toEqual({ setupCommands: ['pnpm i'] });
        expect(r.notes).toHaveLength(1);
        expect(await read(a, r.notes[0])).toContain('npm run gen');
      });

      it('a new order and a repeat of ours stay when the server changed another field', async () => {
        const r = await settle(
          ['setupCommands: [a, b, c]', 'agentPackages: [x, y]'],
          ['setupCommands: [c, a, b, a]', 'agentPackages: [y, x]'],
          [
            'baseBranch: develop',
            'setupCommands: [a, b, c]',
            'agentPackages: [x, y]',
          ],
        );
        expect(r.settings).toEqual({
          baseBranch: 'develop',
          setupCommands: ['c', 'a', 'b', 'a'],
          agentPackages: ['y', 'x'],
        });
        expect(r.notes).toEqual([]);
      });

      it('run commands merge per name: both additions stay', async () => {
        const r = await settle(
          ['runCommands: { dev: vite }'],
          ['runCommands: { dev: vite, web: w }'],
          ['runCommands: { dev: vite, api: s }'],
        );
        expect(r.settings).toEqual({
          runCommands: { dev: 'vite', web: 'w', api: 's' },
        });
        expect(r.notes).toEqual([]);
      });

      it('a run command both changed is the server’s with a note; a removal of ours stays', async () => {
        const r = await settle(
          ['runCommands: { dev: vite, old: x }'],
          ['runCommands: { dev: next }'],
          ['runCommands: { dev: remix, old: x }'],
        );
        expect(r.settings).toEqual({ runCommands: { dev: 'remix' } });
        expect(r.notes).toHaveLength(1);
      });

      it('agent packages turned off here and changed there are the server’s, with a note', async () => {
        const r = await settle(
          ['agentPackages: [x]'],
          ['agentPackages: false'],
          ['agentPackages: [x, y]'],
        );
        expect(r.settings).toEqual({ agentPackages: ['x', 'y'] });
        expect(r.notes).toHaveLength(1);
      });

      it('files to copy the server took away while we added one: gone, and ours is kept as a note', async () => {
        const r = await settle(
          ['copyFiles: [.env]'],
          ['copyFiles: [.env, a]'],
          ['baseBranch: develop'],
        );
        expect(r.settings).toEqual({ baseBranch: 'develop' });
        expect(r.notes).toHaveLength(1);
        // Only a removal of ours is no loss.
        const less = await settle(
          ['copyFiles: [.env, b]'],
          ['copyFiles: [.env]'],
          ['baseBranch: main'],
        );
        expect(less.notes).toEqual([]);
      });

      it('files to copy still merge as a set', async () => {
        const r = await settle(
          ['copyFiles: [.env]'],
          ['copyFiles: [.env, a]'],
          ['copyFiles: [.env, b]'],
        );
        expect(r.settings).toEqual({ copyFiles: ['.env', 'b', 'a'] });
        expect(r.notes).toEqual([]);
      });
    });

    it('a side whose front matter cannot be read: the page rule takes a whole side', async () => {
      await write(
        a,
        PROJECT_PAGE_PATH,
        '---\ntype: shellieProject\nname: [\n---\n',
      );
      await commit(a, 'Edited outside a capture');
      await write(
        b,
        PROJECT_PAGE_PATH,
        '---\ntype: shellieProject\nname: Shop\n---\n',
      );
      await commit(b, 'Brain: project pages');
      await serverThenMerge();
      expect(await read(a, PROJECT_PAGE_PATH)).toBe(
        '---\ntype: shellieProject\nname: Shop\n---\n',
      );
      await expectCleanTree(a);
    });
  });

  describe("Shellie's project module", () => {
    const file = 'ontology/shellie-project.yaml';
    const shared = (v: number) =>
      JSON.stringify({
        format: 1,
        wiki: null,
        lastRefreshAt: null,
        lastDigestAt: null,
        templatesVersion: v,
        updatedAt: {
          wiki: '1970-01-01T00:00:00.000Z',
          lastRefreshAt: '1970-01-01T00:00:00.000Z',
          lastDigestAt: '1970-01-01T00:00:00.000Z',
          templatesVersion: `2026-12-${v}T00:00:00.000Z`,
        },
      }) + '\n';
    const managed = (v: number) =>
      `${PROJECT_MODULE_MARK}\nmodule: shellie-project\nversion: ${v}\n`;
    /** A brain named "Shellie Project" accepted its own module at this path before v20. */
    const OWN =
      'module: shellie-project\nversion: 1\ntypes:\n  gadget: { kind: page, description: A gadget., file: gadget-* }\n';
    const MOVED = OWN.replace('module: shellie-project', 'module: brain');

    it('resolves a clash like SCHEMA.md', async () => {
      // The lower side is the server's: its text would win if the file were taken as a module of the brain's own.
      await write(a, file, managed(2));
      await write(a, 'brain/shared.json', shared(20));
      await commit(a, 'Brain: update skills to v20');
      await write(b, file, managed(1));
      await write(b, 'brain/shared.json', shared(19));
      await commit(b, 'Brain: update skills to v19');
      await serverThenMerge();
      expect(await read(a, file)).toBe(managed(2));
      await expectCleanTree(a);
    });

    /** Both laptops start from a brain whose own module sits at the old path. */
    const startOwn = async () => {
      await write(b, file, OWN);
      await commit(b, 'Brain: ontology accepted');
      await push(b);
      await fetch(a);
      await git.run(a, ['merge', '-q', '--ff-only', 'origin/main']);
    };
    const EDITED = OWN.replace('A gadget.', 'A gadget, edited.');
    const brainFiles = async (dir: string) =>
      (await fs.readdir(path.join(dir, 'ontology')))
        .filter((f) => f.startsWith('brain'))
        .sort();
    /** Syncs both ways once more: nothing changes and no second module appears. */
    const syncAgain = async () => {
      await push(a);
      await fetch(b);
      await mergeServer(git, b, 'origin/main', NOW);
      await push(b);
      await fetch(a);
      await mergeServer(git, a, 'origin/main', NOW);
      for (const dir of [a, b]) {
        expect(await brainFiles(dir)).toEqual(['brain.yaml']);
        await expectCleanTree(dir);
      }
    };

    it('the server moved the module and we edited it at the old path: the moved file stays, our edit is a note', async () => {
      await startOwn();
      await applyTemplates(git, b, 'Shellie Project', [file]);
      await write(a, file, EDITED);
      await commit(a, ONTOLOGY_EDITED_MESSAGE);
      const r = await serverThenMerge();
      expect(await read(a, file)).toBe(await read(b, file));
      expect(await read(a, 'ontology/brain.yaml')).toBe(MOVED);
      expect(r.notes).toHaveLength(1);
      expect(await read(a, r.notes[0])).toContain('A gadget, edited.');
      expect(await brainFiles(a)).toEqual(['brain.yaml']);
      await expectCleanTree(a);
      await syncAgain();
    });

    it("we moved the module and the server edited it at the old path: the server's text takes the moved file", async () => {
      await startOwn();
      await applyTemplates(git, a, 'Shellie Project', [file]);
      await write(b, file, EDITED);
      await commit(b, ONTOLOGY_EDITED_MESSAGE);
      const r = await serverThenMerge();
      expect(await read(a, file)).toContain(PROJECT_MODULE_MARK);
      expect(await read(a, 'ontology/brain.yaml')).toBe(
        EDITED.replace('module: shellie-project', 'module: brain'),
      );
      expect(r.notes).toEqual([]);
      expect(await brainFiles(a)).toEqual(['brain.yaml']);
      await expectCleanTree(a);
      await syncAgain();
    });

    it('keeps the own text beside an unrelated ontology/brain.yaml as brain-2.yaml', async () => {
      const other =
        'module: brain\nversion: 1\ntypes:\n  widget: { kind: page, description: A widget., file: widget-* }\n';
      await write(b, 'ontology/brain.yaml', other);
      await startOwn();
      await write(a, file, EDITED);
      await commit(a, ONTOLOGY_EDITED_MESSAGE);
      await write(b, file, managed(2));
      await commit(b, 'Brain: update skills to v20');
      await serverThenMerge();
      expect(await read(a, 'ontology/brain.yaml')).toBe(other);
      expect(await read(a, 'ontology/brain-2.yaml')).toBe(
        EDITED.replace('module: shellie-project', 'module: brain-2'),
      );
      await expectCleanTree(a);
    });

    for (const ownSide of ['ours', 'theirs'] as const)
      it(`keeps a brain's own module of that name (${ownSide}) as ontology/brain.yaml`, async () => {
        const [own, shellie] = ownSide === 'ours' ? [a, b] : [b, a];
        await write(own, file, OWN);
        await write(own, 'brain/shared.json', shared(19));
        await commit(own, 'Brain: ontology accepted');
        await write(shellie, file, managed(2));
        await write(shellie, 'brain/shared.json', shared(20));
        await commit(shellie, 'Brain: update skills to v20');
        await serverThenMerge();
        expect(await read(a, file)).toBe(managed(2));
        expect(await read(a, 'ontology/brain.yaml')).toBe(MOVED);
        await expectCleanTree(a);
      });
  });

  it('takes theirs on a clash on another module', async () => {
    await write(a, 'ontology/other.yaml', 'module: other\nversion: 1\n');
    await commit(a, 'Brain: module');
    await write(b, 'ontology/other.yaml', 'module: other\nversion: 2\n');
    await commit(b, 'Brain: module');
    await serverThenMerge();
    expect(await read(a, 'ontology/other.yaml')).toBe(
      'module: other\nversion: 2\n',
    );
    await expectCleanTree(a);
  });

  describe('the ontology record', () => {
    const rec = (o: Record<string, unknown>) =>
      `${JSON.stringify({
        format: 1,
        lastProposalAt: null,
        pagesAtLastProposal: 0,
        dismissedAt: null,
        offered: [],
        unsure: [],
        ...o,
      })}\n`;
    const MODULE = 'module: acme\nversion: 1\ntypes: {}\n';
    /** A clash on the record: an Accept on B, a finished back-fill batch on A (the keeper). */
    const clash = async () => {
      await write(b, 'ontology/acme.yaml', MODULE);
      await write(
        b,
        'brain/ontology.json',
        rec({
          backfill: true,
          offered: ['wiki/a.md'],
          lastProposalAt: '2026-12-01T10:00:00.000Z',
          pagesAtLastProposal: 20,
          unsure: [{ page: 'wiki/u.md', reason: '' }],
        }),
      );
      await commit(b, 'Brain: ontology accept');
      await write(a, 'ontology/acme.yaml', MODULE);
      await write(
        a,
        'brain/ontology.json',
        rec({
          backfill: false,
          offered: ['wiki/a.md', 'wiki/b.md', 'wiki/c.md'],
          unsure: [{ page: 'wiki/u.md', reason: 'Fits two kinds' }],
          failed: ['wiki/f.md'],
          failedAt: '2026-12-02T10:00:00.000Z',
        }),
      );
      await commit(a, 'Brain: ontology apply (2 pages)');
    };
    const expected = {
      format: 1,
      lastProposalAt: '2026-12-01T10:00:00.000Z',
      pagesAtLastProposal: 20,
      dismissedAt: null,
      offered: expect.arrayContaining(['wiki/a.md', 'wiki/b.md', 'wiki/c.md']),
      unsure: [{ page: 'wiki/u.md', reason: 'Fits two kinds' }],
      backfill: true,
      failed: ['wiki/f.md'],
      failedAt: '2026-12-02T10:00:00.000Z',
      // Neither side carries a generation (records from before it): the same one, so the lists union.
      acceptedAt: null,
      // Neither side counts a failed proposal (records from before it): 0, the larger.
      proposeFailures: 0,
    };

    it('merges an Accept and a finished batch: every offered page kept, the back-fill on (server first: B)', async () => {
      await clash();
      await serverThenMerge();
      const r = await json(a, 'brain/ontology.json');
      expect(r).toEqual(expected);
      expect(r.offered).toHaveLength(3);
      await expectCleanTree(a);
    });

    it('merges the same the other way round (server first: A)', async () => {
      await clash();
      await push(a);
      await fetch(b);
      await mergeServer(git, b, 'origin/main', NOW);
      const r = await json(b, 'brain/ontology.json');
      expect(r).toEqual(expected);
      expect(r.offered).toHaveLength(3);
      await expectCleanTree(b);
    });

    it('two sides of the same accept still union their offered pages', async () => {
      const gen = { acceptedAt: '2026-12-01T09:00:00.000Z', backfill: true };
      await write(
        a,
        'brain/ontology.json',
        rec({ ...gen, offered: ['wiki/a.md'] }),
      );
      await commit(a, 'Brain: ontology apply (1 page)');
      await write(
        b,
        'brain/ontology.json',
        rec({ ...gen, offered: ['wiki/b.md'] }),
      );
      await commit(b, 'Brain: ontology apply (1 page)');
      await serverThenMerge();
      const r = await json(a, 'brain/ontology.json');
      expect(r.offered).toEqual(['wiki/a.md', 'wiki/b.md']);
      expect(r.acceptedAt).toBe(gen.acceptedAt);
      await expectCleanTree(a);
    });

    it('a side that does not fit the record loses to the one that does', async () => {
      await clash();
      await write(b, 'brain/ontology.json', '{"format": 2}\n');
      await commit(b, 'Brain: ontology record');
      await serverThenMerge();
      expect((await json(a, 'brain/ontology.json')).offered).toEqual([
        'wiki/a.md',
        'wiki/b.md',
        'wiki/c.md',
      ]);
    });
  });

  describe('an accept, a dismissal and proposals', () => {
    const PROPOSAL = (by: string) => `{"format":1,"by":"${by}"}\n`;
    const rec = (o: Record<string, unknown>) =>
      `${JSON.stringify({
        format: 1,
        lastProposalAt: '2026-12-01T10:00:00.000Z',
        pagesAtLastProposal: 20,
        dismissedAt: null,
        offered: [],
        unsure: [],
        backfill: false,
        failed: [],
        failedAt: null,
        ...o,
      })}\n`;
    const exists = (dir: string, rel: string) =>
      fs.access(path.join(dir, rel)).then(
        () => true,
        () => false,
      );
    /** A proposal both machines have, from the server. */
    const waiting = async () => {
      await write(b, 'brain/ontology-proposal.json', PROPOSAL('seed'));
      await write(b, 'brain/ontology.json', rec({ offered: ['wiki/old.md'] }));
      await commit(b, 'Brain: ontology proposal');
      await push(b);
      await fetch(a);
      await git.run(a, ['merge', '-q', '--ff-only', 'origin/main']);
    };
    const accept = async (dir: string) => {
      await fs.rm(path.join(dir, 'brain/ontology-proposal.json'));
      await write(
        dir,
        'ontology/acme.yaml',
        'module: acme\nversion: 1\ntypes: {}\n',
      );
      await write(
        dir,
        'brain/ontology.json',
        rec({
          offered: [],
          backfill: true,
          acceptedAt: '2026-12-02T09:00:00.000Z',
        }),
      );
      await commit(dir, 'Brain: ontology accepted');
    };
    const dismiss = async (dir: string) => {
      await fs.rm(path.join(dir, 'brain/ontology-proposal.json'));
      await write(
        dir,
        'brain/ontology.json',
        rec({
          offered: ['wiki/old.md'],
          dismissedAt: '2026-12-02T10:00:00.000Z',
        }),
      );
      await commit(dir, 'Brain: ontology dismissed');
    };

    it('one side accepted and the other dismissed: the module, no proposal, the record merged (server accepted)', async () => {
      await waiting();
      await accept(b);
      await dismiss(a);
      expect(await serverThenMerge()).toEqual({
        merged: true,
        rerun: [],
        notes: [],
      });
      expect(await read(a, 'ontology/acme.yaml')).toContain('module: acme');
      expect(await exists(a, 'brain/ontology-proposal.json')).toBe(false);
      const r = await json(a, 'brain/ontology.json');
      expect(r.dismissedAt).toBe('2026-12-02T10:00:00.000Z');
      // The accept started the lists afresh: the older generation's offered pages are not kept.
      expect(r.offered).toEqual([]);
      expect(r.backfill).toBe(true);
      expect(r.acceptedAt).toBe('2026-12-02T09:00:00.000Z');
      await expectCleanTree(a);
    });

    it('the same the other way round (server dismissed)', async () => {
      await waiting();
      await accept(a);
      await dismiss(b);
      await serverThenMerge();
      expect(await read(a, 'ontology/acme.yaml')).toContain('module: acme');
      expect(await exists(a, 'brain/ontology-proposal.json')).toBe(false);
      expect((await json(a, 'brain/ontology.json')).backfill).toBe(true);
      await expectCleanTree(a);
    });

    it('both sides hold a proposal: theirs', async () => {
      await write(a, 'brain/ontology-proposal.json', PROPOSAL('a'));
      await commit(a, 'Brain: ontology proposal');
      await write(b, 'brain/ontology-proposal.json', PROPOSAL('b'));
      await commit(b, 'Brain: ontology proposal');
      expect(await serverThenMerge()).toEqual({
        merged: true,
        rerun: [],
        notes: [],
      });
      expect(await read(a, 'brain/ontology-proposal.json')).toBe(PROPOSAL('b'));
      await expectCleanTree(a);
    });

    it('both sides changed the waiting proposal: theirs', async () => {
      await waiting();
      await write(a, 'brain/ontology-proposal.json', PROPOSAL('a'));
      await commit(a, 'Brain: ontology proposal');
      await write(b, 'brain/ontology-proposal.json', PROPOSAL('b'));
      await commit(b, 'Brain: ontology proposal');
      await serverThenMerge();
      expect(await read(a, 'brain/ontology-proposal.json')).toBe(PROPOSAL('b'));
      await expectCleanTree(a);
    });

    it('the keeper proposed again while a member accepted: the proposal stays beside the module', async () => {
      await waiting();
      await accept(a);
      await write(b, 'brain/ontology-proposal.json', PROPOSAL('again'));
      await commit(b, 'Brain: ontology proposal');
      await serverThenMerge();
      // Modify/delete takes the server's side. Acceptable: the module is kept, and the newer proposal only waits to
      // be reviewed again as additions to it (what it repeats is skipped on accept, or it is dismissed).
      expect(await read(a, 'brain/ontology-proposal.json')).toBe(
        PROPOSAL('again'),
      );
      expect(await read(a, 'ontology/acme.yaml')).toContain('module: acme');
      await expectCleanTree(a);
    });

    it("both sides accepted: the server's module", async () => {
      await waiting();
      const module = (t: string) =>
        `module: acme\nversion: 1\ntypes: { ${t}: { kind: page, description: A ${t}. } }\n`;
      await accept(a);
      await write(a, 'ontology/acme.yaml', module('vendor'));
      await commit(a, 'Brain: ontology accepted');
      await accept(b);
      await write(b, 'ontology/acme.yaml', module('service'));
      await commit(b, 'Brain: ontology accepted');
      await serverThenMerge();
      expect(await read(a, 'ontology/acme.yaml')).toBe(module('service'));
      await expectCleanTree(a);
    });
  });

  it('keeps the newest design of the live view, without a note', async () => {
    const FILE = 'brain/live-view.json';
    const design = (at: string) => {
      const step = (name: string) => ({
        name,
        about: '',
        parts: [{ service: `wiki/${name}.md`, routes: null }],
      });
      const steps = [step('Order'), step('Pay')];
      return `${JSON.stringify({ version: 1, at, steps, names: {}, knew: [] })}\n`;
    };
    await write(b, FILE, design('2026-12-31T12:00:00.000Z'));
    await commit(b, 'Brain: live view kept');
    await push(b);
    await write(a, FILE, design('2026-12-31T11:00:00.000Z'));
    await commit(a, 'Brain: live view kept');
    await fetch(a);
    const r = await mergeServer(git, a, 'origin/main', NOW);
    expect(await read(a, FILE)).toBe(design('2026-12-31T12:00:00.000Z'));
    expect(r).toMatchObject({ notes: [] });
  });

  describe('the suggestions for the project’s repositories', () => {
    const FILE = 'brain/project-relations.json';
    const entry = (repository: string) => ({
      repository,
      read: true,
      role: null,
      summary: { value: `About ${repository}.`, reason: 'Its README.' },
      needs: [],
      relations: [],
    });
    const file = (at: string, repositories: string[]) =>
      `${JSON.stringify(
        { format: 1, at, repositories: repositories.map(entry) },
        null,
        2,
      )}\n`;
    const T1 = '2026-11-01T10:00:00.000Z';
    const T2 = '2026-11-01T11:00:00.000Z';
    const shared = async () => {
      await write(b, FILE, file(T1, ['x', 'y', 'z']));
      await commit(b, 'Brain: project relations suggested');
      await push(b);
      await fetch(a);
      await git.run(a, ['merge', '-q', '--ff-only', 'origin/main']);
    };

    /** Commits with a committer time of its own (seconds since the epoch). */
    const commitAt = async (dir: string, message: string, secs: number) => {
      await git.run(dir, ['add', '-A']);
      await git.run(dir, ['commit', '-q', '-m', message], {
        env: { GIT_COMMITTER_DATE: `@${secs} +0000` },
      });
    };

    it('two passes: the side committed later wins whole, whatever time the file names', async () => {
      // A's pass names a later time, but B committed its pass later: B's wins.
      await write(a, FILE, file(T2, ['a']));
      await commitAt(a, 'Brain: project relations suggested', 1_700_000_000);
      await write(b, FILE, file(T1, ['b']));
      await commitAt(b, 'Brain: project relations suggested', 1_700_000_100);
      expect((await serverThenMerge()).merged).toBe(true);
      expect(await read(a, FILE)).toBe(file(T1, ['b']));
      await expectCleanTree(a);
    });

    it('a planted far-future time loses to the other side', async () => {
      await write(a, FILE, file('2999-01-01T00:00:00.000Z', ['a']));
      await commitAt(a, 'Brain: project relations suggested', 1_700_000_200);
      await write(b, FILE, file(T1, ['b']));
      await commitAt(b, 'Brain: project relations suggested', 1_700_000_100);
      await serverThenMerge();
      expect(await read(a, FILE)).toBe(file(T1, ['b']));
      await expectCleanTree(a);
    });

    it('one pass thinned on both sides keeps what both left; never conflict markers', async () => {
      await shared();
      await write(a, FILE, file(T1, ['y', 'z']));
      await commit(a, 'Brain: project relations dismissed');
      await write(b, FILE, file(T1, ['x', 'z']));
      await commit(b, 'Brain: project relations dismissed');
      await serverThenMerge();
      expect(await read(a, FILE)).toBe(file(T1, ['z']));
      await expectCleanTree(a);
    });

    it('used up on one side while the other dismissed one: removed', async () => {
      await shared();
      await fs.rm(path.join(a, FILE));
      await commit(a, 'Brain: project relations dismissed');
      await write(b, FILE, file(T1, ['x', 'y']));
      await commit(b, 'Brain: project relations dismissed');
      await serverThenMerge();
      await expect(read(a, FILE)).rejects.toThrow();
      await expectCleanTree(a);
    });
  });

  it('offers a page again whose ontology tags lost a clash, with no note', async () => {
    await write(
      a,
      'ontology/acme.yaml',
      'module: acme\nversion: 1\ntypes: {}\n',
    );
    const record = (offered: string[]) =>
      `${JSON.stringify({
        format: 1,
        lastProposalAt: null,
        pagesAtLastProposal: 0,
        dismissedAt: null,
        offered,
        unsure: [{ page: 'wiki/x.md', reason: 'Fits two kinds' }],
      })}\n`;
    await write(a, 'brain/ontology.json', record(['wiki/x.md', 'wiki/y.md']));
    await commit(a, 'Brain: ontology record');
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'two', 'three', 'four', 'five']).replace(
        'type: topic',
        'type: meeting',
      ),
    );
    await commit(a, 'Brain: ontology apply (1 page)');
    await write(
      b,
      'wiki/x.md',
      PAGE(['one', 'two', 'three', 'four', 'five']).replace(
        'type: topic',
        'type: decision',
      ),
    );
    await commit(b, 'Brain: capture sources/b.md');
    const r = await serverThenMerge();
    expect(r).toEqual({ merged: true, rerun: [], notes: [] });
    expect(await read(a, 'wiki/x.md')).toContain('type: decision');
    const merged = await json(a, 'brain/ontology.json');
    expect(merged.offered).toEqual(['wiki/y.md']);
    expect(merged.unsure).toEqual([]);
    expect(merged.backfill).toBe(true);
    await expectCleanTree(a);
  });

  it('leaves the record alone after a lost tag when the brain has no module of its own', async () => {
    const before = `${JSON.stringify({
      format: 1,
      lastProposalAt: null,
      pagesAtLastProposal: 0,
      dismissedAt: null,
      offered: ['wiki/x.md'],
      unsure: [],
    })}\n`;
    await write(a, 'brain/ontology.json', before);
    await write(
      a,
      'wiki/x.md',
      PAGE(['one', 'two', 'three', 'four', 'five']).replace(
        'type: topic',
        'type: meeting',
      ),
    );
    await commit(a, 'Brain: ontology apply (1 page)');
    await write(
      b,
      'wiki/x.md',
      PAGE(['one', 'two', 'three', 'four', 'five']).replace(
        'type: topic',
        'type: decision',
      ),
    );
    await commit(b, 'Brain: capture sources/b.md');
    await serverThenMerge();
    expect(await read(a, 'brain/ontology.json')).toBe(before);
    await expectCleanTree(a);
  });

  it('rebuilds index.md after taking the server side', async () => {
    await write(a, 'index.md', '# Acme brain\n\nA index\n');
    await commit(a, 'Brain: index');
    await write(b, 'index.md', '# Acme brain\n\nB index\n');
    await write(b, 'wiki/y.md', '---\ntype: topic\n---\n# Y\n');
    await commit(b, 'Brain: index');
    await serverThenMerge();
    const index = await read(a, 'index.md');
    expect(index).not.toContain('<<<<<<<');
    expect(index).toContain('wiki/y.md');
    await expectCleanTree(a);
  });

  it('reports nothing to merge when already up to date', async () => {
    await write(a, 'sources/a.md', 'A\n');
    await commit(a, 'Brain: add source a.md');
    await fetch(a);
    expect(await mergeServer(git, a, 'origin/main', NOW)).toEqual({
      merged: false,
      rerun: [],
      notes: [],
    });
  });

  it('fast-forwards when there is nothing local', async () => {
    await write(b, 'sources/b.md', 'B\n');
    await commit(b, 'Brain: add source b.md');
    const r = await serverThenMerge();
    expect(r).toEqual({ merged: true, rerun: [], notes: [] });
    expect(await read(a, 'sources/b.md')).toBe('B\n');
    await expectCleanTree(a);
  });

  it('merges a brain file whose merge base is no JSON: two merges crosswise', async () => {
    const state = (keys: string[]) =>
      `${JSON.stringify(
        {
          schemaVersion: 1,
          captured: Object.fromEntries(
            keys.map((k) => [
              k,
              { at: '2026-11-13T09:00:00.000Z', sessionId: null },
            ]),
          ),
        },
        null,
        2,
      )}\n`;
    const step = async (keys: string[], subject: string) => {
      await write(a, 'brain/state.json', state(keys));
      await commit(a, subject);
    };
    await git.run(a, ['checkout', '-q', '-b', 'x']);
    await step(['sources/x1.md'], 'Brain: capture sources/x1.md');
    await git.run(a, ['checkout', '-q', '-b', 'y', 'main']);
    await step(['sources/y1.md'], 'Brain: capture sources/y1.md');
    // each side merges the other and writes the two keys in its own order: the merge bases of what follows differ
    await git.run(a, ['merge', '-q', 'x']).catch(() => undefined);
    await step(['sources/y1.md', 'sources/x1.md'], MERGE_MESSAGE);
    await git.run(a, ['checkout', '-q', 'x']);
    await git.run(a, ['merge', '-q', 'y~1']).catch(() => undefined);
    await step(['sources/x1.md', 'sources/y1.md'], MERGE_MESSAGE);
    await step(
      ['sources/x1.md', 'sources/y1.md', 'sources/x2.md'],
      'Brain: capture sources/x2.md',
    );
    await git.run(a, ['checkout', '-q', 'y']);
    await step(
      ['sources/y1.md', 'sources/x1.md', 'sources/y2.md'],
      'Brain: capture sources/y2.md',
    );
    // the base git makes of the two merges holds conflict markers in state.json
    await mergeServer(git, a, 'x', NOW);
    const merged = await json(a, 'brain/state.json');
    expect(Object.keys(merged.captured as object).sort()).toEqual([
      'sources/x1.md',
      'sources/x2.md',
      'sources/y1.md',
      'sources/y2.md',
    ]);
    await expectCleanTree(a);
  });

  it('aborts the merge when a brain file cannot be read, leaving the tree clean', async () => {
    await write(
      a,
      'brain/state.json',
      '{"schemaVersion":1,"lastLintAt":"x"}\n',
    );
    await commit(a, 'Brain: lint');
    await write(b, 'brain/state.json', '{ not json\n');
    await commit(b, 'Brain: lint');
    const head = (await git.run(a, ['rev-parse', 'HEAD'])).trim();
    await expect(serverThenMerge()).rejects.toThrow();
    expect((await git.run(a, ['rev-parse', 'HEAD'])).trim()).toBe(head);
    await expectCleanTree(a);
    await expect(
      git.run(a, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']),
    ).rejects.toThrow();
  });
});
