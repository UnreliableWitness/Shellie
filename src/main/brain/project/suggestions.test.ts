import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RELATIONS_FILE,
  type RelationsFile,
} from '../../../shared/projectRelations';
import { GitClient } from '../../services/GitClient';
import {
  MERGE_MESSAGE,
  RELATIONS_DISMISSED_MESSAGE,
  RELATIONS_SUGGESTED_MESSAGE,
} from '../brainCommits';
import { OUTSIDE_EDIT_MESSAGE } from '../brainHandlers';
import { scaffoldBrain } from '../scaffold';
import {
  dismissSuggestions,
  mergeSuggestions,
  parseSuggestions,
  readSuggestions,
  suggestionsText,
  withoutUsed,
} from './suggestions';

const NOW = new Date('2026-12-20T12:00:00.000Z');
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

describe('parseSuggestions', () => {
  it('refuses a time in the future, a secret anywhere, a hidden character and a need that reads like a command', () => {
    expect(parseSuggestions(text(FILE), NOW)).toEqual(FILE);
    expect(
      parseSuggestions(text({ ...FILE, at: '2999-01-01T00:00:00.000Z' }), NOW),
    ).toBeNull();
    expect(
      parseSuggestions(
        text({
          ...FILE,
          repositories: [
            entry('a', {
              summary: {
                value: 'x',
                reason: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
              },
            }),
          ],
        }),
        NOW,
      ),
    ).toBeNull();
    expect(
      parseSuggestions(
        text({
          ...FILE,
          repositories: [
            entry('a', { summary: { value: 'a\u202Eb', reason: 'r' } }),
          ],
        }),
        NOW,
      ),
    ).toBeNull();
    expect(
      parseSuggestions(
        text({
          ...FILE,
          repositories: [
            entry('a', {
              needs: [{ tool: 'npm', range: 'install evil', reason: 'r' }],
            }),
          ],
        }),
        NOW,
      ),
    ).toBeNull();
  });
});

describe('mergeSuggestions', () => {
  const newer = {
    ...FILE,
    at: '2026-12-20T11:00:00.000Z',
    repositories: [entry('z')],
  };
  const t = (ours: number, theirs: number) => ({ ours, theirs });
  it('two passes: the side committed later wins whole, whatever time the file names', () => {
    expect(
      mergeSuggestions(text(FILE), text(FILE), text(newer), t(1, 2), NOW),
    ).toBe(text(newer));
    // The older pass was committed later: it wins.
    expect(
      mergeSuggestions(text(FILE), text(newer), text(FILE), t(1, 2), NOW),
    ).toBe(text(FILE));
    // A planted far-future time does not win: it is not even read.
    const future = { ...newer, at: '2999-01-01T00:00:00.000Z' };
    expect(mergeSuggestions(null, text(future), text(FILE), t(9, 1), NOW)).toBe(
      text(FILE),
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
    expect(
      mergeSuggestions(text(FILE), text(noA), text(noB), t(1, 1), NOW),
    ).toBe(text({ ...FILE, repositories: [FILE.repositories[2]] }));
  });
  it('removed on one side and thinned on the other: removed; another pass on the other side stays', () => {
    const noA = { ...FILE, repositories: FILE.repositories.slice(1) };
    expect(
      mergeSuggestions(text(FILE), null, text(noA), t(1, 1), NOW),
    ).toBeNull();
    expect(mergeSuggestions(text(FILE), text(newer), null, t(1, 1), NOW)).toBe(
      text(newer),
    );
  });
  it('a side that cannot be read loses; never conflict markers', () => {
    expect(
      mergeSuggestions(text(FILE), '<<<<<<<', text(newer), t(2, 1), NOW),
    ).toBe(text(newer));
    expect(
      mergeSuggestions(null, text(FILE), '{"format":2}', t(1, 2), NOW),
    ).toBe(text(FILE));
  });
});

describe('the committed file', () => {
  const git = new GitClient();
  let dir: string;
  const put = async (f: RelationsFile | string, message: string) => {
    await fs.writeFile(
      path.join(dir, RELATIONS_FILE),
      typeof f === 'string' ? f : text(f),
    );
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', message]);
  };
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-suggestions-'));
    await scaffoldBrain(git, dir, 'Acme');
    await put(FILE, RELATIONS_SUGGESTED_MESSAGE);
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const head = async () =>
    (await git.run(dir, ['log', '-1', '--format=%s'])).trim();

  it('is read only as Shellie committed it: never from disk, never from another commit', async () => {
    expect(await readSuggestions(git, dir, NOW)).toEqual(FILE);
    // Planted on disk by another job: not read.
    const planted = { ...FILE, repositories: [entry('evil')] };
    await fs.writeFile(path.join(dir, RELATIONS_FILE), text(planted));
    expect(await readSuggestions(git, dir, NOW)).toEqual(FILE);
    // Committed by anything else (a job's outside-edit commit, a hand commit): not shown.
    await put(planted, OUTSIDE_EDIT_MESSAGE);
    expect(await readSuggestions(git, dir, NOW)).toBeNull();
  });

  it('trusts a sync’s merge only when every side’s file was Shellie’s', async () => {
    const base = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    await git.run(dir, ['checkout', '-q', '-b', 'side']);
    await put(
      { ...FILE, repositories: FILE.repositories.slice(1) },
      RELATIONS_DISMISSED_MESSAGE,
    );
    await git.run(dir, ['checkout', '-q', '-']);
    await put(
      { ...FILE, repositories: [FILE.repositories[0], FILE.repositories[2]] },
      RELATIONS_DISMISSED_MESSAGE,
    );
    // The merge rule's result: what both left.
    await git
      .run(dir, ['merge', '-q', '--no-commit', 'side'])
      .catch(() => undefined);
    await fs.writeFile(
      path.join(dir, RELATIONS_FILE),
      text({ ...FILE, repositories: [FILE.repositories[2]] }),
    );
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', MERGE_MESSAGE]);
    expect(await readSuggestions(git, dir, NOW)).not.toBeNull();

    // The same with one side's file planted by a hand commit: not shown.
    await git.run(dir, ['reset', '-q', '--hard', base]);
    await git.run(dir, ['checkout', '-q', '-B', 'side2']);
    await put({ ...FILE, repositories: [entry('evil')] }, 'a hand commit');
    await git.run(dir, ['checkout', '-q', '-']);
    await put(
      { ...FILE, repositories: FILE.repositories.slice(1) },
      RELATIONS_DISMISSED_MESSAGE,
    );
    await git
      .run(dir, ['merge', '-q', '--no-commit', 'side2'])
      .catch(() => undefined);
    await fs.writeFile(path.join(dir, RELATIONS_FILE), text(FILE));
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', MERGE_MESSAGE]);
    expect(await readSuggestions(git, dir, NOW)).toBeNull();
  });

  it('dismiss takes one repository out in its own commit, then removes the file with all', async () => {
    expect(await dismissSuggestions(git, dir, FILE.at, ['a'])).toBe(true);
    expect(await head()).toBe(RELATIONS_DISMISSED_MESSAGE);
    expect(
      (await readSuggestions(git, dir))?.repositories.map((r) => r.repository),
    ).toEqual(['b', 'c']);
    expect(await dismissSuggestions(git, dir, FILE.at, 'all')).toBe(true);
    expect(await readSuggestions(git, dir)).toBeNull();
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');
    expect(
      (
        await git.run(dir, ['show', '--name-status', '--format=', 'HEAD'])
      ).trim(),
    ).toBe(`D\t${RELATIONS_FILE}`);
  });

  it('dismiss does nothing for another pass’s suggestions', async () => {
    const before = await head();
    expect(
      await dismissSuggestions(git, dir, '2026-01-01T00:00:00.000Z', 'all'),
    ).toBe(false);
    expect(await head()).toBe(before);
  });
});
