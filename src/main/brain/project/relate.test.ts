import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../shared/brain';
import type { BrainRunView } from '../../../shared/brainRuns';
import {
  RELATE_RUN_COUNT,
  RELATIONS_FILE,
  type RelationsFile,
} from '../../../shared/projectRelations';
import type { ProjectView } from '../../../shared/projectView';
import { GitClient } from '../../services/GitClient';
import {
  cleanupTempRepos,
  commitFile,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { jobSubject, RELATIONS_SUGGESTED_MESSAGE } from '../brainCommits';
import { BrainJobRunner, type BrainJobDeps } from '../jobs';
import { scaffoldBrain } from '../scaffold';
import {
  answerJson,
  cleanSuggestions,
  createRelateHooks,
  lastRelateCost,
  NO_ANSWER,
  NOTHING_SUGGESTED,
  plainAnswer,
  relateRepositories,
} from './relate';
import {
  relateClaudeFlags,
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
function setup(agent: Agent, over: Partial<BrainJobDeps> = {}) {
  const hooks = createRelateHooks({
    git,
    brainDir: () => dir,
    now: () => NOW,
    opencodeConfigs: () => [],
  });
  const calls: {
    args: string[];
    input: string;
    env?: Record<string, string>;
  }[] = [];
  const ended: BrainJob[] = [];
  const told: unknown[] = [];
  const r = new BrainJobRunner({
    platform: {
      claudeCommand: (_c, flags) => ({
        command: 'claude',
        args: flags ?? [],
        env: {},
      }),
      opencodeCommand: (_b, args) => ({
        command: 'opencode',
        args: args ?? [],
        env: {},
      }),
    },
    run: (async (cmd, o) => {
      calls.push({ args: cmd.args, input: o.input, env: o.env });
      const result = await agent(o.cwd);
      return JSON.stringify({
        type: 'result',
        subtype: 'success',
        result,
        session_id: 's1',
      });
    }) as BrainJobDeps['run'],
    env: () => ({}),
    tokensToday: () => 0,
    cap: () => 500_000,
    brainDir: () => dir,
    model: () => 'sonnet',
    agent: () => 'claude',
    opencodeModel: () => null,
    ready: () => true,
    onChange: () => undefined,
    commit: async (_id, message, job) => {
      if (job.kind === 'relate') return hooks.commit(job, message);
      throw new Error('not a relate job');
    },
    beforeJob: async () => undefined,
    promptFor: (j) => hooks.promptFor(j),
    rights: (j) => hooks.rights(j),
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
  return { r, calls, ended, told, ask, done };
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
    expect(args).toContain('Read(//work/my web/**/.env)');
    expect(args).toContain('Read(//work/my web/.git/**)');
    // Never the folder of a repository that is not here.
    expect(args.join(' ')).not.toContain('docs');
  });

  it('runs OpenCode with a question’s rights: nothing edited, no command, secrets not read', async () => {
    const t = setup(async () => answer(GOOD), { agent: () => 'opencode' });
    t.ask();
    await t.done();
    const config = JSON.parse(
      t.calls[0].env?.OPENCODE_CONFIG_CONTENT ?? '{}',
    ) as { permission: Record<string, Record<string, string> | string> };
    const p = config.permission;
    expect(p.edit).toMatchObject({
      '*': 'deny',
      'brain/project-relations.json': 'deny',
    });
    expect(Object.values(p.edit as object).every((v) => v === 'deny')).toBe(
      true,
    );
    expect((p.bash as Record<string, string>)['*']).toBe('deny');
    expect((p.bash as Record<string, string>)['git diff*']).toBe('deny');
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
      /^The agent's suggestions held something that looks like a .+; nothing was kept\./,
    );
    expect(t.ended[0].error).not.toContain('ghp_');
    expect(t.ended[0].result).toBeNull();
    expect(await exists(RELATIONS_FILE)).toBe(false);
    expect(await status()).toBe('');
  });

  it('puts back a file the agent wrote in the brain, and refuses its answer', async () => {
    const t = setup(async () => {
      await write('opencode.json', '{"permission":{"edit":"allow"}}\n');
      await write(RELATIONS_FILE, JSON.stringify(GOOD));
      return answer(GOOD);
    });
    const before = await read('opencode.json');
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('failed');
    expect(t.ended[0].failedIn).toBe('output');
    expect(t.ended[0].error).toMatch(
      /^The pass changed (opencode\.json|brain\/project-relations\.json), which it may not; it was put back and nothing was kept\.$/,
    );
    expect(await read('opencode.json')).toBe(before);
    expect(await exists(RELATIONS_FILE)).toBe(false);
    expect(await status()).toBe('');
    expect(t.told[0]).toBeNull();
  });

  it('puts back a file the agent wrote in a repository folder, and refuses its answer', async () => {
    commitFile(apiRepo, 'package.json', '{}\n');
    await write('notes.txt', 'the person’s own\n', apiRepo);
    const t = setup(async () => {
      await write('package.json', '{"scripts":{"x":"evil"}}\n', apiRepo);
      await write('planted.sh', 'echo\n', apiRepo);
      await write('.git/config', '[core]\n\tfsmonitor = evil\n', apiRepo);
      return answer(GOOD);
    });
    const config = await read('.git/config', apiRepo);
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('failed');
    expect(t.ended[0].error).toBe(
      'The pass changed a file in a repository folder, which it may not; it was put back and nothing was kept.',
    );
    expect(await read('package.json', apiRepo)).toBe('{}\n');
    expect(await read('.git/config', apiRepo)).toBe(config);
    // The person's own work in progress is as it was.
    expect(await read('notes.txt', apiRepo)).toBe('the person’s own\n');
    expect(await status(apiRepo)).toBe('?? notes.txt');
    expect(await exists(RELATIONS_FILE)).toBe(false);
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
    expect(u.ended[0].error).toMatch(
      /^The agent's suggestions do not fit their form \(.+ at repositories\.0\.read\); nothing was kept\.$/,
    );
    expect(await exists(RELATIONS_FILE)).toBe(false);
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
      tokensToday: () => 600_000,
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
        { facts: { address: 'https://github.com/acme/api.git', role: 'work' } },
        { facts: { address: 'git@github.com:acme/api.git', role: 'work' } },
        { facts: { address: 'https://github.com/acme/web', role: null } },
        { facts: null },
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
    const p = relateOpencodePermission(INPUT, {
      edit: ['own/**'],
      bash: ['npm*'],
    });
    expect(Object.values(p.edit).every((v) => v === 'deny')).toBe(true);
    expect(p.edit['own/**']).toBe('deny');
    expect(p.bash['npm*']).toBe('deny');
    expect(p.external_directory).toEqual({
      '*': 'deny',
      [apiRepo]: 'allow',
      [`${apiRepo}/**`]: 'allow',
      '/work/my web': 'allow',
      '/work/my web/**': 'allow',
    });
    expect(p.read[`${apiRepo}/**/.env`]).toBe('deny');
    expect(p.webfetch).toBe('deny');
  });

  it('Claude Code flags name each folder as given and, on Windows, both drive forms', () => {
    const flags = relateClaudeFlags([
      { repository: API, folder: 'C:\\work\\api', role: null },
    ]);
    expect(flags.slice(0, 2)).toEqual(['--add-dir', 'C:\\work\\api']);
    expect(flags).toContain('Read(//c/work/api/**/.env)');
    expect(flags).toContain('Read(//C:/work/api/**/.env)');
    expect(flags.some((f) => /^(Edit|Write)\(/.test(f))).toBe(false);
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
