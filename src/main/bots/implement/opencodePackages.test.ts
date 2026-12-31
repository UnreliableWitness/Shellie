import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isWindows } from '../../test-helpers/shell';
import {
  agentFile,
  narrowed,
  packageAgents,
  packageSkills,
  type Rules,
} from './opencodePackages';

let root: string;
let wt: string;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-packages-')),
  );
  wt = path.join(root, 'wt');
  fs.mkdirSync(wt);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const put = (rel: string, text: string) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

describe('the helpers of a repository', () => {
  it('are its own subagents, by name', async () => {
    put(
      'wt/.opencode/agents/reviewer.md',
      '---\ndescription: Reviews\ntools:\n  write: false\n---\nLook well.\n',
    );
    put('wt/.opencode/agent/team/sub.md', 'No frontmatter.\n');
    put('wt/.opencode/agents/talker.md', '---\nmode: primary\n---\nx\n');
    put('wt/.opencode/agents/off.md', '---\ndisable: true\n---\nx\n');
    // Names that are taken, and one that would be a pattern.
    for (const n of ['brain', 'build', 'shellie-builder', 'a b'])
      put(`wt/.opencode/agents/${n}.md`, 'x\n');
    put('wt2/.opencode/agents/reviewer.md', 'The second.\n');
    expect(await packageAgents([wt, path.join(root, 'wt2')])).toEqual([
      {
        name: 'team/sub',
        description: null,
        prompt: 'No frontmatter.',
        own: null,
      },
      {
        name: 'reviewer',
        description: 'Reviews',
        prompt: 'Look well.',
        own: { edit: 'deny' },
      },
    ]);
  });

  it.skipIf(isWindows)('are never what a link leads to elsewhere', async () => {
    put('outside/x.md', 'SECRET\n');
    put('outside/skills/s/SKILL.md', 'SECRET\n');
    fs.mkdirSync(path.join(wt, '.opencode/agents'), { recursive: true });
    fs.mkdirSync(path.join(wt, '.agents'));
    fs.symlinkSync(
      path.join(root, 'outside/x.md'),
      path.join(wt, '.opencode/agents/x.md'),
    );
    fs.symlinkSync(
      path.join(root, 'outside/skills'),
      path.join(wt, '.agents/skills'),
    );
    expect(await packageAgents([wt])).toEqual([]);
    expect(await packageSkills([wt])).toEqual([]);
  });

  it('has the skill folders that are there', async () => {
    put('wt/.agents/skills/a/SKILL.md', 'x');
    put('wt/.claude/skills/b/SKILL.md', 'x');
    expect(await packageSkills([wt])).toEqual([
      path.join(wt, '.agents/skills'),
      path.join(wt, '.claude/skills'),
    ]);
  });

  it('are written without a rule of their own', () => {
    const text = agentFile(
      {
        name: 'x',
        description: 'a\n---\npermission: allow',
        prompt: 'Do it.',
        own: { '*': 'allow' },
      },
      'lab/m1',
    );
    expect(text).toBe(
      '---\ndescription: "a\\n---\\npermission: allow"\nmode: subagent\nmodel: "lab/m1"\npermission:\n  "*": deny\n---\n\nDo it.\n',
    );
  });
});

describe('the rules of such a helper', () => {
  const most: Rules = {
    '*': 'deny',
    'own_*': 'allow',
    grep: 'allow',
    read: { '*': 'allow', '.env': 'deny' },
    edit: { '*': 'allow', '../**': 'deny', '../api/**': 'allow' },
    bash: { '*': 'allow', 'git push*': 'deny' },
    task: 'deny',
  };

  it('are never more than those of the builder’s own helper', () => {
    expect(narrowed(most, null)).toEqual(most);
    expect(narrowed(most, { '*': 'allow' })).toEqual(most);
    expect(
      narrowed(most, {
        read: { '.env': 'allow', '*': 'allow' },
        task: 'allow',
        bash: { 'git push*': 'allow' },
      }),
    ).toEqual(most);
  });

  it('are less where its file says so', () => {
    expect(narrowed(most, { edit: 'deny', bash: 'ask' })).toEqual({
      ...most,
      edit: 'deny',
      bash: 'deny',
    });
    // The last rule that fits counts.
    expect(narrowed(most, { '*': 'deny', read: 'allow' })).toEqual({
      '*': 'deny',
      'own_*': 'deny',
      grep: 'deny',
      read: most.read,
      edit: 'deny',
      bash: 'deny',
      task: 'deny',
    });
    const some = narrowed(most, {
      own_word: 'deny',
      bash: { '*': 'deny', 'git *': 'allow' },
      edit: { '*.md': 'deny' },
    });
    expect(some.own_word).toBe('deny');
    expect(Object.entries(some.bash)).toEqual([
      ['*', 'deny'],
      ['git *', 'allow'],
      ['git push*', 'deny'],
    ]);
    expect(Object.entries(some.edit)).toEqual([
      ...Object.entries(most.edit),
      ['*.md', 'deny'],
    ]);
  });
});
