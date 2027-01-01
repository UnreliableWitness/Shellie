import { PrivateMessageError } from '../telemetry/privateMessage';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Brain } from '../../shared/brain';
import type { DreamEvidence, DreamResult } from '../../shared/dreams';
import { readConflicts } from '../brain/conflicts';
import { renderSource } from '../brain/sourceFile';
import { acquireLock, readState, releaseLock } from '../brain/state';
import { GitClient } from '../services/GitClient';
import {
  brainDream,
  makeBrain,
  type BrainConflictSpec,
  type BrainPageSpec,
} from '../test-helpers/brainDream';
import { commitLink, git } from '../test-helpers/gitRepo';
import { addToBrain, TO_BRAIN } from './toBrain';

const DREAM_ID = '2026-12-02-1';
const BRANCH = `dream/${DREAM_ID}`;
const NOTE = `sources/2026-12-02-dream-portal-${DREAM_ID}.md`;
const NOW = Date.parse('2026-12-02T09:30:00.000Z');

let root: string;
let brainDir: string;
let dreamDir: string;
let brain: Brain | undefined;
let afterCommit: ReturnType<typeof vi.fn<(id: string) => void>>;

const you = (quote: string, label = 'Billing rounding'): DreamEvidence => ({
  taskId: 't1',
  label,
  date: '2026-12-01',
  quote,
  who: 'you',
});
const agent = (quote: string): DreamEvidence => ({
  taskId: 't1',
  label: 'Billing rounding',
  date: '2026-12-01',
  quote,
  who: 'agent',
});
const merged = (sha: string, subject: string): DreamEvidence => ({
  taskId: 't2',
  label: 'Invoice export',
  date: '2026-12-01',
  quote: '',
  who: 'commit',
  commit: { sha, subject },
});

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'dream-tobrain-')));
  brainDir = path.join(root, 'brain');
  dreamDir = path.join(root, 'dreams', 'r1', DREAM_ID);
  brain = {
    id: 'b1',
    name: 'Acme',
    connectionId: 'c1',
    project: 'Acme',
    path: brainDir,
  } as Brain;
  afterCommit = vi.fn<(id: string) => void>();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

async function result(
  pages: BrainPageSpec[],
  conflicts: BrainConflictSpec[] = [],
): Promise<DreamResult> {
  const { part, proposals } = await brainDream({
    brainDir,
    dreamDir,
    branch: BRANCH,
    note: NOTE,
    pages,
    conflicts,
  });
  return {
    id: DREAM_ID,
    repoId: 'r1',
    branch: BRANCH,
    baseSha: 'a'.repeat(40),
    worktreePath: path.join(dreamDir, 'wt'),
    dataDir: path.join(dreamDir, 'data'),
    at: '2026-12-02T03:00:00.000Z',
    model: 'zai/glm-5',
    tokens: 10,
    sessions: 1,
    proposals,
    reverted: [],
    removedByCheck: 0,
    brain: part,
    repoDone: null,
  };
}

const deps = (g: GitClient = new GitClient()) => ({
  git: g,
  brains: { get: (id: string) => (id === brain?.id ? brain : undefined) },
  now: () => NOW,
  afterCommit,
});

const subjects = (n: number) =>
  git(brainDir, 'log', `-${n}`, '--format=%s').trim().split('\n');
const changedIn = (ref: string) =>
  git(brainDir, 'show', '--name-only', '--format=', ref)
    .trim()
    .split('\n')
    .sort();
const status = () => git(brainDir, 'status', '--porcelain');
const read = (rel: string) =>
  readFileSync(path.join(brainDir, ...rel.split('/')), 'utf8');

describe('addToBrain', () => {
  it('adds kept pages, the note and the log line in one dream commit', async () => {
    await makeBrain(brainDir);
    const before = git(brainDir, 'rev-parse', 'HEAD').trim();
    const r = await result([
      { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
      { id: 'p2', title: 'Exports', file: 'wiki/exports.md', text: 'E\n' },
    ]);
    const out = await addToBrain(deps(), r, 'Portal');
    expect(out).toEqual({ added: ['p1', 'p2'], skipped: [] });
    expect(subjects(1)).toEqual([`Brain: dream: Portal ${DREAM_ID}`]);
    expect(git(brainDir, 'rev-parse', 'HEAD~1').trim()).toBe(before);
    expect(changedIn('HEAD')).toEqual(
      [
        'brain/state.json',
        'index.md',
        'log.md',
        NOTE,
        'wiki/billing.md',
        'wiki/exports.md',
      ].sort(),
    );
    expect(read('log.md')).toContain(
      '## [2026-12-02] dream | 2 pages from a dream of Portal',
    );
    expect(read('index.md')).toContain('billing');
    expect(status()).toBe('');
    expect(afterCommit).toHaveBeenCalledWith('b1');
  });

  it('commits a hand edit first as an outside edit', async () => {
    await makeBrain(brainDir);
    const r = await result([
      { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
    ]);
    writeFileSync(path.join(brainDir, 'wiki', 'hand.md'), 'by hand\n');
    await addToBrain(deps(), r, 'Portal');
    expect(subjects(2)).toEqual([
      `Brain: dream: Portal ${DREAM_ID}`,
      'Edited outside a capture',
    ]);
    expect(changedIn('HEAD~1')).toContain('wiki/hand.md');
    expect(changedIn('HEAD')).not.toContain('wiki/hand.md');
    expect(status()).toBe('');
  });

  it('skips a proposal whose page changed since and adds the rest', async () => {
    await makeBrain(brainDir, { 'wiki/billing.md': 'Rounded per invoice\n' });
    const r = await result([
      {
        id: 'p1',
        kind: 'fix-page',
        title: 'Billing',
        file: 'wiki/billing.md',
        text: 'Rounded per line\n',
      },
      { id: 'p2', title: 'Exports', file: 'wiki/exports.md', text: 'E\n' },
    ]);
    // A capture changed the page during the night.
    writeFileSync(
      path.join(brainDir, 'wiki', 'billing.md'),
      'Rounded per order\n',
    );
    git(brainDir, 'commit', '-q', '-am', 'Brain: capture x');
    const out = await addToBrain(deps(), r, 'Portal');
    expect(out).toEqual({ added: ['p2'], skipped: ['p1'] });
    expect(read('wiki/billing.md')).toBe('Rounded per order\n');
    expect(read('wiki/exports.md')).toBe('E\n');
    expect(read('log.md')).toContain(
      '## [2026-12-02] dream | 1 pages from a dream of Portal',
    );
    expect(existsSync(path.join(brainDir, '.git', 'CHERRY_PICK_HEAD'))).toBe(
      false,
    );
    expect(status()).toBe('');
  });

  it('leaves the brain as it was when git fails mid-way', async () => {
    await makeBrain(brainDir, { 'wiki/billing.md': 'Old\n' });
    const r = await result(
      [
        {
          id: 'p1',
          kind: 'fix-page',
          title: 'Billing',
          file: 'wiki/billing.md',
          text: 'New\n',
        },
        { id: 'p2', title: 'Exports', file: 'wiki/exports.md', text: 'E\n' },
      ],
      [
        {
          id: 'p3',
          title: 'Go-live',
          conflict: {
            page: 'wiki/billing.md',
            question: 'Per line or per invoice?',
            claims: {
              a: {
                page: 'wiki/billing.md',
                quote: 'Old',
                source: null,
                date: null,
              },
              b: {
                page: 'wiki/billing.md',
                quote: 'New',
                source: null,
                date: null,
              },
            },
            suggestion: null,
          },
        },
      ],
    );
    // An untracked source someone is adding stays where it is.
    writeFileSync(path.join(brainDir, 'sources', 'draft.md'), 'draft\n');
    const head = git(brainDir, 'rev-parse', 'HEAD').trim();
    const was = status();
    const g = new GitClient();
    const real = g.run.bind(g);
    g.run = (cwd, args, o) =>
      args.includes('commit') &&
      args.some((a) => a.startsWith('Brain: dream: Portal'))
        ? Promise.reject(new Error('index.lock exists'))
        : real(cwd, args, o);
    await expect(addToBrain(deps(g), r, 'Portal')).rejects.toThrow(
      TO_BRAIN.failed,
    );
    expect(git(brainDir, 'rev-parse', 'HEAD').trim()).toBe(head);
    expect(status()).toBe(was);
    expect(read('wiki/billing.md')).toBe('Old\n');
    expect(existsSync(path.join(brainDir, ...NOTE.split('/')))).toBe(false);
    expect(existsSync(path.join(brainDir, 'wiki', 'exports.md'))).toBe(false);
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it('never moves HEAD before the one dream commit', async () => {
    await makeBrain(brainDir);
    const r = await result([
      { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
      { id: 'p2', title: 'Exports', file: 'wiki/exports.md', text: 'E\n' },
    ]);
    const before = git(brainDir, 'rev-parse', 'HEAD').trim();
    const g = new GitClient();
    const real = g.run.bind(g);
    const seen: string[] = [];
    g.run = async (cwd, args, o) => {
      const out = await real(cwd, args, o);
      // What a shared brain's send would read at any moment of the add, until the dream commit.
      if (!args.includes('commit'))
        seen.push(git(brainDir, 'rev-parse', 'HEAD').trim());
      return out;
    };
    await addToBrain(deps(g), r, 'Portal');
    expect(seen.length).toBeGreaterThan(4);
    expect(new Set(seen)).toEqual(new Set([before]));
    expect(git(brainDir, 'rev-parse', 'HEAD~1').trim()).toBe(before);
  });

  it('leaves the brain as it was when git fails between two pages, after an outside edit', async () => {
    await makeBrain(brainDir);
    const r = await result([
      { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
      { id: 'p2', title: 'Exports', file: 'wiki/exports.md', text: 'E\n' },
    ]);
    writeFileSync(path.join(brainDir, 'wiki', 'hand.md'), 'by hand\n');
    const g = new GitClient();
    const real = g.run.bind(g);
    let applied = 0;
    g.run = (cwd, args, o) => {
      if (
        args.includes('apply') &&
        !args.includes('--check') &&
        ++applied === 2
      )
        return Promise.reject(new Error('disk full'));
      return real(cwd, args, o);
    };
    await expect(addToBrain(deps(g), r, 'Portal')).rejects.toThrow(
      TO_BRAIN.failed,
    );
    // The hand edit stays committed as an outside edit; nothing of the dream is left.
    expect(subjects(1)).toEqual(['Edited outside a capture']);
    expect(status()).toBe('');
    expect(existsSync(path.join(brainDir, 'wiki', 'billing.md'))).toBe(false);
    expect(existsSync(path.join(brainDir, 'wiki', 'exports.md'))).toBe(false);
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it('counts a page the brain has already as added', async () => {
    await makeBrain(brainDir);
    const r = await result([
      { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
    ]);
    // An earlier add whose record was not saved.
    writeFileSync(path.join(brainDir, 'wiki', 'billing.md'), 'B\n');
    git(brainDir, 'add', '--', 'wiki/billing.md');
    git(brainDir, 'commit', '-q', '-m', `Brain: dream: Portal ${DREAM_ID}`);
    expect(await addToBrain(deps(), r, 'Portal')).toEqual({
      added: ['p1'],
      skipped: [],
    });
    expect(status()).toBe('');
  });

  it('refuses while a job holds the brain lock', async () => {
    await makeBrain(brainDir);
    const r = await result([
      { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
    ]);
    const head = git(brainDir, 'rev-parse', 'HEAD').trim();
    expect(await acquireLock(brainDir)).toBe(true);
    try {
      await expect(addToBrain(deps(), r, 'Portal')).rejects.toThrow(
        'The brain is busy; try again in a moment',
      );
    } finally {
      await releaseLock(brainDir);
    }
    expect(git(brainDir, 'rev-parse', 'HEAD').trim()).toBe(head);
  });

  it('refuses when the brain is gone or archived', async () => {
    await makeBrain(brainDir);
    const r = await result([
      { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
    ]);
    brain = { ...brain!, archived: true };
    await expect(addToBrain(deps(), r, 'Portal')).rejects.toThrow(
      'The brain is not there any more',
    );
    brain = undefined;
    await expect(addToBrain(deps(), r, 'Portal')).rejects.toThrow(
      'The brain is not there any more',
    );
  });

  it('raises a kept conflict as scope-change when the page cites a sow', async () => {
    const sow = renderSource(
      {
        title: 'SOW',
        source_url: 'sow.pdf',
        ingested_at: '2026-10-01T00:00:00.000Z',
        content_type: 'sow',
        sha256: 'x',
      },
      'Go-live is 12 January\n',
    );
    await makeBrain(brainDir, {
      'sources/2026-10-01-sow.md': sow,
      'wiki/plan.md':
        '---\ntitle: Plan\nsources: [sources/2026-10-01-sow.md]\n---\n\nGo-live is 12 January\n',
      'wiki/notes.md': '---\ntitle: Notes\nsources: []\n---\n\nX\n',
    });
    const claim = (page: string, quote: string) => ({
      page,
      quote,
      source: null,
      date: null,
    });
    const r = await result(
      [],
      [
        {
          id: 'p1',
          title: 'Go-live moved',
          evidence: [you('we go live in February now')],
          conflict: {
            page: 'wiki/plan.md',
            question: 'When does Acme go live?',
            claims: {
              a: claim('wiki/plan.md', 'Go-live is 12 January'),
              b: claim('wiki/plan.md', 'Go-live in February'),
            },
            suggestion: { pick: 'b', reason: 'newer' },
          },
        },
        {
          id: 'p2',
          title: 'Notes disagree',
          evidence: [you('it is Y')],
          conflict: {
            page: 'wiki/notes.md',
            question: 'X or Y?',
            claims: {
              a: claim('wiki/notes.md', 'X'),
              b: claim('wiki/notes.md', 'Y'),
            },
            suggestion: null,
          },
        },
      ],
    );
    const out = await addToBrain(deps(), r, 'Portal');
    expect(out).toEqual({ added: ['p1', 'p2'], skipped: [] });
    const file = await readConflicts(brainDir);
    const raised = (id: string) =>
      file.conflicts[`dream-r1-${DREAM_ID}-${id}`]?.raised?.finding;
    expect(raised('p1')).toMatchObject({
      kind: 'scope-change',
      page: 'wiki/plan.md',
      detail: 'When does Acme go live?',
      conflict: {
        id: `dream-r1-${DREAM_ID}-p1`,
        question: 'When does Acme go live?',
        suggestion: { pick: 'b', reason: 'newer' },
        reopens: null,
      },
    });
    expect(raised('p2')).toMatchObject({ kind: 'contradiction' });
    expect(changedIn('HEAD')).toContain('brain/conflicts.json');
    expect(subjects(1)).toEqual([`Brain: dream: Portal ${DREAM_ID}`]);
    expect(read('log.md')).toContain(
      '## [2026-12-02] dream | 0 pages from a dream of Portal',
    );
    expect(status()).toBe('');
  });

  it('names claim b’s source by its task, not its id', async () => {
    await makeBrain(brainDir, {
      'wiki/notes.md': '---\ntitle: Notes\nsources: []\n---\n\nX\n',
    });
    const sha = 'abcdef1234567890abcdef1234567890abcdef12';
    const conflict = (source: string | null) => ({
      page: 'wiki/notes.md',
      question: 'X or Y?',
      claims: {
        a: { page: 'wiki/notes.md', quote: 'X', source: null, date: null },
        b: { page: 'src/notes.ts', quote: 'Y', source, date: null },
      },
      suggestion: null,
    });
    const r = await result(
      [],
      [
        {
          id: 'p1',
          title: 'By task',
          evidence: [you('it is Y')],
          conflict: conflict('t1'),
        },
        {
          id: 'p2',
          title: 'By commit',
          evidence: [merged(sha, 'Y now')],
          conflict: conflict(sha.slice(0, 7)),
        },
        {
          id: 'p3',
          title: 'Other commit',
          evidence: [you('it is Y')],
          conflict: conflict('1234567'),
        },
        {
          id: 'p4',
          title: 'A source',
          evidence: [you('it is Y')],
          conflict: conflict('sources/x.md'),
        },
      ],
    );
    await addToBrain(deps(), r, 'Portal');
    const file = await readConflicts(brainDir);
    const source = (id: string) =>
      (
        file.conflicts[`dream-r1-${DREAM_ID}-${id}`]?.raised?.finding
          .conflict as { claims: { b: { source: string | null } } } | undefined
      )?.claims.b.source;
    expect(source('p1')).toBe('Billing rounding');
    expect(source('p2')).toBe('Invoice export');
    expect(source('p3')).toBe('a merged change');
    expect(source('p4')).toBe('sources/x.md');
  });

  it('the note holds quotes and commit subjects but no diff', async () => {
    await makeBrain(brainDir);
    const sha = 'abcdef1234567890abcdef1234567890abcdef12';
    const r = await result([
      {
        id: 'p1',
        title: 'Invoices are rounded per line',
        file: 'wiki/billing.md',
        text: 'PAGE-BODY-LINE\n',
        evidence: [
          you('round each line\nnot the total'),
          agent('AGENT-SAID-THIS'),
          merged(sha, 'Round invoice lines'),
          {
            ...you('a quote with a commit'),
            commit: { sha: '1234567'.padEnd(40, '0'), subject: 'Both said' },
          },
        ],
      },
    ]);
    await addToBrain(deps(), r, 'Portal');
    const note = read(NOTE);
    expect(note).toContain('content_type: dream');
    expect(note).toContain(`source_url: shellie:dream/r1/${DREAM_ID}`);
    expect(note).toContain('ingested_at: 2026-12-02T09:30:00.000Z');
    expect(note).toMatch(/sha256: [0-9a-f]{64}/);
    expect(note).toContain('## Invoices are rounded per line');
    expect(note).toContain(
      '> round each line\n> not the total\n>\n> — you, in Billing rounding',
    );
    expect(note).toContain('- abcdef1 Round invoice lines (Invoice export)');
    expect(note).toContain('- 1234567 Both said (Billing rounding)');
    expect(note).not.toContain('AGENT-SAID-THIS');
    expect(note).not.toContain('PAGE-BODY-LINE');
    expect(note).not.toContain('Why Invoices');
  });

  it("refuses the whole add when a page proposal reaches one of Shellie's pages, by path or by type", async () => {
    const repo = '---\ntitle: API\ntype: shellieRepository\n---\nThe API.\n';
    for (const [seed, file] of [
      [{}, 'wiki/shellie-repo-api.md'],
      [{ 'wiki/component-api.md': repo }, 'wiki/component-api.md'],
    ] as const) {
      rmSync(root, { recursive: true, force: true });
      await makeBrain(brainDir, seed);
      const head = git(brainDir, 'rev-parse', 'HEAD').trim();
      const r = await result([
        { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
        { id: 'p2', title: 'API', file, text: 'Changed by a dream\n' },
      ]);
      await expect(addToBrain(deps(), r, 'Portal')).rejects.toThrow(
        "This page is Shellie's own.",
      );
      expect(git(brainDir, 'rev-parse', 'HEAD').trim()).toBe(head);
      expect(status()).toBe('');
      expect(existsSync(path.join(brainDir, 'wiki', 'billing.md'))).toBe(false);
    }
  });

  it('refuses the whole add when a page proposal changes or adds a way of working, never for a page that only has such a name', async () => {
    const way = '---\ntitle: Ask\ntype: shellieWay\n---\nAsk.\n';
    for (const [seed, file, text] of [
      [{ 'wiki/way-ask.md': way }, 'wiki/way-ask.md', 'Changed by a dream\n'],
      [{}, 'wiki/way-new.md', way],
    ] as const) {
      rmSync(root, { recursive: true, force: true });
      await makeBrain(brainDir, seed);
      const head = git(brainDir, 'rev-parse', 'HEAD').trim();
      const r = await result([{ id: 'p1', title: 'Ask', file, text }]);
      await expect(addToBrain(deps(), r, 'Portal')).rejects.toThrow(
        'Ways of working are changed on the Ways of working tab.',
      );
      expect(git(brainDir, 'rev-parse', 'HEAD').trim()).toBe(head);
      expect(status()).toBe('');
    }
    rmSync(root, { recursive: true, force: true });
    await makeBrain(brainDir);
    const file = 'wiki/way-of-working.md';
    const r = await result([{ id: 'p1', title: 'Ours', file, text: 'O\n' }]);
    await addToBrain(deps(), r, 'Portal');
    expect(existsSync(path.join(brainDir, file))).toBe(true);
  });

  it('refuses the whole add when a page has the name of a file that tells an agent what to do', async () => {
    await makeBrain(brainDir);
    const head = git(brainDir, 'rev-parse', 'HEAD').trim();
    const r = await result([
      { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
      { id: 'p2', title: 'Claude', file: 'wiki/a/Claude.md', text: 'C\n' },
    ]);
    await expect(addToBrain(deps(), r, 'Portal')).rejects.toThrow(
      'A page cannot be named claude, agents or context',
    );
    expect(git(brainDir, 'rev-parse', 'HEAD').trim()).toBe(head);
    expect(status()).toBe('');
  });

  it('refuses the whole add when a page proposal changes a link, or a page that is one in the brain by now', async () => {
    for (const when of ['before', 'since']) {
      rmSync(root, { recursive: true, force: true });
      await makeBrain(brainDir);
      git(brainDir, 'config', 'core.symlinks', 'false');
      if (when === 'before')
        commitLink(brainDir, 'wiki/linked.md', 'billing.md');
      const r = await result([
        { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
        { id: 'p2', title: 'Linked', file: 'wiki/linked.md', text: 'x.md' },
      ]);
      if (when === 'since')
        commitLink(brainDir, 'wiki/linked.md', 'billing.md');
      const e: unknown = await addToBrain(deps(), r, 'Portal').catch(
        (x: unknown) => x,
      );
      expect(e).toBeInstanceOf(PrivateMessageError);
      expect(e).toMatchObject({
        message:
          '“Linked” changes a link, and a dream may not change a link. Drop it, then try again.',
        publicMessage: expect.not.stringContaining('Linked') as string,
      });
      // A person's own edits go in first; nothing of the dream does.
      expect(git(brainDir, 'log', '--format=%s')).not.toContain('dream:');
      expect(existsSync(path.join(brainDir, 'wiki', 'billing.md'))).toBe(false);
    }
  });

  it('refuses the whole add when the note holds a secret', async () => {
    await makeBrain(brainDir);
    const head = git(brainDir, 'rev-parse', 'HEAD').trim();
    const r = await result([
      {
        id: 'p1',
        title: 'Billing',
        file: 'wiki/billing.md',
        text: 'B\n',
        evidence: [you('the key is AKIAABCDEFGHIJKLMNOP')],
      },
    ]);
    await expect(addToBrain(deps(), r, 'Portal')).rejects.toThrow(
      'The dream note holds a secret',
    );
    expect(git(brainDir, 'rev-parse', 'HEAD').trim()).toBe(head);
    expect(status()).toBe('');
  });

  it('refuses the whole add when a conflict holds a secret', async () => {
    await makeBrain(brainDir, {
      'wiki/notes.md': '---\ntitle: Notes\nsources: []\n---\n\nX\n',
    });
    const head = git(brainDir, 'rev-parse', 'HEAD').trim();
    const claim = (quote: string) => ({
      page: 'wiki/notes.md',
      quote,
      source: null,
      date: null,
    });
    const r = await result(
      [],
      [
        {
          id: 'p1',
          title: 'Notes disagree',
          evidence: [you('it is Y')],
          conflict: {
            page: 'wiki/notes.md',
            question: 'X or Y?',
            claims: {
              a: claim('X'),
              b: claim('the key is AKIAABCDEFGHIJKLMNOP'),
            },
            suggestion: null,
          },
        },
      ],
    );
    await expect(addToBrain(deps(), r, 'Portal')).rejects.toThrow(
      TO_BRAIN.secret,
    );
    expect(git(brainDir, 'rev-parse', 'HEAD').trim()).toBe(head);
    expect(existsSync(path.join(brainDir, 'brain', 'conflicts.json'))).toBe(
      false,
    );
  });

  it('records the note as captured', async () => {
    await makeBrain(brainDir);
    const r = await result([
      { id: 'p1', title: 'Billing', file: 'wiki/billing.md', text: 'B\n' },
    ]);
    await addToBrain(deps(), r, 'Portal');
    const { state } = await readState(brainDir);
    expect(state?.captured[NOTE]).toEqual({
      at: '2026-12-02T09:30:00.000Z',
      sessionId: null,
    });
  });
});
