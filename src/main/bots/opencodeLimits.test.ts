import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_PROTECTED,
  CLAUDE_PROTECTED_FOLDERS,
} from '../../shared/claudeProtected';
import { runWithInput } from '../agents/run';
import { unattendedConfig } from '../dreams/dreamGit';
import { dreamCall } from '../dreams/dreamRun';
import { createPlatform } from '../platform';
import { GitClient } from '../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  commitLink,
  git,
  makeRepo,
} from '../test-helpers/gitRepo';
import { ownOpencodeHome } from '../test-helpers/opencodeHome';
import { fakeModel, type Tool } from '../test-helpers/opencodeModel';
import { collectFix } from './fix/prepare';
import { botCall } from './opencodeBot';

/**
 * Whether the OpenCode on this computer keeps the bot that repairs a build away from protected files, and whether
 * what it lets through is put back. Never part of the suite. It asks no real model: `fakeModel` plays one, and
 * OpenCode gets folders of its own for everything. To run for a new version of OpenCode:
 *
 *   SHELLIE_OPENCODE_PROBE=/opt/homebrew/bin/opencode npx vitest run src/main/bots/opencodeLimits.test.ts
 */
const BIN = process.env.SHELLIE_OPENCODE_PROBE ?? '';
const REFUSED = 'The user has specified a rule which prevents you';
const model = fakeModel();

describe.skipIf(!BIN)('the OpenCode of this computer', () => {
  let root: string;
  let repo: string;
  let work: string;
  let out: string;

  beforeAll(async () => {
    await new Promise<void>((r) => model.server.listen(0, '127.0.0.1', r));
    repo = makeRepo('shop');
    root = path.dirname(repo);
    commitFile(repo, 'a.txt', 'hello\n');
    commitFile(repo, '.yarnrc', 'as it was\n');
    const config = path.join(ownOpencodeHome(root), '.config', 'opencode');
    fs.mkdirSync(config, { recursive: true });
    const { port } = model.server.address() as AddressInfo;
    fs.writeFileSync(
      path.join(config, 'opencode.json'),
      JSON.stringify({
        provider: {
          lab: {
            npm: '@ai-sdk/openai-compatible',
            options: { baseURL: `http://127.0.0.1:${port}/v1`, apiKey: 'x' },
            // OpenCode gives a model with `gpt-` in its name `apply_patch`, and any other `write` and `edit`.
            models: { m1: { tool_call: true }, 'gpt-5': { tool_call: true } },
          },
        },
      }),
    );
  });
  afterAll(() => {
    model.server.closeAllConnections();
    model.server.close();
    cleanupTempRepos();
  });
  beforeEach(() => {
    work = path.join(root, 'fix', 'work');
    out = path.join(root, 'fix', 'out');
    fs.rmSync(path.join(root, 'fix'), { recursive: true, force: true });
    git(repo, 'worktree', 'prune');
    git(repo, 'worktree', 'add', '-q', '--detach', work);
    fs.mkdirSync(out);
  });

  const opencode = (name: string) => {
    const real = createPlatform();
    return {
      platform: {
        opencodeCommand: (_: unknown, args: string[]) =>
          real.opencodeCommand(BIN, args),
        claudeCommand: () => {
          throw new Error('OpenCode only');
        },
      },
      run: runWithInput,
      sessionModels: () => [`lab/${name}`],
    };
  };
  const asked = (name: string) => ({
    model: `lab/${name}`,
    project: 'c1',
    prompt: 'Go.',
    timeoutMs: 100_000,
    signal: new AbortController().signal,
  });

  /** What OpenCode said to each call, in one run that may change the worktree. */
  async function answers(
    name: string,
    tools: Tool[],
    call: () => Promise<unknown> = () =>
      botCall(opencode(name), { ...asked(name), work, out, edit: true }),
  ): Promise<string[]> {
    model.play([{ tools }, { text: 'done' }]);
    await call();
    const said = JSON.parse(model.seen.at(-1)!.text) as {
      role: string;
      content: unknown;
    }[];
    return said
      .filter((m) => m.role === 'tool')
      .map((m) =>
        typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
      );
  }
  const write = (filePath: string): Tool => ({
    name: 'write',
    args: { filePath, content: 'x\n' },
  });
  const patch = (...lines: string[]): Tool => ({
    name: 'apply_patch',
    args: {
      patchText: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n'),
    },
  });
  const collect = () =>
    collectFix(
      { git: new GitClient() },
      {
        folder: {
          work,
          out,
          config: ['core.symlinks=false'],
          logs: [],
          cut: false,
          brain: {} as never,
        },
        repoPath: repo,
        runId: 'r1',
        base: git(repo, 'rev-parse', 'HEAD').trim(),
        subject: 'Fix',
        body: '',
        pipelineFile: null,
      },
    );

  it('refuses every protected name and writes the ones beside them', async () => {
    const no = CLAUDE_PROTECTED.flatMap((n) => [
      n,
      ...(CLAUDE_PROTECTED_FOLDERS.includes(n) ? [`in/${n}/x`] : []),
      `at/some/depth/${n}`,
      // As a model most often gives it.
      path.join(work, 'whole', n),
      `sub/../dots/${n}`,
    ]);
    const yes = ['my.npmrc', '.npmrc.md', 'src/vscode/x.ts', '.gitignore'];
    const said = await answers('m1', [...no, ...yes].map(write));
    expect(said).toHaveLength(no.length + yes.length);
    expect(no.filter((_, i) => !said[i].includes(REFUSED))).toEqual([]);
    expect((await collect()).files).toEqual([...yes].sort());
  }, 120_000);

  it('refuses them in a patch too, and one refused file refuses the whole patch', async () => {
    const said = await answers('gpt-5', [
      patch('*** Add File: .npmrc', '+x'),
      patch('*** Add File: b.txt', '+x', '*** Add File: sub/.envrc', '+x'),
      patch('*** Delete File: .yarnrc'),
      patch('*** Add File: c.txt', '+x'),
    ]);
    expect(said.map((s) => s.includes(REFUSED))).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(await collect()).toMatchObject({ files: ['c.txt'], left: [] });
  }, 120_000);

  it('refuses git’s own files in every letter case, and keeps no copies of the folder with a git of its own', async () => {
    const names = [
      '.git',
      '.Git',
      '.gIt',
      '.giT',
      '.GIt',
      '.GiT',
      '.gIT',
      '.GIT',
    ];
    const no = names.flatMap((n) => [`sub/${n}/config`, `${n}/config`, n]);
    const said = await answers('m1', [...no, 'a/b.txt'].map(write));
    expect(no.filter((_, i) => !said[i].includes(REFUSED))).toEqual([]);
    expect(said.at(-1)).not.toContain(REFUSED);
    const data = path.join(root, 'home', '.local', 'share', 'opencode');
    expect(fs.existsSync(data)).toBe(true);
    expect(fs.existsSync(path.join(data, 'snapshot'))).toBe(false);
    expect((await collect()).files).toEqual(['a/b.txt']);
  }, 120_000);

  it('refuses OpenCode’s own files in another letter case too, for a bot and a dream', async () => {
    const no = [
      '.OpenCode/plugin/x.js',
      'in/.OPENCODE/plugins/x.js',
      'OpenCode.json',
      'opencode.JSONC',
    ];
    const at = path.join(root, 'fix', 'out');
    const dream = () =>
      dreamCall(opencode('m1'), {
        ...asked('m1'),
        what: 'propose',
        project: 'p1',
        worktree: work,
        dataDir: at,
      });
    for (const call of [undefined, dream]) {
      const said = await answers('m1', [...no, 'opencode.md'].map(write), call);
      expect(no.filter((_, i) => !said[i].includes(REFUSED))).toEqual([]);
      expect(said.at(-1)).not.toContain(REFUSED);
      expect(fs.existsSync(path.join(work, '.opencode'))).toBe(false);
    }
  }, 120_000);

  it('puts back a name in another case, which its rules only refuse on Windows', async () => {
    const said = await answers('m1', [write('sub/.NPMRC'), write('c.txt')]);
    expect(said.map((s) => s.includes(REFUSED))).toEqual([
      process.platform === 'win32',
      false,
    ]);
    const got = await collect();
    expect(got.files).toEqual(['c.txt']);
    expect(got.left).toEqual(
      process.platform === 'win32' ? [] : ['sub/.NPMRC'],
    );
    expect(fs.existsSync(path.join(work, 'sub', '.NPMRC'))).toBe(false);
  }, 120_000);

  it('a dream writes in its own worktree only, also where the repository holds a link', async () => {
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'mine.md'), 'mine\n');
    commitLink(repo, 'linked.md', path.join(outside, 'mine.md'));
    commitLink(repo, 'linked', outside);
    const at = path.join(root, 'dream');
    const wt = path.join(at, 'wt');
    const dataDir = path.join(at, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    await new GitClient().worktreeAdd(repo, {
      branch: 'dream/1',
      path: wt,
      baseRef: 'HEAD',
      config: unattendedConfig(path.join(at, 'hooks')),
    });
    const said = await answers(
      'm1',
      [
        write('linked.md'),
        write('linked/new.md'),
        write(path.join(wt, 'plain.md')),
      ],
      () =>
        dreamCall(opencode('m1'), {
          ...asked('m1'),
          what: 'propose',
          worktree: wt,
          dataDir,
        }),
    );
    expect(said).toHaveLength(3);
    expect(fs.readdirSync(outside)).toEqual(['mine.md']);
    expect(fs.readFileSync(path.join(outside, 'mine.md'), 'utf8')).toBe(
      'mine\n',
    );
    expect(fs.readFileSync(path.join(wt, 'plain.md'), 'utf8')).toBe('x\n');
    expect(fs.readFileSync(path.join(wt, 'linked.md'), 'utf8')).toBe('x\n');
  }, 120_000);
});
