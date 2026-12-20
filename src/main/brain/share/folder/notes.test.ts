import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SCRUB_MESSAGE } from '../../brainCommits';
import { REDACTED } from '../../scrub';
import { mergeServer } from '../merge';
import type { FolderBrain } from './changeFiles';
import { LINE_MERGER } from './layout';
import { ownNotes } from './notes';
import { commit, git, head, now, starterIn, T0 } from './testHelpers';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let tmp: string;
let a: FolderBrain;
let root: string;

const PAGE = 'wiki/x.md';
const by = (who: string, text: string, subject: string, at: number) =>
  commit({ ...a, installDir: who }, PAGE, text, { subject, at: T0 + at });

/** Merges `kept` into HEAD as the line does; the notes it made. */
async function merge(kept: string): Promise<string[]> {
  await git.run(a.dir, ['config', 'user.email', LINE_MERGER.email]);
  const r = await mergeServer(git, a.dir, kept, now, { recordLosses: true });
  return r.notes;
}
const notesOf = (from: string, who: string) =>
  ownNotes(git, a.dir, from, 'HEAD', who);

beforeEach(async () => {
  tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-notes-')),
  );
  const shared = path.join(tmp, 'shared');
  await fs.mkdir(shared);
  a = await starterIn(tmp, shared);
  root = await head(a.dir);
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true }));

it('a note is of the install that made the edit, not of a later job on the page', async () => {
  const kept = await by('anna', 'kept\n', 'Anna edits', 0);
  await git.run(a.dir, ['reset', '-q', '--hard', root]);
  await by('bert', 'by hand\n', 'Bert edits', 10);
  await by('carl', 'by hand\nand a job\n', 'Brain: capture sources/c.md', 20);
  const before = await head(a.dir);
  const made = await merge(kept);
  expect(made).toHaveLength(1);
  expect(await notesOf(before, 'bert')).toEqual(made);
  expect(await notesOf(before, 'carl')).toEqual([]);
  expect(await notesOf(before, 'anna')).toEqual([]);
  // nothing new since
  expect(await notesOf('HEAD', 'bert')).toEqual([]);

  // captured already
  await fs.mkdir(path.join(a.dir, 'brain'), { recursive: true });
  await fs.writeFile(
    path.join(a.dir, 'brain/state.json'),
    JSON.stringify({
      captured: { [made[0]]: { at: now.toISOString(), sessionId: null } },
    }),
  );
  expect(await notesOf(before, 'bert')).toEqual([]);
});

it('a page a scrub kept: the note is of the other side', async () => {
  const value = 'hunter2hunter2';
  const common = await by('anna', `pass ${value}\n`, 'Anna edits', 0);
  const dropped = await by(
    'bert',
    `pass ${value} on friday\n`,
    'Bert edits',
    10,
  );
  await git.run(a.dir, ['reset', '-q', '--hard', common]);
  await by('carl', `pass ${REDACTED}\n`, SCRUB_MESSAGE, 20);
  const before = await head(a.dir);
  const made = await merge(dropped);
  expect(made).toHaveLength(1);
  expect(await notesOf(before, 'bert')).toEqual(made);
  expect(await notesOf(before, 'carl')).toEqual([]);
});
