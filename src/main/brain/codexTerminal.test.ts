import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodexProfiles } from '../services/codexProfile';
import { brainCodexTask } from './codexTerminal';
import { JOB_CLOSED, templateFiles } from './templates';

let root: string;
let dir: string;
const put = (file: string, text = 'x') => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
};
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-cxt-'));
  dir = path.join(root, 'Brain één [x]');
  for (const f of templateFiles('Acme')) put(f.path, f.content);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const task = async (o?: { isWindows: boolean }) => {
  const t = brainCodexTask({ name: 'Acme', path: dir }, o);
  expect(t.readOnly!.folder).toBe(dir);
  return { ...t, readOnly: t.readOnly!.paths };
};

describe('what the terminal of a brain is told on Codex', () => {
  it('names the brain, its rules and every path that nobody edits', async () => {
    const { brief } = await task();
    expect(brief).toContain('Acme');
    expect(brief).toContain('SCHEMA.md');
    expect(brief).toContain('.claude/skills/');
    for (const p of JOB_CLOSED) expect(brief, p).toContain(p);
  });
});

describe('what stays as it is in the terminal of a brain on Codex', () => {
  it('is what nobody edits: whole folders, files that are not there yet, and each page of a name', async () => {
    put('wiki/shellie-repo-api.md');
    put('wiki/way-reviews.md');
    put('wiki/account.md');
    const { readOnly } = await task();
    expect(readOnly).toEqual(
      expect.arrayContaining([
        'sources',
        'sources/ways',
        'brain/conflicts.json',
        'ontology/core.yaml',
        'wiki/shellie-repo-api.md',
        'wiki/way-reviews.md',
      ]),
    );
    // Codex does not start with a pattern here.
    expect(readOnly.filter((p) => p.includes('*'))).toEqual([]);
    for (const open of [
      'wiki',
      'wiki/account.md',
      'brain/state.json',
      'log.md',
    ])
      expect(readOnly).not.toContain(open);
  });

  it('is also what says what an agent may do, where the brain has it', async () => {
    const { readOnly } = await task();
    expect(readOnly).toEqual(
      expect.arrayContaining(['.claude', '.opencode', 'opencode.json']),
    );
    expect(readOnly).not.toContain('.husky');
  });

  it('is the whole folder of the pages when more of them are closed than Codex can take by name', async () => {
    for (let i = 0; i < 201; i++) put(`wiki/way-${i}.md`);
    const { readOnly, brief } = await task();
    expect(readOnly).toContain('wiki');
    expect(readOnly.length).toBeLessThan(50);
    expect(brief).toContain('all of wiki');
    fs.rmSync(path.join(dir, 'wiki/way-0.md'));
    fs.rmSync(path.join(dir, 'wiki/way-1.md'));
    for (const f of fs.readdirSync(path.join(dir, 'wiki')))
      if (!f.startsWith('way-')) fs.rmSync(path.join(dir, 'wiki', f));
    expect((await task()).readOnly).not.toContain('wiki');
    expect((await task()).brief).not.toContain('all of wiki');
  });

  it('is the whole folder when a closed page has a bracket in its name, which Codex reads as a pattern', async () => {
    put('wiki/way-[draft].md');
    const { readOnly, brief } = await task();
    expect(readOnly).toContain('wiki');
    expect(readOnly.filter((p) => p.includes('['))).toEqual([]);
    expect(brief).toContain('all of wiki');
  });

  it('leaves a file that is not there out on Windows, where Codex makes a folder of that name', async () => {
    fs.rmSync(path.join(dir, 'brain/conflicts.json'), { force: true });
    put('brain/reads.json', '{}');
    const { readOnly } = await task({ isWindows: true });
    expect(readOnly).toContain('brain/reads.json');
    expect(readOnly).toContain('sources/ways');
    expect(readOnly).not.toContain('brain/conflicts.json');
    expect((await task({ isWindows: false })).readOnly).toContain(
      'brain/conflicts.json',
    );
  });

  it('opens and closes nothing else', async () => {
    expect(await task()).toMatchObject({ write: [], read: [], deny: [] });
  });

  it('is the same in a brain without pages', async () => {
    fs.rmSync(path.join(dir, 'wiki'), { recursive: true, force: true });
    expect((await task()).readOnly).toContain('sources');
  });
});

it('a person’s own Codex settings are byte for byte the same after it, and its file goes', async () => {
  const home = path.join(root, '.codex');
  const own = '# mine\r\nmodel = "x"\n\n\nsandbox_mode="read-only"  \n';
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'config.toml'), own);
  const profiles = new CodexProfiles(home, path.join(root, 'trust.json'));
  expect(
    profiles.write('brain-b1', brainCodexTask({ name: 'Acme', path: dir })),
  ).toBe('shellie-brain-b1');
  expect(fs.readFileSync(path.join(home, 'config.toml'), 'utf8')).toBe(own);
  await profiles.remove('brain-b1');
  expect(fs.readdirSync(home)).toEqual(['config.toml']);
  expect(fs.readFileSync(path.join(home, 'config.toml'), 'utf8')).toBe(own);
});
