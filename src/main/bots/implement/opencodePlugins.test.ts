import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pluginBlock, pluginIn } from './opencodePlugins';

let folder: string;
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-plugins-'));
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));
const put = (name: string, text = '') => {
  const file = path.join(folder, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

describe('the OpenCode plugins of a repository', () => {
  it.each([
    ['.opencode/plugin/a.js', ''],
    ['.opencode/plugins/a.ts', ''],
    ['opencode.json', '{"plugin":["./b.js"]}'],
    ['opencode.jsonc', '{ /* ours */ "plugins": ["left-pad@1.3.0"], }'],
    ['.opencode/opencode.json', '{"plugins":["./b.js"]}'],
    ['.opencode/opencode.jsonc', '{"plugin":[["./b.js",{}]]}'],
    ['opencode.json', '{"plugin": not json'],
  ])('finds %s', async (name, text) => {
    put(name, text);
    expect(await pluginIn(folder)).toBe(name);
    expect(await pluginBlock('lab/m1', [{ name: 'shop', path: folder }])).toBe(
      `shop has an OpenCode plugin of its own (${name}), which could undo the limits Shellie sets. Choose Claude Code for this bot, or remove the plugin from the repository.`,
    );
    expect(
      await pluginBlock('claude-code:haiku', [{ name: 'shop', path: folder }]),
    ).toBeNull();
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
    put('.opencode/plugin/README.md');
    expect(await pluginIn(folder)).toBeNull();
  });
});
