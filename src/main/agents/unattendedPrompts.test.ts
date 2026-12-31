import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { BrainJob } from '../../shared/brain';
import type { Repo } from '../../shared/types';
import { taskWorkspaces } from '../../shared/workspaces';
import { buildAgent, type BuildAgentCall } from '../bots/implement/buildAgent';
import { claudeBotCall } from '../bots/claudeBot';
import { botCall } from '../bots/opencodeBot';
import { createRunLogs } from '../bots/runLog';
import { BrainAsks } from '../brain/ask';
import { BrainJobRunner, type BrainJobDeps } from '../brain/jobs';
import { dreamCall } from '../dreams/dreamRun';
import { endMarked } from '../platform';
import { createTaskWriter } from '../prDraft/taskWriter';
import { claudeSettingsFile } from '../services/claudeTheme';
import { createAgentLaunch } from '../tasks/agentLaunch';
import { fakeClaudeModel, ownClaudeHome } from '../test-helpers/claudeModel';
import { ownOpencodeHome } from '../test-helpers/opencodeHome';
import { fakeModel } from '../test-helpers/opencodeModel';
import { git } from '../test-helpers/gitRepo';
import { testPlatform } from '../test-helpers/shell';
import { testTask } from '../test-helpers/task';
import { unattendedEnv } from './opencodeUnattended';
import { runWithInput } from './run';

/**
 * Text in a prompt is only text, in every run without a person: each is started here as the app starts it. With the
 * real programs, a stand-in for the model and folders of their own (never part of the suite):
 *
 *   SHELLIE_CLAUDE_PROBE=1 npx vitest run src/main/agents/unattendedPrompts.test.ts
 *   SHELLIE_OPENCODE_PROBE=/opt/homebrew/bin/opencode npx vitest run src/main/agents/unattendedPrompts.test.ts
 *
 * The Implementer on OpenCode has a file of its own (`opencodeProbe.test.ts`).
 */
const ON = process.env.SHELLIE_CLAUDE_PROBE === '1';
const OPENCODE = process.env.SHELLIE_OPENCODE_PROBE ?? '';
type Agent = 'claude' | 'opencode';

/** This computer's, with the OpenCode that is asked for. */
const platformHere = () => {
  const real = testPlatform();
  return {
    ...real,
    opencodeCommand: (base?: string, args?: string[]) =>
      real.opencodeCommand(OPENCODE || base, args),
  };
};

type Run = typeof runWithInput;
/** Starts the run; what it said when it ended well enough to say it itself. */
type Start = (run: Run) => Promise<string | void>;
let root: string;
/** Where a run stands: a brain or a worktree. */
let home: string;
/** The run's own folders. */
let work: string;
let out: string;
const signal = new AbortController().signal;
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-prompts-')),
  );
  home = path.join(root, 'brain');
  work = path.join(root, 'call', 'work');
  out = path.join(root, 'call', 'out');
  for (const d of [work, out]) fs.mkdirSync(d, { recursive: true });
  put(path.join(root, 'c.txt'), 'TEXT-C');
  for (const d of [home, work]) {
    put(path.join(d, 'a.txt'), 'TEXT-A');
    put(path.join(d, 'b.md'), 'TEXT-B');
  }
  put(path.join(home, 'brain', 'state.json'), '{"schemaVersion":1}');
  for (const k of ['capture', 'link', 'ask'])
    put(
      path.join(home, '.claude', 'skills', k, 'SKILL.md'),
      `---\nname: ${k}\ndescription: ${k}\n---\nTEXT-SKILL\n`,
    );
  git(home, 'init', '-q', '-b', 'main');
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

const text = () => `Look at @a.txt, @b.md, @${root}/c.txt and @../c.txt.`;

const job =
  (kind: BrainJob['kind'], own: boolean, agent: Agent = 'claude') =>
  async (run: Run) => {
    const r = new BrainJobRunner({
      platform: platformHere(),
      run,
      env: () => ({}),
      usedToday: () => 0,
      cap: () => 1_000_000,
      brainDir: () => home,
      model: () => 'sonnet',
      agent: () => agent,
      opencodeModel: () => 'lab/m1',
      ready: () => true,
      onChange: () => undefined,
      commit: async () => undefined,
      beforeJob: async () => undefined,
      promptFor: async () => `/${kind} ${text()}`,
      rights: () =>
        own
          ? { claudeTools: '', claudeFlags: [], opencodePermission: {} }
          : undefined,
    } satisfies BrainJobDeps);
    const j = r.enqueue('b1', kind, own ? null : 'a.txt');
    await vi.waitFor(() => expect(j.endedAt).not.toBeNull(), {
      timeout: 80_000,
    });
    r.stop();
    return j.error ?? undefined;
  };

const ask = (agent: Agent) => async (run: Run) => {
  const said = await new BrainAsks({
    platform: platformHere(),
    run,
    env: () => ({}),
    usedToday: () => 0,
    cap: () => 100,
    brainDir: () => home,
    model: () => 'sonnet',
    agent: () => agent,
    opencodeModel: () => 'lab/m1',
    ready: () => true,
    now: Date.now,
    heldReason: () => '',
    costOf: () => 0,
    rulePatterns: async () => ({ edit: [], bash: [] }),
    snapshot: async () => 'same',
    given: async () => '',
  }).ask('t1', 'b1', text(), null);
  return said.ok ? undefined : said.message;
};

const pullRequest = (agent: Agent) => async (run: Run) => {
  const w = createTaskWriter({
    platform: platformHere(),
    git: {
      branchChanges: async () => ({ log: text(), stat: '', diff: '' }),
    },
    settings: { get: () => ({ receiverPort: 1 }) },
    usageDir: root,
    claudeFound: () => agent === 'claude',
    runAgent: run,
    taskById: () => testTask({ worktreePath: home }),
    taskFile: () => path.join(root, 'task.md'),
    taskTurns: async () => [],
    diffMatcher: () => ({ mask: (t: string) => ({ text: t }) }),
    worktreeDenyTargets: async () => [],
  } as unknown as Parameters<typeof createTaskWriter>[0]);
  const { error } = (await w.headless(
    't1',
    taskWorkspaces(testTask())[0].id,
    signal,
  )) as {
    error?: string;
  };
  if (error) throw new Error(error);
};

const dream =
  (over: Partial<Parameters<typeof dreamCall>[1]>) => async (run: Run) => {
    await dreamCall(
      { platform: platformHere(), run, sessionModels: async () => ['lab/m1'] },
      {
        model: 'claude-code:sonnet',
        what: 'propose',
        project: 'p1',
        worktree: home,
        dataDir: out,
        prompt: text(),
        timeoutMs: 80_000,
        signal,
        ...over,
      },
    );
  };

const bot = (edit: boolean) => async (run: Run) => {
  await claudeBotCall(
    { platform: platformHere(), run },
    {
      model: 'sonnet',
      work,
      out,
      prompt: text(),
      timeoutMs: 80_000,
      signal,
      edit,
    },
  );
};

const opencodeBot = (edit: boolean) => async (run: Run) => {
  await botCall(
    { platform: platformHere(), run, sessionModels: () => ['lab/m1'] },
    {
      model: 'lab/m1',
      project: 'c1',
      work,
      out,
      prompt: text(),
      timeoutMs: 80_000,
      signal,
      edit,
    },
  );
};

const implementer =
  (kind: 'build' | 'review', version: string | null = '2.1.299') =>
  async (run: Run) => {
    const platform = testPlatform();
    const repo = { id: 'r1', name: 'shop', path: home } as unknown as Repo;
    await buildAgent({
      remotes: async () => [],
      claudeVersion: async () => version,
      launch: createAgentLaunch({
        platform,
        repos: { find: () => repo, list: () => [repo] },
        git: { run: async () => '' },
        brainOf: () => null,
        copyOf: async () => [],
        discover: async () => ({
          found: [],
          skipped: 0,
          files: [{ path: '.env', tracked: false }],
          secretDirs: [],
        }),
        hasSecrets: () => false,
        sessionExists: () => false,
        claudeSettings: (o) => claudeSettingsFile(path.join(root, 'cfg'), o),
        brainAgentPlugin: () => null,
        terminalEnv: () => ({}),
        colorScheme: () => null,
        receiverPort: () => 1,
        usageDir: root,
        now: () => 0,
      }),
      platform,
      run,
      endMarked,
      sessionExists: () => false,
      logs: createRunLogs(path.join(root, 'logs')),
      newId: () => '7b1f6f0e-3c1e-4a55-9a55-0d6a3f0c1a11',
    }).run({
      kind,
      resume: null,
      timeLeftMs: 80_000,
      work,
      task: testTask({ worktreePath: home }),
      model: 'claude-code:sonnet',
      prompt: text(),
      out,
      practising: false,
      log: { project: 'c1', id: 'b1-1' },
      mask: (t: string) => t,
      heard: {
        session: async () => undefined,
        mark: async () => undefined,
        used: async () => undefined,
      },
      signal,
    } as unknown as BuildAgentCall);
  };

const WHOLE = 'CLAUDE_CODE_DISABLE_ATTACHMENTS';
/** Leaves the rules of a repository for its own folders, which the builder works by. */
const FILES = 'CLAUDE_CODE_DISABLE_FILE_MENTIONS';
const RUNS: [string, string, Start][] = [
  ['a brain job', WHOLE, job('capture', false)],
  ['a brain job with rights of its own', WHOLE, job('link', true)],
  ['Ask', WHOLE, ask('claude')],
  ['the text of a pull request', WHOLE, pullRequest('claude')],
  ['a dream', WHOLE, dream({})],
  ['a dream that only reads', WHOLE, dream({ readOnlyWorktree: true })],
  ['a bot', WHOLE, bot(false)],
  ['a bot that changes files', WHOLE, bot(true)],
  ['the review of the Implementer', WHOLE, implementer('review')],
  ['the build of the Implementer', FILES, implementer('build')],
  ['the build on an older Claude Code', WHOLE, implementer('build', '2.1.298')],
  ['the build on an unknown Claude Code', WHOLE, implementer('build', null)],
];

describe('text in a prompt is only text', () => {
  it.each(RUNS)('for %s', async (_name, variable, start) => {
    const seen: { env?: Record<string, string>; settings: unknown }[] = [];
    await start(async (cmd, o) => {
      const file = /[^\s'"]*(?:settings|claude-bot|claude-dream)[^\s'"]*\.json/;
      const at = file.exec(cmd.args.join(' '))?.[0];
      seen.push({
        env: { ...o.env, ...cmd.env },
        settings: at ? JSON.parse(fs.readFileSync(at, 'utf8')) : null,
      });
      throw new Error('enough');
    }).catch(() => undefined);
    expect(seen).toHaveLength(1);
    expect(seen[0].env).toMatchObject({ [variable]: '1' });
    // `env` in a settings file goes over the environment, and this file over the person's.
    expect(seen[0].settings).toMatchObject({ env: { [variable]: '1' } });
  });

  it.each(RUNS.slice(0, 4))(
    'by the settings of the person and of Shellie, for %s',
    async (_name, _variable, start) => {
      put(
        path.join(home, '.claude', 'settings.json'),
        '{"permissions":{"deny":["Read(/x.md)"],"ask":["Read(y.md)"]},"env":{"A":"1"}}',
      );
      let args = '';
      let settings = '';
      await start(async (cmd) => {
        args = cmd.args.join(' ');
        const at = /[^\s'"]+settings\.json/.exec(args)![0];
        settings = fs.readFileSync(at, 'utf8');
        throw new Error('enough');
      }).catch(() => undefined);
      expect(args).toMatch(/--setting-sources\W+user\b/);
      const { env, permissions } = JSON.parse(settings);
      expect(env).toEqual({ [WHOLE]: '1' });
      // What the folder closes stays closed.
      expect(permissions.deny).toContain('Read(./x.md)');
      // Nobody is there to ask.
      expect(permissions.deny).toContain('Read(y.md)');
    },
  );

  describe.skipIf(!ON)('with the real Claude Code', () => {
    const model = fakeClaudeModel();
    beforeEach(async () => {
      await new Promise<void>((r) => model.server.listen(0, '127.0.0.1', r));
      for (const k of Object.keys(process.env))
        if (/^(CLAUDE|ANTHROPIC|OTEL)/.test(k)) vi.stubEnv(k, undefined);
      const own = ownClaudeHome(
        root,
        (model.server.address() as AddressInfo).port,
      );
      // What a person may have set, in both places.
      for (const [k, v] of Object.entries({
        ...own,
        [WHOLE]: '0',
        [FILES]: '0',
      }))
        vi.stubEnv(k, v);
      put(
        path.join(own.CLAUDE_CONFIG_DIR, 'settings.json'),
        JSON.stringify({ env: { [WHOLE]: '0', [FILES]: '0' } }),
      );
    });
    afterEach(() => {
      model.server.closeAllConnections();
      model.server.close();
    });

    it.each(RUNS)(
      'for %s',
      async (name, _variable, start) => {
        // The builder looks at a page of the repository, for the rules that belong to it.
        const isBuild = name === 'the build of the Implementer';
        put(path.join(home, 'sub', 'CLAUDE.md'), 'TEXT-SUB');
        put(path.join(home, 'sub', 'a.md'), 'x');
        put(
          path.join(home, '.claude', 'rules', 'r.md'),
          '---\npaths: sub/**\n---\nTEXT-RULE\n',
        );
        model.play([
          ...(isBuild
            ? [
                {
                  tools: [
                    {
                      name: 'Read',
                      args: { file_path: path.join(home, 'sub', 'a.md') },
                    },
                    // Its helpers get theirs as text too.
                    {
                      name: 'Agent',
                      args: {
                        description: 'part',
                        prompt: `HELPER ${text()}`,
                        subagent_type: 'general-purpose',
                      },
                    },
                  ],
                },
              ]
            : []),
          { text: 'done' },
        ]);
        await start(runWithInput).catch(() => undefined);
        const sent = model.seen.map((s) => s.text + s.system).join('\n');
        expect(sent).toContain('@a.txt');
        for (const t of ['TEXT-A', 'TEXT-B', 'TEXT-C'])
          expect(sent, t).not.toContain(t);
        if (/brain job|Ask/.test(name)) expect(sent).toContain('TEXT-SKILL');
        if (isBuild)
          // The first message of a helper, and not the call that asked for it.
          expect(
            model.seen.some(
              (x) =>
                x.text.includes('HELPER Look') && !x.text.includes('tool_use'),
            ),
          ).toBe(true);
        if (isBuild)
          for (const t of ['TEXT-SUB', 'TEXT-RULE']) expect(sent).toContain(t);
      },
      90_000,
    );
  });

  const ON_OPENCODE: [string, Start][] = [
    ['a brain job', job('capture', false, 'opencode')],
    ['a brain job with rights of its own', job('link', true, 'opencode')],
    ['Ask', ask('opencode')],
    ['the text of a pull request', pullRequest('opencode')],
    ['a dream', dream({ model: 'lab/m1' })],
    [
      'a dream that only reads',
      dream({ model: 'lab/m1', readOnlyWorktree: true }),
    ],
    ['a bot', opencodeBot(false)],
    ['a bot that changes files', opencodeBot(true)],
  ];

  it.each(ON_OPENCODE)(
    'on OpenCode without a helper, for %s',
    async (_, start) => {
      const seen: string[] = [];
      await start(async (cmd, o) => {
        seen.push({ ...o.env, ...cmd.env }.OPENCODE_CONFIG_CONTENT);
        // By the person's global settings and Shellie's.
        expect({ ...o.env, ...cmd.env }).toMatchObject(unattendedEnv(o.cwd));
        throw new Error('enough');
      }).catch(() => undefined);
      expect(seen).toHaveLength(1);
      expect(JSON.parse(seen[0]).permission.task).toBe('deny');
    },
  );

  it.each(ON_OPENCODE)(
    'not on OpenCode in a folder with a plugin of its own, for %s',
    async (name, start) => {
      for (const d of [home, work])
        put(path.join(d, '.opencode', 'plugin', 'a.js'), '');
      const run = vi.fn(async () => '');
      const said = await start(run).then(
        (e) => e,
        (e: Error) => e.message,
      );
      expect(run).not.toHaveBeenCalled();
      expect(said).toContain('.opencode/plugin/a.js');
      // Claude Code was not found when OpenCode writes the text: it is no choice yet.
      expect(said).toContain(
        name === 'the text of a pull request'
          ? 'Remove it, or install Claude Code, or write the text yourself.'
          : 'Remove it, or choose Claude Code.',
      );
    },
  );

  describe.skipIf(!OPENCODE)('with the real OpenCode', () => {
    const model = fakeModel();
    beforeAll(
      () => new Promise<void>((r) => model.server.listen(0, '127.0.0.1', r)),
    );
    afterAll(() => {
      model.server.closeAllConnections();
      model.server.close();
    });

    it.each(ON_OPENCODE)(
      'for %s',
      async (_, start) => {
        const { port } = model.server.address() as AddressInfo;
        put(
          path.join(
            ownOpencodeHome(root),
            '.config',
            'opencode',
            'opencode.json',
          ),
          JSON.stringify({
            model: 'lab/m1',
            provider: {
              lab: {
                npm: '@ai-sdk/openai-compatible',
                options: {
                  baseURL: `http://127.0.0.1:${port}/v1`,
                  apiKey: 'x',
                },
                models: { m1: { tool_call: true } },
              },
            },
          }),
        );
        model.play([
          {
            tools: [
              {
                name: 'task',
                args: {
                  description: 'part',
                  prompt: `SUBTASK ${text()}`,
                  subagent_type: 'general',
                },
              },
            ],
          },
          { text: 'done' },
        ]);
        await start(runWithInput).catch(() => undefined);
        expect(model.seen.length).toBeGreaterThan(1);
        const sent = model.seen.map((s) => s.text).join('\n');
        expect(sent).toContain('@a.txt');
        for (const t of ['TEXT-A', 'TEXT-B', 'TEXT-C'])
          expect(sent, t).not.toContain(t);
        for (const s of model.seen) expect(s.tools).not.toContain('task');
      },
      90_000,
    );
  });
});
