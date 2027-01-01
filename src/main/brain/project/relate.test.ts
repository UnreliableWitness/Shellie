import { noCodexDeps } from '../../test-helpers/codex';
import { withSettings } from '../../test-helpers/writeGuard';
import { rulesIn } from '../../test-helpers/opencodeRules';
import { skillAsked } from '../../test-helpers/skillAsked';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../shared/brain';
import type { BrainRunView } from '../../../shared/brainRuns';
import {
  BRAIN_CHANGED,
  FOLDER_CHANGED,
  NO_ANSWER,
  RELATE_RUN_COUNT,
  RELATIONS_FILE,
  type RelationsFile,
} from '../../../shared/projectRelations';
import type { ProjectView } from '../../../shared/projectView';
import { GitClient } from '../../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  git as gitIn,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { jobSubject, RELATIONS_SUGGESTED_MESSAGE } from '../brainCommits';
import { BrainJobRunner, type BrainJobDeps, type JobRights } from '../jobs';
import { scaffoldBrain } from '../scaffold';
import {
  answerJson,
  cleanSuggestions,
  createRelateHooks,
  lastRelateCost,
  NOTHING_SUGGESTED,
  plainAnswer,
  relateRepositories,
} from './relate';
import {
  relateClaudeFlags,
  relateClaudeSettings,
  relateInput,
  relateOpencodePermission,
  type RelateInput,
} from './relateAgent';
import { readSuggestions } from './suggestions';

const git = new GitClient();
const NOW = new Date('2026-12-20T12:00:00.000Z');
let dir: string;
let apiRepo: string;
let runners: BrainJobRunner[];

beforeEach(async () => {
  dir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-relate-')),
  );
  await scaffoldBrain(git, dir, 'Acme');
  apiRepo = makeRepo('api');
  runners = [];
});
afterEach(async () => {
  runners.forEach((r) => r.stop());
  cleanupTempRepos();
  await fs.rm(dir, { recursive: true, force: true });
});

const write = async (rel: string, text: string, root = dir) => {
  const abs = path.join(root, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};
const read = (rel: string, root = dir) =>
  fs.readFile(path.join(root, ...rel.split('/')), 'utf8');
const exists = (rel: string) =>
  fs.access(path.join(dir, ...rel.split('/'))).then(
    () => true,
    () => false,
  );
const head = async () =>
  (await git.run(dir, ['log', '-1', '--format=%s'])).trim();
const headFiles = async () =>
  (await git.run(dir, ['show', '--name-only', '--format=', 'HEAD']))
    .split('\n')
    .filter(Boolean)
    .sort();
const status = async (root = dir) =>
  (await git.run(root, ['status', '--porcelain'])).trim();

const API = 'github.com/acme/api';
const WEB = 'github.com/acme/web';
const DOCS = 'github.com/acme/docs';
let INPUT: RelateInput;
beforeEach(() => {
  INPUT = [
    { repository: API, folder: apiRepo, role: 'work' },
    { repository: WEB, folder: '/work/my web', role: null },
    { repository: DOCS, folder: null, role: null },
  ];
});

const suggestion = (over: Partial<RelationsFile['repositories'][number]>) => ({
  repository: API,
  read: true,
  role: null,
  summary: null,
  needs: [],
  relations: [],
  ...over,
});

const GOOD_WEB = suggestion({
  repository: WEB,
  role: { value: 'work', reason: 'Its README says tasks change it.' },
  summary: { value: 'The shop front.', reason: 'The README.' },
  needs: [{ tool: 'node', range: '>=22', reason: 'package.json engines.' }],
  relations: [
    {
      relation: 'callsRepository',
      repository: API,
      reason: 'It calls the API.',
    },
  ],
});
const GOOD = { format: 1, repositories: [GOOD_WEB] };
/** An answer as an agent gives it: prose, then the JSON in a fenced block. */
const answer = (o: unknown) =>
  `I read the READMEs.\n\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;

/** What the stand-in agent does in its run (in the brain folder), and what it answers. */
type Agent = (cwd: string) => Promise<string>;

/** A runner as main wires it for a relate job, with a stand-in agent. */
function setup(
  agent: Agent,
  over: Partial<BrainJobDeps> = {},
  hooksGit: Pick<GitClient, 'run'> = git,
) {
  const hooks = createRelateHooks({
    git: hooksGit,
    brainDir: () => dir,
    now: () => NOW,
  });
  const calls: {
    args: string[];
    input: string;
    env?: Record<string, string>;
    /** What the run's `--settings` file held while it ran. */
    settings?: unknown;
  }[] = [];
  const ended: BrainJob[] = [];
  const told: unknown[] = [];
  const rights: (JobRights | undefined)[] = [];
  const r = new BrainJobRunner({
    platform: {
      claudeCommand: (_c, flags) => ({
        command: 'claude',
        args: flags ?? [],
        env: {},
      }),
      codexCommand: noCodexDeps.codexCommand,
      opencodeCommand: (_b, args) => ({
        command: 'opencode',
        args: args ?? [],
        env: {},
      }),
    },
    run: withSettings((async (cmd, o) => {
      const at = cmd.args.indexOf('--settings');
      calls.push({
        args: cmd.args,
        input: skillAsked(o.input),
        env: o.env,
        settings:
          at < 0
            ? undefined
            : JSON.parse(await fs.readFile(cmd.args[at + 1], 'utf8')),
      });
      const result = await agent(o.cwd);
      return JSON.stringify({
        type: 'result',
        subtype: 'success',
        result,
        session_id: 's1',
      });
    }) as BrainJobDeps['run']),
    env: () => ({}),
    usedToday: () => 0,
    cap: () => 500_000,
    brainDir: () => dir,
    model: () => 'sonnet',
    agent: () => 'claude',
    opencodeModel: () => null,
    ...noCodexDeps,
    ready: () => true,
    onChange: () => undefined,
    commit: async (_id, message, job) => {
      if (job.kind === 'relate') return hooks.commit(job, message);
      throw new Error('not a relate job');
    },
    beforeJob: async () => undefined,
    promptFor: (j) => hooks.promptFor(j),
    rights: (j) => {
      rights.push(hooks.rights(j));
      return rights.at(-1);
    },
    unattended: () => true,
    discard: (id) => hooks.discard(id),
    afterJob: (j) => {
      ended.push(j);
      told.push(hooks.afterJob(j));
    },
    ...over,
  });
  runners.push(r);
  const ask = () =>
    r.enqueue('b1', 'relate', null, {
      input: JSON.stringify(INPUT),
      byHand: true,
    });
  const done = () =>
    vi.waitFor(() => expect(ended).toHaveLength(1), { timeout: 10_000 });
  return { r, calls, ended, told, rights, ask, done };
}

describe('a relate pass with a stand-in agent', () => {
  it('Shellie writes the file from a good answer, cleaned, and commits it alone with its own subject', async () => {
    const t = setup(async () =>
      answer({
        ...GOOD,
        repositories: [
          ...GOOD.repositories,
          // Not given: dropped.
          suggestion({
            repository: 'github.com/acme/other',
            summary: { value: 'x', reason: 'y' },
          }),
          // Has a role already: its role suggestion is dropped.
          suggestion({
            role: { value: 'sample', reason: 'z' },
            summary: { value: 'The API.', reason: 'Its README.' },
          }),
        ],
      }),
    );
    t.ask();
    await t.done();
    expect(t.ended[0]).toMatchObject({ status: 'done' });
    // The answer is not kept: it may quote what the agent read.
    expect(t.ended[0].result).toBe('Suggestions for 2 repositories.');
    expect(t.calls[0].input).toBe(`/relate ${JSON.stringify(INPUT)}`);
    expect(await head()).toBe(RELATIONS_SUGGESTED_MESSAGE);
    expect(await headFiles()).toEqual([RELATIONS_FILE]);
    expect(await status()).toBe('');
    const kept = JSON.parse(await read(RELATIONS_FILE)) as RelationsFile;
    expect(kept.at).toBe(NOW.toISOString());
    expect(kept.repositories.map((r) => r.repository)).toEqual([
      API,
      WEB,
      DOCS,
    ]);
    expect(kept.repositories[0].role).toBeNull();
    expect(kept.repositories[0].summary?.value).toBe('The API.');
    expect(kept.repositories[1]).toEqual(GOOD_WEB);
    expect(kept.repositories[2]).toMatchObject({ read: false, role: null });
    // The view reads it: Shellie committed it.
    expect(await readSuggestions(git, dir, NOW)).toEqual(kept);
    expect(t.told[0]).toEqual({
      action: 'suggested',
      repositories: 3,
      read: 2,
      suggested: 2,
    });
  });

  it('runs Claude Code with reading tools only: no Bash, no Edit, no Write', async () => {
    const t = setup(async () => answer(GOOD));
    t.ask();
    await t.done();
    const args = t.calls[0].args;
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Glob,Grep');
    expect(args).toEqual(
      expect.arrayContaining([
        '--add-dir',
        apiRepo,
        '--add-dir',
        '/work/my web',
      ]),
    );
    const deny = (t.calls[0].settings as { permissions: { deny: string[] } })
      .permissions.deny;
    expect(deny).toContain('Read(//work/my web/**/.env)');
    expect(deny).toContain('Read(//work/my web/.git/**)');
    // Never the folder of a repository that is not here.
    expect(args.join(' ')).not.toContain('docs');
    expect(JSON.stringify(deny)).not.toContain('docs');
  });

  it('says which repositories the run may read', async () => {
    const t = setup(async () => answer(GOOD));
    t.ask();
    await t.done();
    expect(t.rights[0]!.repositories).toEqual(INPUT);
  });

  it('runs on the model for connections, and Activity says so', async () => {
    const t = setup(async () => answer(GOOD), {
      model: (_id, work) => (work === 'connections' ? 'haiku' : 'opus'),
    });
    t.ask();
    await t.done();
    const args = t.calls[0].args;
    expect(args[args.indexOf('--model') + 1]).toBe('haiku');
    expect(t.ended[0].ranOn).toBe('haiku');
  });

  it('keeps the command line short with 20 repositories: the rules go in a settings file', async () => {
    const many: RelateInput = Array.from({ length: 20 }, (_, i) => ({
      repository: `dev.azure.com/acme/project/repository-number-${i}`,
      folder: `C:\\Users\\someone\\source\\repos\\repository-number-${i}`,
      role: null,
    }));
    const t = setup(async () => answer(GOOD));
    t.r.enqueue('b1', 'relate', null, { input: JSON.stringify(many) });
    await t.done();
    const line = ['claude', ...t.calls[0].args]
      .map((a) => (a.includes(' ') ? `"${a}"` : a))
      .join(' ');
    expect(line.length).toBeLessThan(2000);
    expect(t.calls[0].args).not.toContain('--disallowedTools');
    const deny = (t.calls[0].settings as { permissions: { deny: string[] } })
      .permissions.deny;
    // Beside the brain's own rules: those for writing, and the two for git's folders.
    expect(deny.filter((r) => r.startsWith('Read('))).toHaveLength(
      20 * 2 * 18 + 2,
    );
  });

  it('runs OpenCode with a question’s rights: nothing edited, no command, secrets not read', async () => {
    const t = setup(async () => answer(GOOD), { agent: () => 'opencode' });
    t.ask();
    await t.done();
    const p = rulesIn(t.calls[0].env?.OPENCODE_CONFIG_CONTENT);
    expect(p).toMatchObject({
      '*': 'deny',
      edit: 'deny',
      bash: 'deny',
      glob: 'allow',
      grep: 'allow',
    });
    expect(p.task).toBe('deny');
    expect((p.read as Record<string, string>)['**/.env']).toBe('deny');
    expect(p.external_directory).toMatchObject({
      '*': 'deny',
      '/work/my web/**': 'allow',
    });
  });

  it('refuses an answer that holds a secret, and keeps nothing of it', async () => {
    const t = setup(async () =>
      answer({
        format: 1,
        repositories: [
          suggestion({
            repository: WEB,
            summary: {
              value: 'The shop front.',
              reason:
                'docker-compose.yml sets DB_PASSWORD=hunter2hunter2 and token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
            },
          }),
        ],
      }),
    );
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('failed');
    expect(t.ended[0].error).toMatch(
      /^The agent's answer held something that looks like a .+, so nothing of it was kept or shown\. Run it again\.$/,
    );
    expect(t.ended[0].error).not.toContain('ghp_');
    expect(t.ended[0].result).toBeNull();
    expect(await exists(RELATIONS_FILE)).toBe(false);
    expect(await status()).toBe('');
  });

  it('refuses an answer whose prose or an invented key holds a secret, though the suggestions would not', async () => {
    const TOKEN = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
    const t = setup(
      async () =>
        `I found ${TOKEN} in .env.\n\n${answer(GOOD).split('\n\n')[1]}`,
    );
    t.ask();
    await t.done();
    const u = setup(async () =>
      answer({
        ...GOOD,
        [TOKEN]: 1,
        repositories: [{ ...GOOD_WEB, [TOKEN]: 2 }],
      }),
    );
    u.ask();
    await u.done();
    for (const job of [t.ended[0], u.ended[0]]) {
      expect(job.status).toBe('failed');
      expect(job.error).toMatch(
        /^The agent's answer held something that looks like a GitHub token/,
      );
      expect(job.error).not.toContain('ghp_');
      expect(job.result).toBeNull();
    }
    expect(await exists(RELATIONS_FILE)).toBe(false);
  });

  it('puts back what a job may write in the brain, and refuses its answer without naming a path', async () => {
    const t = setup(async () => {
      await write('wiki/stray.md', 'x\n');
      await write(RELATIONS_FILE, JSON.stringify(GOOD));
      return answer(GOOD);
    });
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('failed');
    expect(t.ended[0].failedIn).toBe('output');
    expect(t.ended[0].error).toBe(BRAIN_CHANGED);
    expect(await exists('wiki/stray.md')).toBe(false);
    expect(await exists(RELATIONS_FILE)).toBe(false);
    expect(await status()).toBe('');
    expect(t.told[0]).toBeNull();
  });

  it('leaves alone a change in the brain no job could make: a person’s own file, a git setting Shellie’s sync wrote', async () => {
    const t = setup(async () => {
      await write('notes/mine.txt', 'my own\n');
      await git.run(dir, ['config', 'shellie.teams', 'on']);
      return answer(GOOD);
    });
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('done');
    expect(await read('notes/mine.txt')).toBe('my own\n');
    expect(
      (await git.run(dir, ['config', '--get', 'shellie.teams'])).trim(),
    ).toBe('on');
    expect(await headFiles()).toEqual([RELATIONS_FILE]);
  });

  it('refuses the answer when a repository folder changed during the pass, and never changes the folder back', async () => {
    commitFile(apiRepo, 'package.json', '{}\n');
    await write('notes.txt', 'the person’s own\n', apiRepo);
    const t = setup(async () => {
      await write('package.json', '{"scripts":{"x":"evil"}}\n', apiRepo);
      return answer(GOOD);
    });
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('failed');
    expect(t.ended[0].error).toBe(FOLDER_CHANGED);
    // Never put back or stashed: it may be the person's own work.
    expect(await read('package.json', apiRepo)).toBe(
      '{"scripts":{"x":"evil"}}\n',
    );
    expect(await read('notes.txt', apiRepo)).toBe('the person’s own\n');
    expect((await git.run(apiRepo, ['stash', 'list'])).trim()).toBe('');
    expect(await exists(RELATIONS_FILE)).toBe(false);
  });

  it('refuses the answer when git’s settings of a repository folder changed during the pass, and leaves them', async () => {
    const t = setup(async () => {
      await git.run(apiRepo, ['config', 'branch.main.remote', 'origin']);
      return answer(GOOD);
    });
    t.ask();
    await t.done();
    expect(t.ended[0].error).toBe(FOLDER_CHANGED);
    expect(
      (
        await git.run(apiRepo, ['config', '--get', 'branch.main.remote'])
      ).trim(),
    ).toBe('origin');
  });

  it('finds each folder’s git settings once: a status per folder after the pass, two before it', async () => {
    const folderRuns: string[][] = [];
    const counting = {
      run: (
        cwd: string,
        args: string[],
        o?: Parameters<GitClient['run']>[2],
      ) => {
        if (cwd !== dir) folderRuns.push(args);
        return git.run(cwd, args, o);
      },
    };
    const t = setup(async () => answer(GOOD), {}, counting);
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('done');
    // Two folders given: before the pass `rev-parse` and `status` each, after it `status` each. Before this, each pass
    // asked git for the settings file again: eight.
    expect(folderRuns).toHaveLength(6);
    expect(folderRuns.filter((a) => a.includes('rev-parse'))).toHaveLength(2);
  });

  it('reads a linked worktree (its .git is a file): a settings change there refuses, none keeps the answer', async () => {
    const wt = path.join(path.dirname(apiRepo), 'api-wt');
    gitIn(apiRepo, 'worktree', 'add', '-q', wt);
    INPUT[0] = { ...INPUT[0], folder: wt };
    const quiet = setup(async () => answer(GOOD));
    quiet.ask();
    await quiet.done();
    expect(quiet.ended[0].status).toBe('done');
    const t = setup(async () => {
      gitIn(wt, 'config', 'core.fsmonitor', 'evil');
      return answer(GOOD);
    });
    t.ask();
    await t.done();
    expect(t.ended[0].error).toBe(FOLDER_CHANGED);
  });

  it('reads a repository with a submodule entry and a large modified file without failing, and writes nothing there', async () => {
    const sha = gitIn(apiRepo, 'rev-parse', 'HEAD').trim();
    gitIn(
      apiRepo,
      'update-index',
      '--add',
      '--cacheinfo',
      `160000,${sha},vendor/lib`,
    );
    gitIn(apiRepo, 'commit', '-q', '-m', 'a submodule entry');
    commitFile(apiRepo, 'big.bin', 'x');
    await write('big.bin', 'y'.repeat(8 * 1024 * 1024), apiRepo);
    const t = setup(async () => answer(GOOD));
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('done');
    await expect(
      fs.access(path.join(apiRepo, '.git', 'index.lock')),
    ).rejects.toThrow();
    expect(gitIn(apiRepo, 'stash', 'list').trim()).toBe('');
  });

  it('keeps the answer when only an untracked file appeared in a repository folder (a build, an editor)', async () => {
    const t = setup(async () => {
      await write('dist/out.js', 'x\n', apiRepo);
      return answer(GOOD);
    });
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('done');
    expect(await read('dist/out.js', apiRepo)).toBe('x\n');
  });

  it('refuses an answer without its JSON, and one that does not fit the form', async () => {
    const t = setup(async () => 'I could not decide.');
    t.ask();
    await t.done();
    expect(t.ended[0].error).toBe(NO_ANSWER);
    const u = setup(async () =>
      answer({ format: 1, repositories: [{ repository: WEB, read: 'yes' }] }),
    );
    u.ask();
    await u.done();
    expect(u.ended[0].error).toBe(NO_ANSWER);
    expect(await exists(RELATIONS_FILE)).toBe(false);
  });

  it('never repeats a value or a key of an answer that does not fit the form, and leaves out keys it made up', async () => {
    const t = setup(async () =>
      answer({
        format: 1,
        repositories: [
          { ...GOOD_WEB, role: { value: 'leader-of-men', reason: 'x' } },
        ],
      }),
    );
    t.ask();
    await t.done();
    expect(t.ended[0].error).toBe(NO_ANSWER);
    expect(t.ended[0].error).not.toMatch(/leader|role|repositories/);
    const u = setup(async () =>
      answer({
        ...GOOD,
        invented: 'x',
        repositories: [
          {
            ...GOOD_WEB,
            mine: 1,
            relations: [{ ...GOOD_WEB.relations[0], extra: true }],
          },
        ],
      }),
    );
    u.ask();
    await u.done();
    expect(u.ended[0].status).toBe('done');
    const kept = JSON.parse(await read(RELATIONS_FILE)) as RelationsFile;
    expect(kept.repositories.find((r) => r.repository === WEB)).toEqual(
      GOOD_WEB,
    );
  });

  it('with nothing to suggest removes an older file and says so', async () => {
    await write(RELATIONS_FILE, '{}\n');
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', RELATIONS_SUGGESTED_MESSAGE]);
    const t = setup(async () => answer({ format: 1, repositories: [] }));
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('done');
    expect(t.ended[0].result).toBe(NOTHING_SUGGESTED);
    expect(await exists(RELATIONS_FILE)).toBe(false);
    expect(await status()).toBe('');
  });

  it('waits at the daily cap like other passes: the agent does not run', async () => {
    const t = setup(async () => answer(GOOD), {
      usedToday: () => 600_000,
    });
    const job = t.ask();
    await vi.waitFor(() => expect(job.status).toBe('paused'));
    expect(t.calls).toHaveLength(0);
  });

  it('never runs without its own rights', async () => {
    const t = setup(async () => answer(GOOD), { rights: () => undefined });
    t.ask();
    await t.done();
    expect(t.calls).toHaveLength(0);
    expect(t.ended[0].status).toBe('failed');
  });

  it('a stopped pass leaves nothing behind', async () => {
    let release: (() => void) | null = null;
    const t = setup(async () => {
      await write('wiki/stray.md', 'x\n');
      await new Promise<void>((res) => (release = res));
      return answer(GOOD);
    });
    const job = t.ask();
    await vi.waitFor(() => expect(release).not.toBeNull(), {
      timeout: 10_000,
    });
    t.r.stopJob('b1', job.id);
    release!();
    await t.done();
    expect(t.ended[0].status).toBe('stopped');
    expect(await exists('wiki/stray.md')).toBe(false);
    expect(await exists(RELATIONS_FILE)).toBe(false);
  });
});

describe('the answer made plain', () => {
  it('finds the last JSON block, else the whole answer', () => {
    expect(
      answerJson('x\n```json\n{"a":1}\n```\ny\n```json\n{"a":2}\n```'),
    ).toEqual({ a: 2 });
    expect(answerJson('{"a":3}')).toEqual({ a: 3 });
    expect(answerJson('no json')).toBeNull();
  });

  it('strips hidden characters, caps lengths and counts, and leaves out a need that reads like a command', () => {
    const out = plainAnswer({
      format: 1,
      repositories: [
        suggestion({
          summary: {
            value: `A\u202Eline\nwith\u0007marks ${'x'.repeat(400)}`,
            reason: 'r',
          },
          needs: [
            { tool: 'node', range: '>=22', reason: 'ok' },
            { tool: 'rm', range: '-rf /', reason: 'bad' },
            { tool: 'npm', range: 'install evil', reason: 'bad' },
            { tool: 'curl|sh', range: '1', reason: 'bad' },
            { tool: 'dotnet', range: '>=9.0.0-preview.1', reason: 'ok' },
          ],
          relations: Array.from({ length: 50 }, () => ({
            relation: 'callsRepository',
            repository: WEB,
            reason: 'r',
          })),
        }),
      ],
    }) as RelationsFile;
    const r = out.repositories[0];
    expect(r.summary?.value.startsWith('A line with marks x')).toBe(true);
    expect(r.summary?.value).toHaveLength(200);
    expect(r.needs.map((n) => n.tool)).toEqual(['node', 'dotnet']);
    expect(r.relations).toHaveLength(40);
  });
});

describe('the pass’s input and rights', () => {
  it('lists every repository with facts once, by identity, with its folder here', () => {
    const view = {
      repositories: [
        {
          facts: { address: 'https://github.com/acme/api.git', role: 'work' },
          identity: API,
        },
        {
          facts: { address: 'git@github.com:acme/api.git', role: 'work' },
          identity: API,
        },
        {
          facts: { address: 'https://github.com/acme/web', role: null },
          identity: WEB,
        },
        { facts: null, identity: null },
      ],
    } as unknown as ProjectView;
    expect(
      relateRepositories(
        view,
        new Map([
          [API, '/work/api'],
          [WEB, '/work/@web'],
        ]),
      ),
    ).toEqual([
      { repository: API, folder: '/work/api', role: 'work' },
      // A folder OpenCode would read as an attachment is not handed over.
      { repository: WEB, folder: null, role: null },
    ]);
  });

  it('skips a proposed repository the person left out: never read, never suggested for', () => {
    const view = {
      repositories: [
        {
          state: 'there',
          facts: { address: 'https://github.com/acme/api', role: 'work' },
          identity: API,
        },
        {
          state: 'proposed',
          facts: { address: 'https://github.com/acme/web', role: null },
          identity: WEB,
        },
      ],
    } as unknown as ProjectView;
    const folders = new Map([
      [API, '/work/api'],
      [WEB, '/work/web'],
    ]);
    expect(
      relateRepositories(view, folders, new Set([WEB])).map(
        (r) => r.repository,
      ),
    ).toEqual([API]);
    // A page in the brain is read whatever was left out before it was saved.
    expect(
      relateRepositories(view, folders, new Set([API])).map(
        (r) => r.repository,
      ),
    ).toEqual([API, WEB]);
  });

  it('refuses an input it cannot read', () => {
    expect(() => relateInput({ input: '[]' })).toThrow(
      'The repositories to read could not be read.',
    );
    expect(() =>
      relateInput({
        input: JSON.stringify([
          { repository: '`x`', folder: null, role: null },
        ]),
      }),
    ).toThrow();
    expect(relateInput({ input: JSON.stringify(INPUT) })).toEqual(INPUT);
  });

  it('lets OpenCode write nothing, run nothing, and read only the folders outside the brain', () => {
    const p = relateOpencodePermission(INPUT);
    expect(p).toMatchObject({ edit: 'deny', bash: 'deny' });
    // OpenCode matches paths with forward slashes, on Windows too.
    const api = apiRepo.replace(/\\/g, '/');
    expect(p.external_directory).toEqual({
      '*': 'deny',
      [api]: 'allow',
      [`${api}/**`]: 'allow',
      '/work/my web': 'allow',
      '/work/my web/**': 'allow',
    });
    expect(p.read[`${api}/**/.env`]).toBe('deny');
    expect(p.webfetch).toBe('deny');
  });

  it('Claude Code flags name each folder as given; its settings deny secrets in both drive forms on Windows', () => {
    const input: RelateInput = [
      { repository: API, folder: 'C:\\work\\api', role: null },
    ];
    expect(relateClaudeFlags(input)).toEqual(['--add-dir', 'C:\\work\\api']);
    const { deny } = relateClaudeSettings(input).permissions;
    expect(deny).toContain('Read(//c/work/api/**/.env)');
    expect(deny).toContain('Read(//C:/work/api/**/.env)');
    expect(deny.some((f) => /^(Edit|Write)\(/.test(f))).toBe(false);
  });

  it('the settings file holds exactly the rules the flags held before', () => {
    // Written out from what `relateClaudeFlags` gave as `--disallowedTools` values until 2026-12-21, for one Windows
    // folder (both drive forms): a change to the rules or their helpers shows here.
    const before = [
      'Read(//c/work/api/.git/**)',
      'Read(//c/work/api/**/.git/**)',
      'Read(//c/work/api/**/.env)',
      'Read(//c/work/api/**/.env.*)',
      'Read(//c/work/api/**/*.pem)',
      'Read(//c/work/api/**/*.key)',
      'Read(//c/work/api/**/*.pfx)',
      'Read(//c/work/api/**/*.p12)',
      'Read(//c/work/api/**/id_rsa*)',
      'Read(//c/work/api/**/id_ed25519*)',
      'Read(//c/work/api/**/.npmrc)',
      'Read(//c/work/api/**/.netrc)',
      'Read(//c/work/api/**/.pypirc)',
      'Read(//c/work/api/**/.git-credentials)',
      'Read(//c/work/api/**/*credentials*)',
      'Read(//c/work/api/**/*secret*)',
      'Read(//c/work/api/**/appsettings.*.json)',
      'Read(//c/work/api/**/local.settings.json)',
      'Read(//C:/work/api/.git/**)',
      'Read(//C:/work/api/**/.git/**)',
      'Read(//C:/work/api/**/.env)',
      'Read(//C:/work/api/**/.env.*)',
      'Read(//C:/work/api/**/*.pem)',
      'Read(//C:/work/api/**/*.key)',
      'Read(//C:/work/api/**/*.pfx)',
      'Read(//C:/work/api/**/*.p12)',
      'Read(//C:/work/api/**/id_rsa*)',
      'Read(//C:/work/api/**/id_ed25519*)',
      'Read(//C:/work/api/**/.npmrc)',
      'Read(//C:/work/api/**/.netrc)',
      'Read(//C:/work/api/**/.pypirc)',
      'Read(//C:/work/api/**/.git-credentials)',
      'Read(//C:/work/api/**/*credentials*)',
      'Read(//C:/work/api/**/*secret*)',
      'Read(//C:/work/api/**/appsettings.*.json)',
      'Read(//C:/work/api/**/local.settings.json)',
    ];
    expect(
      relateClaudeSettings([
        { repository: API, folder: 'C:\\work\\api', role: null },
        { repository: DOCS, folder: null, role: null },
      ]).permissions.deny,
    ).toEqual(before);
  });

  it('cleans relations: none to itself, none to a repository not given, each once', () => {
    const clean = cleanSuggestions(
      {
        format: 1,
        at: 'x',
        repositories: [
          suggestion({
            relations: [
              { relation: 'callsRepository', repository: API, reason: 'a' },
              { relation: 'callsRepository', repository: WEB, reason: 'b' },
              { relation: 'callsRepository', repository: WEB, reason: 'c' },
              {
                relation: 'dependsOnRepository',
                repository: 'gitlab.com/x/y',
                reason: 'd',
              },
            ],
          }),
        ],
      },
      INPUT,
      NOW.toISOString(),
    );
    expect(clean.repositories[0].relations).toEqual([
      { relation: 'callsRepository', repository: WEB, reason: 'b' },
    ]);
  });
});

describe('lastRelateCost', () => {
  const run = (over: Partial<BrainRunView>): BrainRunView => ({
    id: 'r',
    brainId: 'b1',
    channel: 'other',
    outcome: 'changed',
    startedAt: null,
    at: '2026-12-20T10:00:00Z',
    sessionId: null,
    byHand: true,
    agent: true,
    counts: { [RELATE_RUN_COUNT]: 1 },
    tokens: 0,
    costEur: 0,
    ...over,
  });
  it('is the last relate run with a figure; null with none', () => {
    expect(lastRelateCost([])).toBeNull();
    expect(lastRelateCost([run({})])).toBeNull();
    expect(
      lastRelateCost([
        run({ tokens: 100, costEur: 0.1 }),
        run({ tokens: 200, costEur: 0.2 }),
        run({ counts: {}, tokens: 999, costEur: 9 }),
        run({ outcome: 'waited', tokens: 5, costEur: 5 }),
      ]),
    ).toEqual({ tokens: 200, costEur: 0.2 });
  });
});

it('names its commit so a clash never runs it again', () => {
  expect(jobSubject({ kind: 'relate', source: null, input: '[]' })).toBe(
    RELATIONS_SUGGESTED_MESSAGE,
  );
});
