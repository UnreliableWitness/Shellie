import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RELATIONS_FILE,
  type RelationsFile,
} from '../../../shared/projectRelations';
import { GitClient } from '../../services/GitClient';
import { RELATIONS_DISMISSED_MESSAGE } from '../brainCommits';
import { scaffoldBrain } from '../scaffold';
import {
  dismissSuggestions,
  mergeSuggestions,
  readSuggestions,
  suggestionsText,
  withoutUsed,
} from './suggestions';

const entry = (repository: string, over: object = {}) => ({
  repository,
  read: true,
  role: null,
  summary: { value: `About ${repository}.`, reason: 'Its README.' },
  needs: [],
  relations: [],
  ...over,
});
const FILE: RelationsFile = {
  format: 1,
  at: '2026-12-20T10:00:00.000Z',
  repositories: [
    entry('a'),
    entry('b'),
    entry('c', { read: false, summary: null }),
  ],
};
const text = (f: RelationsFile) => suggestionsText(f);

describe('withoutUsed', () => {
  it('thins the file, removes it with the last suggestion, and leaves another pass’s file alone', () => {
    expect(withoutUsed(FILE, FILE.at, ['a'])).toEqual({
      do: 'write',
      file: { ...FILE, repositories: FILE.repositories.slice(1) },
    });
    // Only a line saying c was not read is left: nothing to show.
    expect(withoutUsed(FILE, FILE.at, ['a', 'b'])).toEqual({ do: 'remove' });
    expect(withoutUsed(FILE, FILE.at, 'all')).toEqual({ do: 'remove' });
    expect(withoutUsed(FILE, '2026-12-21T00:00:00.000Z', ['a'])).toEqual({
      do: 'keep',
    });
    expect(withoutUsed(null, FILE.at, 'all')).toEqual({ do: 'keep' });
    expect(withoutUsed(FILE, FILE.at, ['zzz'])).toEqual({ do: 'keep' });
  });
});

describe('mergeSuggestions', () => {
  const newer = {
    ...FILE,
    at: '2026-12-21T10:00:00.000Z',
    repositories: [entry('z')],
  };
  it('the newer pass wins whole', () => {
    expect(mergeSuggestions(text(FILE), text(FILE), text(newer))).toBe(
      text(newer),
    );
    expect(mergeSuggestions(text(FILE), text(newer), text(FILE))).toBe(
      text(newer),
    );
  });
  it('one pass thinned on both sides keeps what both left', () => {
    const noA = {
      ...FILE,
      repositories: FILE.repositories.filter((r) => r.repository !== 'a'),
    };
    const noB = {
      ...FILE,
      repositories: FILE.repositories.filter((r) => r.repository !== 'b'),
    };
    expect(mergeSuggestions(text(FILE), text(noA), text(noB))).toBe(
      text({ ...FILE, repositories: [FILE.repositories[2]] }),
    );
  });
  it('removed on one side and thinned on the other: removed; a newer pass on the other side stays', () => {
    const noA = { ...FILE, repositories: FILE.repositories.slice(1) };
    expect(mergeSuggestions(text(FILE), null, text(noA))).toBeNull();
    expect(mergeSuggestions(text(FILE), text(newer), null)).toBe(text(newer));
  });
  it('a side that cannot be read loses; never conflict markers', () => {
    expect(mergeSuggestions(text(FILE), '<<<<<<<', text(newer))).toBe(
      text(newer),
    );
    expect(mergeSuggestions(null, text(FILE), '{"format":2}')).toBe(text(FILE));
  });
});

describe('dismissSuggestions', () => {
  const git = new GitClient();
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-suggestions-'));
    await scaffoldBrain(git, dir, 'Acme');
    await fs.writeFile(path.join(dir, RELATIONS_FILE), text(FILE));
    await git.run(dir, ['add', '-A']);
    await git.run(dir, [
      'commit',
      '-q',
      '-m',
      'Brain: project relations suggested',
    ]);
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const head = async () =>
    (await git.run(dir, ['log', '-1', '--format=%s'])).trim();

  it('takes one repository out in its own commit, then removes the file with all', async () => {
    expect(await dismissSuggestions(git, dir, FILE.at, ['a'])).toBe(true);
    expect(await head()).toBe(RELATIONS_DISMISSED_MESSAGE);
    expect(
      (await readSuggestions(dir))?.repositories.map((r) => r.repository),
    ).toEqual(['b', 'c']);
    expect(await dismissSuggestions(git, dir, FILE.at, 'all')).toBe(true);
    expect(await readSuggestions(dir)).toBeNull();
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    expect(
      (
        await git.run(dir, ['show', '--name-status', '--format=', 'HEAD'])
      ).trim(),
    ).toBe(`D\t${RELATIONS_FILE}`);
  });

  it('does nothing for another pass’s suggestions', async () => {
    const before = await head();
    expect(
      await dismissSuggestions(git, dir, '2026-01-01T00:00:00.000Z', 'all'),
    ).toBe(false);
    expect(await head()).toBe(before);
    expect(await readSuggestions(dir)).toEqual(FILE);
  });
});
