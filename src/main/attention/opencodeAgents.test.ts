import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { opencodeAgentNames } from './opencodeAgents';

const put = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

describe('opencodeAgentNames', () => {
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
    expect(opencodeAgentNames([work], {}, home)).toEqual([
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
    expect(
      opencodeAgentNames(
        [],
        {
          XDG_CONFIG_HOME: path.join(root, 'x'),
          OPENCODE_CONFIG: path.join(root, 'one.json'),
          OPENCODE_CONFIG_DIR: path.join(root, 'dir'),
        },
        root,
      ),
    ).toEqual(['a', 'b', 'c']);
    expect(opencodeAgentNames([], {}, path.join(root, 'none'))).toEqual([]);
  });
});
