import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { isWindows } from '../../test-helpers/shell';
import {
  isInGit,
  pluginBlock,
  pluginIn,
  pluginRefusal,
} from './opencodePlugins';

let folder: string;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-plugins-'));
});
afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true });
  cleanupTempRepos();
});
const put = (name: string, text = '') => {
  const file = path.join(folder, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

describe('the OpenCode plugins of a repository', () => {
  it.each([
    ['.opencode/plugin/a.js', ''],
    ['.opencode/plugins/a.ts', ''],
    // OpenCode loads what starts with a dot too.
    ['.opencode/plugins/.a.ts', ''],
    ['.opencode/plugin/.a.js', ''],
    ['.opencode/plugin/.ts', ''],
    // Whatever could be a script, also when today's OpenCode leaves it.
    ['.opencode/plugin/a.mjs', ''],
    ['.opencode/plugin/notes.txt', ''],
    ['opencode.json', '{"plugin":["./b.js"]}'],
    ['opencode.jsonc', '{ /* ours */ "plugins": ["left-pad@1.3.0"], }'],
    ['.opencode/opencode.json', '{"plugins":["./b.js"]}'],
    ['.opencode/opencode.jsonc', '{"plugin":[["./b.js",{}]]}'],
    ['opencode.json', '{"plugin": not json'],
  ])('finds %s', async (name, text) => {
    put(name, text);
    expect(await pluginIn(folder)).toBe(name);
    expect(await pluginBlock('lab/m1', [{ name: 'shop', path: folder }])).toBe(
      `shop ${text === '' ? `has an OpenCode plugin of its own (${name})` : `names a plugin or a git address for OpenCode in ${name}`}, which could undo the limits Shellie sets. Choose Claude Code for this bot, or remove it from the repository.`,
    );
    expect(
      await pluginBlock('claude-code:haiku', [{ name: 'shop', path: folder }]),
    ).toBeNull();
  });

  it.skipIf(isWindows)('finds one behind a link', async () => {
    put('tools/a.ts');
    fs.mkdirSync(path.join(folder, '.opencode/plugin'), { recursive: true });
    const link = path.join(folder, '.opencode/plugin/.b.ts');
    fs.symlinkSync('../../tools/a.ts', link);
    expect(await pluginIn(folder)).toBe('.opencode/plugin/.b.ts');
    fs.rmSync(path.join(folder, '.opencode'), { recursive: true });
    fs.mkdirSync(path.join(folder, '.opencode'));
    fs.symlinkSync('../tools', path.join(folder, '.opencode/plugins'));
    expect(await pluginIn(folder)).toBe('.opencode/plugins/a.ts');
    fs.rmSync(path.join(folder, '.opencode'), { recursive: true });
    put('settings/plugins/c.ts');
    fs.symlinkSync('settings', path.join(folder, '.opencode'));
    expect(await pluginIn(folder)).toBe('.opencode/plugins/c.ts');
  });

  it.skipIf(isWindows || process.getuid?.() === 0)(
    'counts a folder it cannot look in',
    async () => {
      put('.opencode/plugin/a.ts');
      const at = path.join(folder, '.opencode/plugin');
      fs.chmodSync(at, 0o000);
      try {
        expect(await pluginIn(folder)).toBe('.opencode/plugin');
      } finally {
        fs.chmodSync(at, 0o700);
      }
    },
  );

  it.each([
    ['opencode.json', '{"references":{"a":"someone/shop"}}'],
    ['opencode.jsonc', '{"references":{"a":{"repository":"x.org/a/b"}}}'],
    [
      '.opencode/opencode.json',
      '{"reference":{"b":"./b","a":"git@x.org:a/b"}}',
    ],
    // Beside a folder too.
    ['opencode.json', '{"references":{"a":{"path":"./a","repository":"a/b"}}}'],
    ['opencode.json', '{"references": not json'],
  ])('finds an address that OpenCode fetches, in %s', async (name, text) => {
    put(name, text);
    expect(await pluginIn(folder)).toBe(name);
    expect(await pluginBlock('lab/m1', [{ name: 'shop', path: folder }])).toBe(
      `shop names a plugin or a git address for OpenCode in ${name}, which could undo the limits Shellie sets. Choose Claude Code for this bot, or remove it from the repository.`,
    );
  });

  it('leaves a reference to a folder', async () => {
    put(
      'opencode.json',
      '{"references":{"a":"./a","b":"~/b","c":"/c","d":{"path":"d"}},"reference":{}}',
    );
    expect(await pluginIn(folder)).toBeNull();
  });

  it('looks for a run in the folders above too, up to the top of the repository', async () => {
    const at = path.join(folder, 'a', 'b');
    fs.mkdirSync(at, { recursive: true });
    expect(await pluginRefusal(at)).toBeNull();
    put('.opencode/plugin/x.js');
    expect(await pluginRefusal(at)).toBe(
      'OpenCode was not started: this folder has an OpenCode plugin of its own (../../.opencode/plugin/x.js). Remove it, or choose Claude Code.',
    );
    // These make no repository: OpenCode goes on up.
    fs.mkdirSync(path.join(folder, 'a', '.git'));
    expect(await pluginRefusal(at)).not.toBeNull();
    put('a/.git/HEAD');
    expect(await pluginRefusal(at)).not.toBeNull();
    fs.rmSync(path.join(folder, 'a', '.git'), { recursive: true });
    put('a/.git', 'gitdir: elsewhere');
    expect(await pluginRefusal(at)).not.toBeNull();
    fs.rmSync(path.join(folder, 'a', '.git'));
    git(path.join(folder, 'a'), 'init', '-q');
    expect(await pluginRefusal(at)).toBeNull();
    put('a/b/opencode.json', '{"plugin":["x"]}');
    expect(await pluginRefusal(at, 'do it yourself')).toBe(
      'OpenCode was not started: this folder names a plugin or a git address for OpenCode in opencode.json. Remove it, or do it yourself.',
    );
  });

  it.runIf(process.platform === 'darwin')(
    'knows the top of the repository in another letter case',
    async () => {
      put('.opencode/plugin/x.js');
      fs.mkdirSync(path.join(folder, 'shop/b'), { recursive: true });
      git(path.join(folder, 'shop'), 'init', '-q');
      expect(await pluginRefusal(path.join(folder, 'SHOP/b'))).toBeNull();
    },
  );

  it.skipIf(isWindows)('looks above the real folder of a link', async () => {
    put('real/.opencode/plugin/x.js');
    fs.mkdirSync(path.join(folder, 'real/a'));
    fs.symlinkSync('real/a', path.join(folder, 'link'));
    expect(await pluginRefusal(path.join(folder, 'link'))).toContain(
      '(../.opencode/plugin/x.js)',
    );
  });

  it('knows whether git has what was found, itself or by a link to it', async () => {
    const repo = makeRepo('shop');
    const has = isInGit(new GitClient());
    fs.mkdirSync(path.join(repo, '.opencode/plugin'), { recursive: true });
    commitFile(repo, '.opencode/plugin/a.ts', '');
    fs.writeFileSync(path.join(repo, '.opencode/plugin/b.ts'), '');
    expect(await has(repo, '.opencode/plugin/a.ts')).toBe(true);
    expect(await has(repo, '.opencode/plugin/b.ts')).toBe(false);
    // The folder itself, when it could not be looked in.
    expect(await has(repo, '.opencode/plugin')).toBe(true);
    if (isWindows) return;
    fs.mkdirSync(path.join(repo, 'tools'));
    fs.writeFileSync(path.join(repo, 'tools/c.ts'), '');
    fs.symlinkSync('../tools', path.join(repo, '.opencode/plugins'));
    expect(await has(repo, '.opencode/plugins/c.ts')).toBe(false);
    git(repo, 'add', '.opencode/plugins');
    expect(await has(repo, '.opencode/plugins/c.ts')).toBe(true);
  });

  it('does not count one that git does not have', async () => {
    put('.opencode/plugin/mine.js');
    const asked: string[] = [];
    const own = [{ name: 'shop', path: folder }];
    expect(
      await pluginBlock('lab/m1', own, async (at, file) => {
        asked.push(at, file);
        return false;
      }),
    ).toBeNull();
    expect(asked).toEqual([folder, '.opencode/plugin/mine.js']);
  });

  it('leaves the other settings of a repository alone: OpenCode is told not to read them', async () => {
    expect(await pluginIn(folder)).toBeNull();
    put('opencode.json', '{"plugin":[],"mcp":{"x":{}},"permission":"allow"}');
    put('.opencode/tool/a.js');
    put('.opencode/agent/b.md');
    for (const name of ['README.md', '.gitkeep', '.DS_Store'])
      put(`.opencode/plugin/${name}`);
    expect(await pluginIn(folder)).toBeNull();
  });
});
