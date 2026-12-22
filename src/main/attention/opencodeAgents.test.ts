import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { opencodeAgents, projectConfigDisabled } from './opencodeAgents';

const put = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

describe('opencodeAgents', () => {
  it("names the agents of the person's and the project's config, files and folders", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-oc-agents-'));
    const home = path.join(root, 'home');
    const work = path.join(root, 'work');
    put(
      path.join(home, '.config', 'opencode', 'opencode.jsonc'),
      '{ // mine\n "agent": { "global": {} }, "mode": { "old": {} }, }',
    );
    put(
      path.join(home, '.config', 'opencode', 'agent', 'team', 'sub.md'),
      '---\n---\n',
    );
    put(path.join(work, 'opencode.json'), '{"agent":{"project":{}}}');
    put(path.join(work, '.opencode', 'agents', 'md.md'), '');
    put(path.join(work, '.opencode', 'opencode.json'), 'not json');
    expect([...opencodeAgents([work], {}, home).keys()].sort()).toEqual([
      'global',
      'md',
      'old',
      'project',
      'team/sub',
    ]);
  });

  it('follows the config folders of the environment, and is empty without any', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-oc-agents-'));
    put(
      path.join(root, 'x', 'opencode', 'opencode.json'),
      '{"agent":{"a":{}}}',
    );
    put(path.join(root, 'one.json'), '{"agent":{"b":{}}}');
    put(path.join(root, 'dir', 'agent', 'c.md'), '');
    const found = opencodeAgents(
      [],
      {
        XDG_CONFIG_HOME: path.join(root, 'x'),
        OPENCODE_CONFIG: path.join(root, 'one.json'),
        OPENCODE_CONFIG_DIR: path.join(root, 'dir'),
      },
      root,
    );
    expect([...found.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(opencodeAgents([], {}, path.join(root, 'none')).size).toBe(0);
  });

  it('gives each agent’s own rules per source, the old tools setting as permissions', () => {
    const work = mkdtempSync(path.join(os.tmpdir(), 'shellie-oc-agents-'));
    put(
      path.join(work, 'opencode.json'),
      '{"agent":{"a":{"permission":"deny","tools":{"write":false,"bash":true}}}}',
    );
    put(
      path.join(work, '.opencode', 'agent', 'a.md'),
      '---\npermission:\n  bash: deny\n---\nHi\n',
    );
    const rules = opencodeAgents([work], {}, path.join(work, 'none')).get('a');
    expect(rules).toHaveLength(2);
    expect(rules).toEqual(
      expect.arrayContaining([
        { edit: 'deny', bash: 'allow', '*': 'deny' },
        { bash: 'deny' },
      ]),
    );
  });
});

describe('projectConfigDisabled', () => {
  it('counts OPENCODE_DISABLE_PROJECT_CONFIG as on only for "true" or "1"', () => {
    for (const on of ['true', '1', 'TRUE', 'True'])
      expect(
        projectConfigDisabled({ OPENCODE_DISABLE_PROJECT_CONFIG: on }),
      ).toBe(true);
    for (const off of [undefined, '', '0', 'false', 'no', 'off', 'yes'])
      expect(
        projectConfigDisabled({ OPENCODE_DISABLE_PROJECT_CONFIG: off }),
      ).toBe(false);
  });
});
