import { describe, expect, it } from 'vitest';
import type { BrainBook, BrainState } from '../../../shared/brain';
import type { Members, SharedFacts } from '../../../shared/brainShare';
import {
  PageLinksFileSchema,
  type PageLinksFile,
} from '../../../shared/pageLinks';
import type { ConflictsFile } from '../conflicts';
import {
  mergeBook,
  mergeConflicts,
  mergeKeyedMap,
  mergeLog,
  mergeMailDecisions,
  mergeMembers,
  mergePageLinks,
  mergeShared,
  mergeState,
} from './jsonMerge';

const state = (o: Partial<BrainState> = {}): BrainState => ({
  schemaVersion: 1,
  lastSyncCommit: null,
  lastLintAt: null,
  captured: {},
  findings: [],
  ...o,
});

describe('mergeLog', () => {
  const head = '# Log\n\n';
  it('keeps both sides new entries, newest first, without duplicates', () => {
    const ours = `${head}- 2026-11-03T10:00:00.000Z ours\n- 2026-11-01T10:00:00.000Z old\n`;
    const theirs = `${head}- 2026-11-04T10:00:00.000Z theirs\n- 2026-11-01T10:00:00.000Z old\n`;
    expect(mergeLog(ours, theirs)).toBe(
      `${head}- 2026-11-04T10:00:00.000Z theirs\n- 2026-11-03T10:00:00.000Z ours\n- 2026-11-01T10:00:00.000Z old\n`,
    );
  });
  it('merges ## blocks with their body lines', () => {
    const ours = '# Log\n\n## 2026-11-02 a\nbody a\n';
    const theirs = '# Log\n\n## 2026-11-03 b\nbody b\n';
    expect(mergeLog(ours, theirs)).toBe(
      '# Log\n\n## 2026-11-03 b\nbody b\n## 2026-11-02 a\nbody a\n',
    );
  });
  it('without dates keeps ours first, then theirs only', () => {
    const ours = '# Log\n\n- x\n- y\n';
    const theirs = '# Log\n\n- z\n- y\n';
    expect(mergeLog(ours, theirs)).toBe('# Log\n\n- x\n- y\n- z\n');
  });
});

describe('mergeState', () => {
  const never = () => false;
  it('keeps the later capture of a source', () => {
    const a = state({ captured: { s: { at: '2026-11-01', sessionId: 'a' } } });
    const b = state({
      captured: {
        s: { at: '2026-11-02', sessionId: 'b' },
        t: { at: '2026-11-01', sessionId: null },
      },
    });
    const m = mergeState(null, a, b, never);
    expect(m.captured.s.sessionId).toBe('b');
    expect(Object.keys(m.captured).sort()).toEqual(['s', 't']);
    expect(mergeState(null, b, a, never).captured.s.sessionId).toBe('b');
  });
  it('takes findings and lastLintAt from the later lint', () => {
    const f = (page: string) => ({
      kind: 'stale' as const,
      page,
      detail: '',
      at: '',
    });
    const a = state({ lastLintAt: '2026-11-02', findings: [f('a')] });
    const b = state({ lastLintAt: '2026-11-03', findings: [f('b')] });
    const m = mergeState(null, a, b, never);
    expect(m.lastLintAt).toBe('2026-11-03');
    expect(m.findings[0].page).toBe('b');
    expect(mergeState(null, b, a, never).findings[0].page).toBe('b');
  });
  it('takes the descendant commit, else the base one', () => {
    const a = state({ lastSyncCommit: 'A' });
    const b = state({ lastSyncCommit: 'B' });
    const base = state({ lastSyncCommit: 'BASE' });
    expect(
      mergeState(base, a, b, (x, y) => x === 'A' && y === 'B').lastSyncCommit,
    ).toBe('B');
    expect(
      mergeState(base, a, b, (x, y) => x === 'B' && y === 'A').lastSyncCommit,
    ).toBe('A');
    expect(mergeState(base, a, b, never).lastSyncCommit).toBe('BASE');
    expect(mergeState(null, a, b, never).lastSyncCommit).toBeNull();
  });
});

describe('mergeConflicts', () => {
  const decision = {
    question: 'q',
    choice: 'keep',
    text: null,
  } as unknown as NonNullable<
    ConflictsFile['conflicts'][string]['settled']
  >['decision'];
  const settled = {
    at: '2026-11-02',
    status: 'done' as const,
    decision,
    page: null,
    error: null,
  };
  it('settled on one side and parked on the other ends settled', () => {
    const ours: ConflictsFile = {
      version: 1,
      conflicts: { c1: { settled } },
    };
    const theirs: ConflictsFile = {
      version: 1,
      conflicts: { c1: { parked: { question: 'q', at: '2026-11-01' } } },
    };
    for (const m of [
      mergeConflicts(ours, theirs),
      mergeConflicts(theirs, ours),
    ]) {
      expect(m.conflicts.c1.settled).toEqual(settled);
      expect(m.conflicts.c1.parked).toBeUndefined();
    }
  });
  it('parked beats open, later answer wins, ids are unioned', () => {
    const ours: ConflictsFile = {
      version: 1,
      conflicts: {
        c1: { answered: { path: 'a', text: 'old', at: '2026-11-01' } },
        c2: { parked: { question: 'q', at: '2026-11-01' } },
      },
    };
    const theirs: ConflictsFile = {
      version: 1,
      conflicts: {
        c1: {
          parked: { question: 'q2', at: '2026-11-02' },
          answered: { path: 'b', text: 'new', at: '2026-11-02' },
        },
      },
    };
    const m = mergeConflicts(ours, theirs);
    expect(m.conflicts.c1.parked?.question).toBe('q2');
    expect(m.conflicts.c1.answered?.text).toBe('new');
    expect(m.conflicts.c2.parked).toBeDefined();
  });
});

describe('mergeKeyedMap', () => {
  it('unions and lets the later at win', () => {
    const m = mergeKeyedMap(
      { a: { at: '2026-11-02', v: 1 }, b: { at: '1', v: 1 } },
      { a: { at: '2026-11-01', v: 2 }, c: { at: '1', v: 3 } },
    );
    expect(m.a.v).toBe(1);
    expect(Object.keys(m).sort()).toEqual(['a', 'b', 'c']);
  });
  it('theirs wins without at', () => {
    expect(
      mergeKeyedMap<{ at?: string; v: number }>(
        { a: { v: 1 } },
        { a: { v: 2 } },
      ).a,
    ).toEqual({ v: 2 });
  });
});

describe('mergeBook', () => {
  it('keeps theirs order and appends pages and chapters only in ours', () => {
    const ch = (title: string, pages: string[]) => ({
      title,
      summary: '',
      intro: '',
      pages,
    });
    const ours: BrainBook = {
      chapters: [ch('B', ['b1', 'b2']), ch('A', ['a1', 'a9']), ch('C', ['c1'])],
    };
    const theirs: BrainBook = {
      chapters: [ch('A', ['a2', 'a1']), ch('B', ['b1'])],
    };
    const m = mergeBook(ours, theirs);
    expect(m.chapters.map((c) => [c.title, c.pages])).toEqual([
      ['A', ['a2', 'a1', 'a9']],
      ['B', ['b1', 'b2']],
      ['C', ['c1']],
    ]);
  });
});

describe('mergeShared', () => {
  const facts = (at: string, n: number, wikiAt: string): SharedFacts => ({
    format: 1,
    wiki: null,
    lastRefreshAt: null,
    lastDigestAt: null,
    templatesVersion: n,
    updatedAt: {
      wiki: wikiAt,
      lastRefreshAt: at,
      lastDigestAt: at,
      templatesVersion: at,
    },
  });
  it('per field the later updatedAt wins', () => {
    const ours = { ...facts('2026-11-02', 5, '1'), lastDigestAt: 'ours' };
    const m = mergeShared(ours, facts('2026-11-01', 5, '2'));
    expect(m.lastDigestAt).toBe('ours');
    expect(m.updatedAt.lastDigestAt).toBe('2026-11-02');
    expect(m.updatedAt.wiki).toBe('2');
  });
  it('keeps the higher skills version whatever its updatedAt', () => {
    expect(
      mergeShared(facts('2026-11-02', 5, '1'), facts('2026-11-01', 9, '2'))
        .templatesVersion,
    ).toBe(9);
    const m = mergeShared(
      facts('2026-11-01', 9, '1'),
      facts('2026-11-02', 5, '2'),
    );
    expect(m.templatesVersion).toBe(9);
    expect(m.updatedAt.templatesVersion).toBe('2026-11-01');
  });
});

describe('mergeMembers', () => {
  it('drops a member one side took out (they left), while the other side added someone', () => {
    const m = (ids: string[]): Members => ({
      format: 1,
      members: ids.map((id) => ({
        installId: id,
        name: id,
        joinedAt: '2026-11-01',
      })),
    });
    expect(
      mergeMembers(m(['k']), m(['k', 'b', 'c']), m(['k', 'b'])).members.map(
        (x) => x.installId,
      ),
    ).toEqual(['k', 'c']);
    const again: Members = {
      format: 1,
      members: [{ installId: 'b', name: 'b', joinedAt: '2026-11-09' }],
    };
    expect(
      mergeMembers(m(['k']), again, m(['k', 'b'])).members.map(
        (x) => x.installId,
      ),
    ).toEqual(['b']);
  });

  it('unions by installId and keeps the earlier joinedAt', () => {
    const m = (list: Members['members']): Members => ({
      format: 1,
      members: list,
    });
    const r = mergeMembers(
      m([{ installId: 'a', name: 'A', joinedAt: '2026-11-02' }]),
      m([
        { installId: 'a', name: 'A2', joinedAt: '2026-11-01' },
        { installId: 'b', name: 'B', joinedAt: '2026-11-03' },
      ]),
    );
    expect(r.members).toEqual([
      { installId: 'a', name: 'A2', joinedAt: '2026-11-01' },
      { installId: 'b', name: 'B', joinedAt: '2026-11-03' },
    ]);
  });
});

describe('mergePageLinks', () => {
  const file = (o: Partial<PageLinksFile> = {}): PageLinksFile =>
    PageLinksFileSchema.parse(o);
  const why = (reason: string, at = '2026-12-01') => ({
    reason,
    quote: null,
    at,
    pass: null,
  });

  it('unions reasons, removals and answered pages; the later reason wins', () => {
    const ours = file({
      reasons: { p: { a: why('old', '2026-12-01') } },
      removed: { q: ['a'] },
      answered: ['p'],
    });
    const theirs = file({
      reasons: { p: { a: why('new', '2026-12-02'), b: why('b') } },
      removed: { q: ['b'] },
      answered: ['r'],
    });
    const m = mergePageLinks(ours, theirs, null);
    expect(m.reasons.p.a.reason).toBe('new');
    expect(Object.keys(m.reasons.p)).toEqual(['a', 'b']);
    expect(m.removed.q.sort()).toEqual(['a', 'b']);
    expect(m.answered.sort()).toEqual(['p', 'r']);
  });

  it('drops an unsure question the other side linked or took back', () => {
    const q = (page: string, repository: string) => ({
      page,
      repository,
      reason: '?',
    });
    const ours = file({ unsure: [q('p', 'a'), q('p', 'b'), q('p', 'c')] });
    const theirs = file({
      reasons: { p: { a: why('You said so') } },
      removed: { p: ['b'] },
      unsure: [q('p', 'c'), q('p', 'd')],
    });
    const m = mergePageLinks(ours, theirs, null);
    expect(m.unsure.map((u) => u.repository).sort()).toEqual(['c', 'd']);
  });

  it('keeps a reason one side took out (an Undo) out', () => {
    const base = file({ reasons: { p: { a: why('x') } } });
    const ours = file();
    const theirs = file({ reasons: { p: { a: why('x') } } });
    expect(mergePageLinks(ours, theirs, base).reasons).toEqual({});
  });

  it('merges passes by id: undone stays undone, a finished one is not left running', () => {
    const pass = (ended: 'running' | 'done', undone = false) => ({
      id: 'x',
      at: '2026-12-01',
      repositories: [],
      pages: [],
      linked: [],
      ended,
      undone,
      computer: null,
    });
    const m = mergePageLinks(
      file({ passes: [pass('running', true)] }),
      file({ passes: [pass('done'), { ...pass('done'), id: 'y' }] }),
      null,
    );
    expect(m.passes.map((p) => p.id).sort()).toEqual(['x', 'y']);
    const x = m.passes.find((p) => p.id === 'x')!;
    expect(x.ended).toBe('done');
    expect(x.undone).toBe(true);
  });

  it('keeps a key it does not know from the other side', () => {
    const m = mergePageLinks(file(), file({ future: 1 } as never), null);
    expect((m as Record<string, unknown>).future).toBe(1);
  });
});

describe('mergeMailDecisions', () => {
  const d = (page: string, by: string, at: string) => ({
    page,
    by,
    source: `sources/${at}.md`,
    at,
  });
  it('is the union by page, the later at wins, theirs on a tie, sorted by page', () => {
    const ours = {
      version: 1 as const,
      decisions: [
        d('wiki/decision-b.md', 'ours@example.com', '2026-12-20'),
        d('wiki/decision-c.md', 'ours@example.com', '2026-12-10'),
        d('wiki/decision-d.md', 'ours@example.com', '2026-12-10'),
      ],
    };
    const theirs = {
      version: 1 as const,
      decisions: [
        d('wiki/decision-a.md', 'theirs@example.com', '2026-12-01'),
        d('wiki/decision-b.md', 'theirs@example.com', '2026-12-10'),
        d('wiki/decision-c.md', 'theirs@example.com', '2026-12-15'),
        d('wiki/decision-d.md', 'theirs@example.com', '2026-12-10'),
      ],
    };
    expect(mergeMailDecisions(ours, theirs)).toEqual({
      version: 1,
      decisions: [
        d('wiki/decision-a.md', 'theirs@example.com', '2026-12-01'),
        d('wiki/decision-b.md', 'ours@example.com', '2026-12-20'),
        d('wiki/decision-c.md', 'theirs@example.com', '2026-12-15'),
        d('wiki/decision-d.md', 'theirs@example.com', '2026-12-10'),
      ],
    });
  });
});
