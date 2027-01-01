import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeEvent, opencodeStep } from '../ask/steps';
import { AGENT } from '../agents/opencodeUnattended';
import { git } from '../test-helpers/gitRepo';
import { shimSafePrompt } from '../platform/windows';
import { rulePaths } from '../agents/claudeOutput';
import {
  claudeJobSettings,
  jobNote,
  pastProxy,
  startJobTools,
  whyLinked,
} from './jobTools';
import { templateFiles } from './templates';

let root: string;
let brain: string;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-tools-')),
  );
  brain = path.join(root, 'brain');
  fs.mkdirSync(path.join(brain, 'wiki'), { recursive: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const put = (p: string, text = 'x') => {
  fs.mkdirSync(path.dirname(path.join(brain, p)), { recursive: true });
  fs.writeFileSync(path.join(brain, p), text);
};
/** A link to a folder; on Windows a junction, which needs no rights. */
const link = (to: string, at: string) => {
  fs.mkdirSync(path.dirname(path.join(brain, at)), { recursive: true });
  fs.symlinkSync(to, path.join(brain, at), 'junction');
};

describe('the terminal of a brain', () => {
  // A job has rules of its own. These files are a person's, so a job's rules must not change them by accident.
  it.each([
    [
      '.claude/settings.json',
      'd88aa6fc001742c150caaa35f3e73da3356de8db8866a15df49d61cee3a59cf2',
    ],
    [
      'opencode.json',
      '736c4741d238f3fb3986ebec5ba641187cac6016863f2df0123ea6be02ee4534',
    ],
  ])('keeps its %s', (file, hash) => {
    const { content } = templateFiles('Acme').find((f) => f.path === file)!;
    expect(createHash('sha256').update(content).digest('hex')).toBe(hash);
  });
});

describe('a link in a brain', () => {
  const outside = (p: string) =>
    `This brain has a link that leads outside it: ${p}. Remove it, and the job can run.`;
  const closed = (p: string) =>
    `This brain has a link that leads to something only Shellie changes: ${p}. Remove it, and the job can run.`;

  it('is named when it leads outside, also deep down or to nothing', async () => {
    expect(await whyLinked(brain)).toBeNull();
    link(root, 'wiki/deep/out');
    expect(await whyLinked(brain)).toBe(outside('wiki/deep/out'));
    fs.rmSync(path.join(brain, 'wiki/deep'), { recursive: true });
    link(path.join(root, 'gone'), 'wiki/gone');
    expect(await whyLinked(brain)).toBe(outside('wiki/gone'));
  });

  it('is named when it leads to what a job may not change', async () => {
    put('.claude/settings.json');
    link(path.join(brain, '.claude'), 'wiki/set');
    expect(await whyLinked(brain)).toBe(closed('wiki/set'));
  });

  it('is named when it leads to a folder with such a file in it', async () => {
    // `pages/shellie-project.md` would be that page.
    link(path.join(brain, 'wiki'), 'pages');
    expect(await whyLinked(brain)).toBe(closed('pages'));
  });

  it('may lead to pages', async () => {
    put('reads/letters/a.md');
    link(path.join(brain, 'reads'), 'wiki/reads');
    expect(await whyLinked(brain)).toBeNull();
  });

  it.skipIf(process.platform === 'win32')(
    'may be a person’s own instructions for an agent',
    async () => {
      put('AGENTS.md');
      fs.symlinkSync('AGENTS.md', path.join(brain, 'CLAUDE.md'));
      expect(await whyLinked(brain)).toBeNull();
      // By this name a job could write them.
      fs.symlinkSync('../AGENTS.md', path.join(brain, 'wiki/a.md'));
      expect(await whyLinked(brain)).toBe(closed('wiki/a.md'));
    },
  );

  it.skipIf(process.platform === 'win32')('is a file too', async () => {
    fs.writeFileSync(path.join(root, 'x.md'), 'x');
    fs.symlinkSync(path.join(root, 'x.md'), path.join(brain, 'wiki/x.md'));
    expect(await whyLinked(brain)).toBe(outside('wiki/x.md'));
  });

  it('is not looked for in git’s own folder, the mirror and what OpenCode installs', async () => {
    for (const p of ['.git/x', '.mirror/x', '.opencode/node_modules/.bin/x'])
      link(root, p);
    expect(await whyLinked(brain)).toBeNull();
  });

  it('is told from a folder in the cloud, which a listing calls a link', async () => {
    put('wiki/cloud/a.md');
    const asLink = async (at: string) =>
      (await fs.promises.readdir(at, { withFileTypes: true })).map((e) =>
        e.name === 'cloud'
          ? Object.assign(Object.create(e) as fs.Dirent, {
              isDirectory: () => false,
              isFile: () => false,
              isSymbolicLink: () => true,
            })
          : e,
      );
    const look = { readdir: asLink, lstat: fs.promises.lstat };
    expect(await whyLinked(brain, look as never)).toBeNull();
    // And it is looked in.
    link(root, 'wiki/cloud/out');
    expect(await whyLinked(brain, look as never)).toBe(
      outside('wiki/cloud/out'),
    );
  });
});

describe('the tools of a job', () => {
  it('know whether git told what changed', async () => {
    git(root, 'init', '-q', '-b', 'main', brain);
    put('wiki/a.md');
    const tools = await startJobTools(brain, new AbortController().signal);
    const ask = async (...args: string[]) => {
      const res = await fetch(tools.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${tools.token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'git_read', arguments: { args } },
        }),
      });
      await res.json();
      return [tools.toldChanges(), tools.whyNothing()];
    };
    try {
      expect([tools.toldChanges(), tools.whyNothing()]).toEqual([false, null]);
      expect(await ask('log')).toEqual([
        false,
        'There are no commits yet, or the current branch cannot be read.',
      ]);
      git(brain, 'add', '-A');
      git(
        brain,
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t.t',
        'commit',
        '-qm',
        'x',
      );
      // A call that works makes up for one that was refused.
      expect(await ask('rev-parse', 'HEAD')).toEqual([false, null]);
      expect(await ask('show', 'HEAD')).toEqual([true, null]);
    } finally {
      await tools.close();
    }
  });

  it('say so when they cannot start', async () => {
    await expect(
      startJobTools('not/a/whole/path', new AbortController().signal),
    ).rejects.toThrow(/^Shellie could not start its tools for this job \(/);
  });

  it('are reached past a proxy, whatever is already kept from it', () => {
    expect(pastProxy({ NO_PROXY: 'a.test' }).NO_PROXY).toBe('a.test,127.0.0.1');
    expect(pastProxy({ NO_PROXY: '*' }).no_proxy).toBe('*');
  });

  it('come with word of what a page cannot be named', () => {
    for (const agent of ['claude', 'opencode'] as const)
      expect(jobNote(agent)).toContain(
        'A page cannot be named claude, agents or context: use a longer name, such as claude-code.',
      );
  });

  it('are told of in words that reach the agent whole on Windows too', () => {
    for (const agent of ['claude', 'opencode'] as const)
      expect(shimSafePrompt(jobNote(agent))).toBe(jobNote(agent));
  });

  it('come with settings that close the schema of the brain, and no page of that name', async () => {
    const { permissions } = (await claudeJobSettings(brain)) as {
      permissions: { deny: string[] };
    };
    expect(permissions.deny.filter((d) => d.includes('SCHEMA.md'))).toEqual(
      rulePaths(brain).map((d) => `Edit(${d}/SCHEMA.md)`),
    );
  });

  it('come with settings that start nothing a skill holds', async () => {
    expect(await claudeJobSettings(brain)).toMatchObject({
      disableSkillShellExecution: true,
    });
  });

  it('show in words what they did', () => {
    const claude = (name: string, input: object) =>
      claudeEvent(
        JSON.stringify({
          type: 'assistant',
          message: {
            content: [
              { type: 'tool_use', name: `mcp__shellie__${name}`, input },
            ],
          },
        }),
        brain,
      )?.step;
    const opencode = (name: string, input: object) =>
      opencodeStep(
        JSON.stringify({
          type: 'tool_use',
          part: {
            tool: `${AGENT}_${name}`,
            state: { status: 'completed', input },
          },
        }),
        brain,
      );
    for (const say of [claude, opencode]) {
      expect(say('remove_file', { path: 'wiki/a.md' })).toMatchObject({
        kind: 'edit',
        label: 'Removed wiki/a.md',
      });
      expect(say('git_read', { args: ['log'] })).toMatchObject({
        kind: 'read',
        label: 'Read the history',
      });
    }
  });
});
