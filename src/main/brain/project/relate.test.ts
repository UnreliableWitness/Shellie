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
import { jobSubject, RELATIONS_SUGGESTED_MESSAGE } from '../brainCommits';
import { BrainJobRunner, type BrainJobDeps } from '../jobs';
import { scaffoldBrain } from '../scaffold';
import {
  cleanSuggestions,
  createRelateHooks,
  lastRelateCost,
  NOTHING_SUGGESTED,
  relateRepositories,
} from './relate';
import {
  relateClaudeFlags,
  relateInput,
  relateOpencodePermission,
  type RelateInput,
} from './relateAgent';

const git = new GitClient();
const NOW = new Date('2026-12-20T12:00:00.000Z');
let dir: string;
let runners: BrainJobRunner[];

beforeEach(async () => {
  dir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-relate-')),
  );
  await scaffoldBrain(git, dir, 'Acme');
  runners = [];
});
afterEach(async () => {
  runners.forEach((r) => r.stop());
  await fs.rm(dir, { recursive: true, force: true });
});

const write = async (rel: string, text: string) => {
  const abs = path.join(dir, ...rel.split('/'));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text);
};
const read = (rel: string) =>
  fs.readFile(path.join(dir, ...rel.split('/')), 'utf8');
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
const status = async () =>
  (await git.run(dir, ['status', '--porcelain'])).trim();

const API = 'github.com/acme/api';
const WEB = 'github.com/acme/web';
const DOCS = 'github.com/acme/docs';
const INPUT: RelateInput = [
  { repository: API, folder: '/work/api', role: 'work' },
  { repository: WEB, folder: '/work/my web', role: null },
  { repository: DOCS, folder: null, role: null },
];

const suggestion = (over: Partial<RelationsFile['repositories'][number]>) => ({
  repository: API,
  read: true,
  role: null,
  summary: null,
  needs: [],
  relations: [],
  ...over,
});

const GOOD = {
  format: 1,
  at: '1999-01-01T00:00:00Z',
  repositories: [
    suggestion({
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
    }),
  ],
};

type Agent = (cwd: string) => Promise<void>;

/** A runner as main wires it for a relate job, with a stand-in agent that does what `agent` says in the brain folder. */
function setup(agent: Agent, over: Partial<BrainJobDeps> = {}) {
  const hooks = createRelateHooks({ git, brainDir: () => dir, now: () => NOW });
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
      await agent(o.cwd);
      return JSON.stringify({
        type: 'result',
        subtype: 'success',
        result: 'done',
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
  it('commits a file that fits, cleaned: only the repositories given, a line for one not read, Shellie’s time', async () => {
    const t = setup(() =>
      write(
        RELATIONS_FILE,
        JSON.stringify({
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
      ),
    );
    t.ask();
    await t.done();
    expect(t.ended[0]).toMatchObject({ status: 'done' });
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
    expect(kept.repositories[1]).toEqual(GOOD.repositories[0]);
    expect(kept.repositories[2]).toMatchObject({ read: false, role: null });
    // Counts only.
    expect(t.told[0]).toEqual({
      action: 'suggested',
      repositories: 3,
      read: 2,
      suggested: 2,
    });
  });

  it('gives Claude Code the folders to read and denies writing in them', async () => {
    const t = setup(() => write(RELATIONS_FILE, JSON.stringify(GOOD)));
    t.ask();
    await t.done();
    const args = t.calls[0].args;
    expect(args).toEqual(
      expect.arrayContaining([
        '--add-dir',
        '/work/api',
        '--add-dir',
        '/work/my web',
      ]),
    );
    for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
      expect(args).toContain(`${tool}(//work/my web/**)`);
    // Never the folder of a repository that is not here.
    expect(args.join(' ')).not.toContain('docs');
  });

  it('is refused and put back when the agent edits a page, also one of Shellie’s', async () => {
    await write(
      'wiki/shellie-repo-github-com-acme-api.md',
      '---\ntype: shellieRepository\n---\n# api\n',
    );
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: project pages']);
    const before = await head();
    const t = setup(async () => {
      await write(RELATIONS_FILE, JSON.stringify(GOOD));
      await write(
        'wiki/shellie-repo-github-com-acme-api.md',
        '---\ntype: shellieRepository\nrole: sample\n---\n# api\n',
      );
    });
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('failed');
    expect(t.ended[0].failedIn).toBe('output');
    expect(t.ended[0].error).toBe(
      'The pass changed wiki/shellie-repo-github-com-acme-api.md, which it may not; nothing it wrote was kept.',
    );
    expect(await head()).toBe(before);
    expect(await read('wiki/shellie-repo-github-com-acme-api.md')).toBe(
      '---\ntype: shellieRepository\n---\n# api\n',
    );
    expect(await exists(RELATIONS_FILE)).toBe(false);
    expect(await status()).toBe('');
    expect(t.told[0]).toBeNull();
  });

  it('refuses a file that does not fit its form, and removes it', async () => {
    const t = setup(() =>
      write(
        RELATIONS_FILE,
        JSON.stringify({
          ...GOOD,
          repositories: [
            suggestion({
              repository: WEB,
              needs: [{ tool: 'rm -rf /', range: '1', reason: 'x' }],
            }),
          ],
        }),
      ),
    );
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('failed');
    expect(t.ended[0].error).toMatch(
      /^The agent's suggestions do not fit their form \(.+ at repositories\.0\.needs\.0\.tool\); nothing was kept\.$/,
    );
    expect(await exists(RELATIONS_FILE)).toBe(false);
    expect(await status()).toBe('');
  });

  it('fails when the agent wrote nothing, and keeps an older file', async () => {
    await write(
      RELATIONS_FILE,
      JSON.stringify({ ...GOOD, at: NOW.toISOString() }),
    );
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', RELATIONS_SUGGESTED_MESSAGE]);
    const t = setup(async () => undefined);
    t.ask();
    await t.done();
    expect(t.ended[0].error).toBe(
      'The agent wrote no new suggestions; nothing was kept.',
    );
    expect(await exists(RELATIONS_FILE)).toBe(true);
  });

  it('with nothing to suggest removes the file and says so', async () => {
    const t = setup(() =>
      write(RELATIONS_FILE, JSON.stringify({ ...GOOD, repositories: [] })),
    );
    t.ask();
    await t.done();
    expect(t.ended[0].status).toBe('done');
    expect(t.ended[0].result).toContain(NOTHING_SUGGESTED);
    expect(await exists(RELATIONS_FILE)).toBe(false);
    expect(await status()).toBe('');
  });

  it('waits at the daily cap like other passes: the agent does not run', async () => {
    const t = setup(() => write(RELATIONS_FILE, JSON.stringify(GOOD)), {
      tokensToday: () => 600_000,
    });
    const job = t.ask();
    await vi.waitFor(() => expect(job.status).toBe('paused'));
    expect(t.calls).toHaveLength(0);
    expect(await exists(RELATIONS_FILE)).toBe(false);
  });

  it('a stopped pass leaves nothing behind', async () => {
    let release: (() => void) | null = null;
    const t = setup(async () => {
      await write(RELATIONS_FILE, JSON.stringify(GOOD));
      await new Promise<void>((res) => (release = res));
    });
    const job = t.ask();
    // The agent has written its file and waits.
    await vi.waitFor(() => expect(release).not.toBeNull(), { timeout: 10_000 });
    t.r.stopJob('b1', job.id);
    release!();
    await t.done();
    expect(t.ended[0].status).toBe('stopped');
    expect(await exists(RELATIONS_FILE)).toBe(false);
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

  it('lets OpenCode write only the file and read only the folders outside the brain', () => {
    const p = relateOpencodePermission(INPUT);
    expect(p.edit).toEqual({ '*': 'deny', [RELATIONS_FILE]: 'allow' });
    expect(p.external_directory).toEqual({
      '*': 'deny',
      '/work/api': 'allow',
      '/work/api/**': 'allow',
      '/work/my web': 'allow',
      '/work/my web/**': 'allow',
    });
    expect(p.bash['*']).toBe('deny');
    expect(p.webfetch).toBe('deny');
  });

  it('Claude Code flags name each folder as given and, on Windows, both drive forms', () => {
    const flags = relateClaudeFlags([
      { repository: API, folder: 'C:\\work\\api', role: null },
    ]);
    expect(flags.slice(0, 2)).toEqual(['--add-dir', 'C:\\work\\api']);
    expect(flags).toContain('Edit(//c/work/api/**)');
    expect(flags).toContain('Edit(//C:/work/api/**)');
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
