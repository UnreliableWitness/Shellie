import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import { realGit } from '../test-helpers/useFakeGit';
import { OUTSIDE_EDIT_MESSAGE } from './brainCommits';
import { forgetJob, noteJob } from './cutOff';
import { commitJobOutput, putBackCutOff } from './jobOutput';
import { scaffoldBrain } from './scaffold';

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
/** As if the Shellie that wrote the note is gone. */
const die = async () => {
  const file = path.join(dir, '.git', 'shellie-job.json');
  const note = JSON.parse(await fs.readFile(file, 'utf8')) as object;
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  await fs.writeFile(file, JSON.stringify({ ...note, pid }));
};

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
    await noteJob(git, dir);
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
    await noteJob(git, dir);
    await write('half of it');
    await die();
    expect(await putBackCutOff(git, dir)).toBe(true);
    expect(await read()).toContain('as it was');
    expect(await putBackCutOff(git, dir)).toBe(false);
  });

  it('is left alone while its Shellie runs, and after it ended', async () => {
    await noteJob(git, dir);
    await write('under way');
    expect(await putBackCutOff(git, dir)).toBe(false);
    await die();
    await forgetJob(dir);
    expect(await putBackCutOff(git, dir)).toBe(false);
    expect(await read()).toContain('under way');
  });

  it('says nothing of edits made on a later commit, such as an older Shellie’s', async () => {
    await noteJob(git, dir);
    await write('half of it');
    await die();
    await git.run(dir, ['commit', '-qam', OUTSIDE_EDIT_MESSAGE]);
    await write('by hand');
    expect(await putBackCutOff(git, dir)).toBe(false);
    expect(await read()).toContain('by hand');
  });

  it('is nothing in a folder that is no git repository', async () => {
    const plain = path.join(root, 'plain');
    await fs.mkdir(plain);
    await noteJob(git, plain);
    expect(await putBackCutOff(git, plain)).toBe(false);
    expect(await fs.readdir(plain)).toEqual([]);
  });
});
