import { describe, expect, it } from 'vitest';
import { RELATION_PHRASE, ROLE_PHRASE } from './partWords';
import { readVersion, writeVersion, type VersionChoice } from './versionChoice';
import { linksOf } from './partLinks';
import { flagOf, flagWords, FLAG_WORDS, type FlagFacts } from './partFlag';
import type { ProjectViewRepository } from '../../../../shared/projectView';

describe('words', () => {
  it('uses the spec table', () => {
    expect(RELATION_PHRASE).toEqual({
      callsRepository: 'gets its data from',
      dependsOnRepository: 'cannot work without',
      usesRepositoryAsReference: 'looks things up in',
      showsHowToUseRepository: 'is an example of how to use',
    });
    expect(ROLE_PHRASE.work.we).toBe('We work on it');
    expect(ROLE_PHRASE.reference.we).toBe('We only look things up in it');
    expect(ROLE_PHRASE.sample.we).toBe('It is an example');
  });
});

describe('versions', () => {
  it.each([
    ['22', { kind: 'newer', version: '22' }],
    ['>=22', { kind: 'newer', version: '22' }],
    ['>= 22', { kind: 'newer', version: '22' }],
    ['=22', { kind: 'exactly', version: '22' }],
    ['', { kind: 'any' }],
    ['*', { kind: 'any' }],
  ] as [string, VersionChoice][])('reads %j', (r, c) => {
    expect(readVersion(r)).toEqual(c);
  });
  it.each(['^20.1', '>=17 <22', '9.x', '1.0-preview'])(
    'keeps %j written, unchanged',
    (r) => {
      const c = readVersion(r);
      expect(c).toEqual({ kind: 'written', text: r });
      expect(writeVersion(c)).toBe(r);
    },
  );
  it('writes each choice', () => {
    expect(writeVersion({ kind: 'newer', version: '20' })).toBe('>=20');
    expect(writeVersion({ kind: 'exactly', version: '20' })).toBe('=20');
    expect(writeVersion({ kind: 'any' })).toBe('*');
  });
});

const repo = (
  name: string,
  rel: Partial<Record<string, string[]>> = {},
): ProjectViewRepository =>
  ({
    name,
    path: `wiki/shellie-repo-${name}.md`,
    facts: {
      callsRepository: [],
      dependsOnRepository: [],
      usesRepositoryAsReference: [],
      showsHowToUseRepository: [],
      ...rel,
    },
  }) as unknown as ProjectViewRepository;
const p = (n: string) => `wiki/shellie-repo-${n}.md`;

describe('linksOf', () => {
  it('finds links both ways, skipping unknown pages, self links and duplicates', () => {
    const repos = [
      repo('web', {
        callsRepository: [p('api'), p('api'), p('ghost'), p('web')],
      }),
      repo('api', { dependsOnRepository: [p('lib')] }),
      repo('lib'),
    ];
    const api = linksOf(repos, p('api'));
    expect(api.ins).toEqual([
      { from: p('web'), relation: 'callsRepository', to: p('api') },
    ]);
    expect(api.outs).toEqual([
      { from: p('api'), relation: 'dependsOnRepository', to: p('lib') },
    ]);
    expect(linksOf(repos, p('lib')).outs).toEqual([]);
    expect(linksOf(repos, p('web')).ins).toEqual([]);
  });
  it('skips a part with no facts', () => {
    const r = { ...repo('x'), facts: null } as ProjectViewRepository;
    expect(linksOf([r], r.path)).toEqual({ ins: [], outs: [] });
  });
});

describe('flags', () => {
  const none: FlagFacts = {
    broken: false,
    unsaved: false,
    downloading: false,
    missing: false,
    questions: false,
    leftOut: false,
    found: false,
  };
  const order = [
    ['broken', 'broken'],
    ['unsaved', 'unsaved'],
    ['downloading', 'downloading'],
    ['missing', 'missing'],
    ['questions', 'questions'],
    ['leftOut', 'left-out'],
    ['found', 'found'],
  ] as const;
  it('shows nothing when nothing applies', () => {
    expect(flagOf(none)).toBeNull();
  });
  it.each(order.map((o, i) => [o, i] as const))('%j', ([k, flag], i) => {
    expect(flagOf({ ...none, [k]: true })).toBe(flag);
    for (const [k2] of order.slice(i + 1)) {
      expect(flagOf({ ...none, [k]: true, [k2]: true })).toBe(flag);
    }
  });
  it('words', () => {
    expect(FLAG_WORDS.broken).toBe('Needs fixing');
    expect(FLAG_WORDS.unsaved).toBe('Not saved');
    expect(FLAG_WORDS.downloading).toBe('Downloading');
    expect(FLAG_WORDS.missing).toBe('Not downloaded');
    expect(FLAG_WORDS['left-out']).toBe('Left out here');
    expect(FLAG_WORDS.found).toBe('Found on this computer');
    expect(flagWords('questions', 1)).toBe('1 question');
    expect(flagWords('questions', 2)).toBe('2 questions');
    expect(flagWords('broken')).toBe('Needs fixing');
  });
});
