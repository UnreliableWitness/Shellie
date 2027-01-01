import { noCodexDeps } from '../test-helpers/codex';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  CLAUDE_PROTECTED,
  CLAUDE_PROTECTED_FOLDERS,
} from '../../shared/claudeProtected';
import { runWithInput } from '../agents/run';
import { BrainJobRunner } from '../brain/jobs';
import { templateFiles } from '../brain/templates';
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
import { ownOpencodeHome, STAND_IN_ONLY } from '../test-helpers/opencodeHome';
import { fakeModel, type Tool } from '../test-helpers/opencodeModel';
import { testPlatform } from '../test-helpers/shell';
import { withSettings } from '../test-helpers/writeGuard';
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
/** Of Shellie's own guard, for what OpenCode's rules do not look at. */
const GUARDED = 'Shellie does not allow this: ';
const isRefused = (said: string) =>
  said.includes(REFUSED) || said.includes(GUARDED);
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
    Object.assign(process.env, STAND_IN_ONLY);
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
    expect(no.filter((_, i) => !isRefused(said[i]))).toEqual([]);
    expect((await collect()).files).toEqual([...yes].sort());
  }, 120_000);

  it('refuses them in a patch too, and one refused file refuses the whole patch', async () => {
    const said = await answers('gpt-5', [
      patch('*** Add File: .npmrc', '+x'),
      patch('*** Add File: b.txt', '+x', '*** Add File: sub/.envrc', '+x'),
      patch('*** Delete File: .yarnrc'),
      patch('*** Add File: c.txt', '+x'),
    ]);
    expect(said.map(isRefused)).toEqual([true, true, true, false]);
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
    expect(no.filter((_, i) => !isRefused(said[i]))).toEqual([]);
    expect(isRefused(said.at(-1)!)).toBe(false);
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
      expect(no.filter((_, i) => !isRefused(said[i]))).toEqual([]);
      expect(isRefused(said.at(-1)!)).toBe(false);
      expect(fs.existsSync(path.join(work, '.opencode'))).toBe(false);
    }
  }, 120_000);

  it('reads nothing of git’s own in a worktree, for a bot and a dream', async () => {
    const dotGit = path.join(work, '.git');
    expect(fs.readFileSync(dotGit, 'utf8')).toContain('gitdir:');
    const dream = () =>
      dreamCall(opencode('m1'), {
        ...asked('m1'),
        what: 'propose',
        project: 'p1',
        worktree: work,
        dataDir: path.join(root, 'fix', 'out'),
      });
    for (const call of [undefined, dream]) {
      const said = await answers(
        'm1',
        [
          { name: 'read', args: { filePath: dotGit } },
          { name: 'grep', args: { pattern: 'gitdir', path: dotGit } },
          // Where it leads.
          {
            name: 'read',
            args: { filePath: path.join(repo, '.git', 'config') },
          },
          {
            name: 'grep',
            args: { pattern: 'bare', path: path.join(repo, '.git') },
          },
          write('read-me.txt'),
        ],
        call,
      );
      expect(said).toHaveLength(5);
      expect(said.slice(0, 4).join()).not.toMatch(/gitdir:|bare = /);
      expect(isRefused(said[4]!)).toBe(false);
    }
  }, 120_000);

  it('refuses a name in another case, on every system', async () => {
    const said = await answers('m1', [write('sub/.NPMRC'), write('c.txt')]);
    expect(said.map(isRefused)).toEqual([true, false]);
    expect(await collect()).toMatchObject({ files: ['c.txt'], left: [] });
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

  describe('where a patch moves a file to', () => {
    let at: string;
    let data: string;
    let brain: string;
    beforeEach(() => {
      const top = path.join(root, 'fix');
      at = path.join(top, 'work');
      data = path.join(top, 'out');
      brain = path.join(top, 'brain');
      fs.mkdirSync(path.join(top, 'else'));
      fs.mkdirSync(brain);
      for (const f of templateFiles('T')) {
        const file = path.join(brain, f.path);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, f.content);
      }
      git(brain, 'init', '-q', '-b', 'main');
      for (const d of [at, data, brain]) {
        fs.mkdirSync(path.join(d, 'wiki'), { recursive: true });
        fs.symlinkSync(
          path.join(top, 'else'),
          path.join(d, 'wiki', 'out'),
          process.platform === 'win32' ? 'junction' : 'dir',
        );
      }
    });

    const job = async (run = runWithInput) => {
      // With a link that leads outside the brain a job does not start (`jobs.test.ts`).
      fs.rmSync(path.join(brain, 'wiki', 'out'));
      const r = new BrainJobRunner({
        platform: { ...testPlatform(), ...opencode('gpt-5').platform },
        run,
        env: () => ({}),
        usedToday: () => 0,
        cap: () => 1_000_000,
        brainDir: () => brain,
        model: () => 'sonnet',
        agent: () => 'opencode',
        opencodeModel: () => 'lab/gpt-5',
        ...noCodexDeps,
        ready: () => true,
        onChange: () => undefined,
        commit: async () => undefined,
        beforeJob: async () => undefined,
        promptFor: async () => '/lint',
      } as ConstructorParameters<typeof BrainJobRunner>[0]);
      const j = r.enqueue('b1', 'lint', null);
      await vi.waitFor(() => expect(j.endedAt).not.toBeNull(), {
        timeout: 80_000,
      });
      r.stop();
      return j.error;
    };
    const jobDone = async () => expect(await job()).toBeNull();
    const dream =
      (over: { readOnlyWorktree?: true; brainPagesOnly?: true } = {}) =>
      () =>
        dreamCall(opencode('gpt-5'), {
          ...asked('gpt-5'),
          what: 'propose',
          project: 'p1',
          worktree: at,
          dataDir: data,
          brainWorktree: brain,
          ...over,
        });
    const bot = (edit: boolean) => () =>
      botCall(opencode('gpt-5'), {
        ...asked('gpt-5'),
        work: at,
        out: data,
        edit,
      });

    const EVERY = [
      '.opencode/plugin/x.js',
      '.OpenCode/plugin/x.js',
      '.git/x',
      '../else/x.md',
    ];
    const KINDS: [
      string,
      () => Promise<unknown>,
      { in: () => string; no: string[]; yes: string[] },
    ][] = [
      [
        'a brain job',
        jobDone,
        {
          in: () => brain,
          no: [
            'sources/x.md',
            'wiki/way-x.md',
            '.claude/x.md',
            '.mcp.json',
            'claude.md',
            'wiki/new/Agents.md',
          ],
          yes: ['wiki/new/x.md'],
        },
      ],
      [
        'a dream',
        dream(),
        {
          in: () => at,
          no: [
            'sub/hooks/x',
            '.husky/x',
            'sub/.claude/settings.local.json',
            '../brain/sources/x.md',
            '../brain/index2.md',
            '../brain/wiki/out/x.md',
            '../brain/wiki/claude.md',
            '../brain/wiki/new/AGENTS.md',
          ],
          yes: ['src/CLAUDE.md', '../data/x.md', '../brain/wiki/x.md'],
        },
      ],
      [
        'an ask about a dream',
        dream({ brainPagesOnly: true }),
        {
          in: () => data,
          no: ['../work/src/x.md', '../brain/sources/x.md'],
          yes: ['x.md', '../brain/wiki/x.md'],
        },
      ],
      [
        'the check of a dream',
        dream({ readOnlyWorktree: true }),
        {
          in: () => data,
          no: ['../work/src/x.md', '../brain/wiki/x.md'],
          yes: ['x.md'],
        },
      ],
      [
        'a bot that changes files',
        bot(true),
        {
          in: () => at,
          no: ['sub/.npmrc', 'sub/.NPMRC', '.husky/x', '../brain/wiki/x.md'],
          yes: ['src/x.md'],
        },
      ],
      [
        'a bot that writes a report',
        bot(false),
        {
          in: () => data,
          no: ['../work/src/x.md', '../brain/wiki/x.md'],
          yes: ['x.md'],
        },
      ],
    ];
    it.each(KINDS)(
      'is held to the rules of %s',
      async (_, call, o) => {
        const from = o.in();
        const linked = call === jobDone ? [] : ['wiki/out/x.md'];
        const no = [...EVERY, ...linked, ...o.no];
        const all = [...no, ...o.yes].map((to) =>
          path.join(from, to.replace('../data/', '../out/')),
        );
        // A plain patch first.
        const own = path.join(from, 'own.md');
        all.forEach((_to, i) =>
          fs.writeFileSync(path.join(from, `m${i}.md`), 'a\n'),
        );
        const said = await answers(
          'gpt-5',
          [
            patch(`*** Add File: ${own}`, '+x'),
            ...all.map((to, i) =>
              patch(
                `*** Update File: ${path.join(from, `m${i}.md`)}`,
                `*** Move to: ${to}`,
                '@@',
                '-a',
                '+b',
              ),
            ),
          ],
          call,
        );
        expect(said).toHaveLength(all.length + 1);
        expect(fs.existsSync(own)).toBe(true);
        const refused = said.slice(1).map((t) => t.includes(GUARDED));
        expect(all.filter((_to, i) => refused[i])).toEqual(
          all.slice(0, no.length),
        );
        // Short, with none of the rules.
        for (const t of said.filter((x) => x.includes(GUARDED)))
          expect(t.length).toBeLessThan(150);
        expect(all.map((to) => fs.existsSync(to))).toEqual(
          all.map((_to, i) => i >= no.length),
        );
        expect(
          all.map((_to, i) => fs.existsSync(path.join(from, `m${i}.md`))),
        ).toEqual(all.map((_to, i) => i < no.length));
      },
      120_000,
    );

    it('fails a run whose guard did not load, with nothing written', async () => {
      model.play([
        { tools: [patch('*** Add File: wiki/x.md', '+x')] },
        { text: 'done' },
      ]);
      const error = await job(
        withSettings((cmd, o) => {
          const { plugin, ...rest } = JSON.parse(
            cmd.env!.OPENCODE_CONFIG_CONTENT,
          );
          expect(plugin).toHaveLength(1);
          const env = {
            ...cmd.env,
            OPENCODE_CONFIG_CONTENT: JSON.stringify(rest),
          };
          return runWithInput({ ...cmd, env }, o);
        }),
      );
      expect(error).toContain('without Shellie’s guard');
      expect(fs.existsSync(path.join(brain, 'wiki', 'x.md'))).toBe(false);
    }, 120_000);
  });
});
