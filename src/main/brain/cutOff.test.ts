import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import { realGit } from '../test-helpers/useFakeGit';
import { OUTSIDE_EDIT_MESSAGE } from './brainCommits';
import { forgetJob, leaveJob, noteJob } from './cutOff';
import { commitJobOutput, putBackCutOff } from './jobOutput';
import { PROPOSAL_FILE } from './ontology/proposal';
import { scaffoldBrain } from './scaffold';
import { addSource } from './sources';

const git = new GitClient();
const PAGE = 'wiki/component-a.md';
const page = (fact: string) =>
  `---\ntitle: A\nsummary: s\nsources: [sources/k.md]\n---\n${fact}\n`;
let root: string;
let dir: string;

const read = () => fs.readFile(path.join(dir, PAGE), 'utf8');
const write = (fact: string) => fs.writeFile(path.join(dir, PAGE), page(fact));
const subjects = async () =>
  (await git.run(dir, ['log', '--format=%s'])).trim().split('\n');
const outside = () => commitJobOutput(git, dir, OUTSIDE_EDIT_MESSAGE, 'Acme');
/** As if the Shellie that wrote the note is gone, and its last beat was `ago` ms before now. */
const die = async (ago = 0, change: object = {}) => {
  const file = path.join(dir, '.git', 'shellie-job.json');
  const note = JSON.parse(await fs.readFile(file, 'utf8')) as object;
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  await fs.writeFile(file, JSON.stringify({ ...note, pid, ...change }));
  await age(file, ago);
};
const age = async (file: string, ago: number) => {
  const then = new Date(Date.now() - ago);
  await fs.utimes(file, then, then);
};
const HOUR = 3_600_000;

describe('a job that Shellie could not end', () => {
  beforeEach(async () => {
    realGit();
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-cut-off-')),
    );
    dir = path.join(root, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
    await write('as it was');
    await commitJobOutput(git, dir, 'Brain: capture sources/k.md', 'Acme');
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('is not committed as a person’s edit: its pages are put back, with a copy in git’s stash', async () => {
    await noteJob(dir);
    await write('half of it');
    await fs.writeFile(path.join(dir, 'wiki', 'component-b.md'), page('new'));
    await die();
    const before = await subjects();
    await outside();
    expect(await read()).toContain('as it was');
    expect(await fs.readdir(path.join(dir, 'wiki'))).not.toContain(
      'component-b.md',
    );
    expect(await subjects()).toEqual(before);
    expect(await git.run(dir, ['stash', 'show', '-p'])).toContain('half of it');
    // Once: what a person writes after it is theirs.
    await write('by hand');
    await outside();
    expect(await read()).toContain('by hand');
    expect((await subjects())[0]).toBe(OUTSIDE_EDIT_MESSAGE);
  });

  it('is put back as the app starts, and says whether it was', async () => {
    expect(await putBackCutOff(git, dir)).toBe(false);
    await noteJob(dir);
    await write('half of it');
    await die();
    expect(await putBackCutOff(git, dir)).toBe(true);
    expect(await read()).toContain('as it was');
    expect(await putBackCutOff(git, dir)).toBe(false);
  });

  it('is left alone while its Shellie runs, and after it ended', async () => {
    await noteJob(dir);
    await write('under way');
    expect(await putBackCutOff(git, dir)).toBe(false);
    await die();
    await forgetJob(dir);
    expect(await putBackCutOff(git, dir)).toBe(false);
    expect(await read()).toContain('under way');
  });

  it('is put back too when a source was added while it ran', async () => {
    await noteJob(dir);
    await write('half of it');
    const added = await addSource(
      git,
      dir,
      { text: 'A note that is long enough to keep.', title: 'N' },
      'note',
    );
    expect(added.ok).toBe(true);
    await die();
    expect(await putBackCutOff(git, dir)).toBe(true);
    expect(await read()).toContain('as it was');
  });

  it('leaves what a person wrote after it, and puts back only what the job wrote', async () => {
    await noteJob(dir);
    const half = path.join(dir, 'wiki', 'component-b.md');
    await fs.writeFile(half, page('half of it'));
    await age(half, HOUR);
    await die(HOUR);
    await write('by hand');
    await outside();
    expect(await read()).toContain('by hand');
    expect(await fs.readdir(path.join(dir, 'wiki'))).not.toContain(
      'component-b.md',
    );
    expect((await subjects())[0]).toBe(OUTSIDE_EDIT_MESSAGE);
  });

  it('is put back when its commit was cut off after a page’s deletion was staged', async () => {
    await noteJob(dir);
    await fs.rm(path.join(dir, PAGE));
    await git.run(dir, ['add', '-A', '--', 'wiki']);
    await die();
    await outside();
    expect(await read()).toContain('as it was');
    await write('by hand');
    await outside();
    expect((await subjects())[0]).toBe(OUTSIDE_EDIT_MESSAGE);
  });

  it('is known after a restart of the computer, when another program has its process id', async () => {
    await noteJob(dir);
    await write('half of it');
    await die(0, { pid: process.ppid });
    expect(await putBackCutOff(git, dir)).toBe(false);
    await die(0, {
      pid: process.ppid,
      at: Date.now() - os.uptime() * 1000 - HOUR,
    });
    expect(await putBackCutOff(git, dir)).toBe(true);
  });

  it('is put back before the next edits are kept, when that failed as it ended', async () => {
    await noteJob(dir);
    await write('half of it');
    await leaveJob(dir);
    await outside();
    expect(await read()).toContain('as it was');
  });

  it('leaves no proposal that nobody checked', async () => {
    await noteJob(dir);
    await fs.writeFile(path.join(dir, PROPOSAL_FILE), '{"half":1}');
    await die();
    expect(await putBackCutOff(git, dir)).toBe(true);
    await expect(fs.access(path.join(dir, PROPOSAL_FILE))).rejects.toThrow();
  });

  it('is nothing in a folder that is no git repository', async () => {
    const plain = path.join(root, 'plain');
    await fs.mkdir(plain);
    await noteJob(plain);
    expect(await putBackCutOff(git, plain)).toBe(false);
    expect(await fs.readdir(plain)).toEqual([]);
  });
});
