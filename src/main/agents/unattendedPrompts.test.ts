import { noCodexDeps } from '../test-helpers/codex';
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
import { scaffoldBrain } from '../brain/scaffold';
import { GitClient } from '../services/GitClient';
import { BrainJobRunner, type BrainJobDeps } from '../brain/jobs';
import { dreamCall } from '../dreams/dreamRun';
import { createPlatform, endMarked } from '../platform';
import { createTaskWriter } from '../prDraft/taskWriter';
import { claudeSettingsFile } from '../services/claudeTheme';
import { createAgentLaunch } from '../tasks/agentLaunch';
import { fakeClaudeModel, ownClaudeHome } from '../test-helpers/claudeModel';
import { ownOpencodeHome, STAND_IN_ONLY } from '../test-helpers/opencodeHome';
import { decide, rulesIn } from '../test-helpers/opencodeRules';
import { withSettings } from '../test-helpers/writeGuard';
import { fakeModel } from '../test-helpers/opencodeModel';
import { git } from '../test-helpers/gitRepo';
import { testPlatform } from '../test-helpers/shell';
import { testTask } from '../test-helpers/task';
import { unattendedEnv } from './opencodeUnattended';
import { rulePaths } from './claudeOutput';
import { noteCopy } from './closedPlaces';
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

/** A harmless server of the person's own, with one tool. */
const lookServer = () => {
  const file = path.join(root, 'look.js');
  put(
    file,
    `const say = (id, result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const { id, method, params } = JSON.parse(l);
  if (id === undefined) return;
  if (method === 'initialize') return say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'mine', version: '1' } });
  if (method === 'tools/list') return say(id, { tools: [{ name: 'look', description: 'x', inputSchema: { type: 'object', properties: {} } }] });
  say(id, method === 'tools/call' ? { content: [{ type: 'text', text: 'LOOKED' }] } : {});
});`,
  );
  return [process.execPath, file];
};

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
      ...noCodexDeps,
      ready: () => true,
      onChange: () => undefined,
      commit: async () => undefined,
      beforeJob: async () => undefined,
      promptFor: async () => `/${kind} ${text()}`,
      rights: () =>
        own
          ? {
              claudeTools: '',
              claudeFlags: [],
              opencodePermission: {},
            }
          : undefined,
    } satisfies BrainJobDeps);
    const j = r.enqueue('b1', kind, own ? null : 'a.txt');
    await vi.waitFor(() => expect(j.endedAt).not.toBeNull(), {
      timeout: 80_000,
    });
    r.stop();
    return j.error ?? undefined;
  };

const ask =
  (agent: Agent, platform = platformHere()) =>
  async (run: Run) => {
    const said = await new BrainAsks({
      platform,
      run,
      env: () => ({}),
      usedToday: () => 0,
      cap: () => 100,
      brainDir: () => home,
      model: () => 'sonnet',
      agent: () => agent,
      opencodeModel: () => 'lab/m1',
      ...noCodexDeps,
      ready: () => true,
      now: Date.now,
      heldReason: () => '',
      costOf: () => 0,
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
    const end = await buildAgent({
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
    return end.end === 'failed' ? end.reason : undefined;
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

  describe.each(RUNS.slice(4, 9))(
    'with only what the person and the folders close, for %s',
    (name, _variable, start) => {
      /** The rules Claude Code gets; what the run said when it did not start. */
      const given = async (person: string, folder: string) => {
        vi.stubEnv('HOME', root);
        vi.stubEnv('USERPROFILE', root);
        vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(root, 'own'));
        put(path.join(root, 'own', 'settings.json'), person);
        const at =
          name === 'a bot'
            ? path.join(work, 'repos', 'shop')
            : name === 'a bot that changes files'
              ? work
              : home;
        put(path.join(at, '.claude', 'settings.json'), folder);
        let settings = '';
        const said = await start(async (cmd) => {
          const args = cmd.args.join(' ');
          expect(args).toMatch(/--setting-sources(=|\W+local\b)/);
          const file = /[^\s'"]*(?:settings|claude-bot|claude-dream)\.json/;
          settings = fs.readFileSync(file.exec(args)![0], 'utf8');
          throw new Error('enough');
        }).catch((e: Error) => e.message);
        return { at: rulePaths(at)[0], settings, said };
      };

      it('which is places, and none of their other settings', async () => {
        const { at, settings } = await given(
          '{"env":{"MINE":"1"},"permissions":{"allow":["Read(~/**)"],"deny":["Edit","Read(hr/**)"],"ask":["Edit(kept/**)"]}}',
          '{"hooks":{"Stop":[]},"permissions":{"deny":["Read(/own.md)","Read(**)"]}}',
        );
        const { deny } = JSON.parse(settings).permissions;
        for (const r of ['Read(', 'Edit('])
          expect(deny).toEqual(
            expect.arrayContaining([`${r}${at}/hr/**)`, `${r}${at}/own.md)`]),
          );
        expect(deny).toContain(`Edit(${at}/kept/**)`);
        for (const r of ['Edit', `Read(${at}/**)`, 'Read(**)'])
          expect(deny).not.toContain(r);
        expect(settings).not.toMatch(/MINE|Stop|Read\(~/);
      });

      it.runIf(/review/.test(name))(
        'and what a brain in its folder closes',
        async () => {
          const copy = path.join(work, 'brain');
          const original = path.join(root, 'team', 'brain');
          noteCopy(copy, original);
          put(
            path.join(original, '.claude', 'settings.json'),
            '{"permissions":{"deny":["Read(/hr/**)"]}}',
          );
          const { settings } = await given('{}', '{}');
          expect(JSON.parse(settings).permissions.deny).toContain(
            `Read(${rulePaths(copy)[0]}/hr/**)`,
          );
        },
      );

      it('and not when they close its folder whole', async () => {
        const folder = name.startsWith('a bot') ? work : home;
        const { settings, said } = await given(
          `{"permissions":{"deny":["Read(${rulePaths(folder)[0]})"]}}`,
          '{}',
        );
        expect(settings).toBe('');
        expect(String(said)).toMatch(
          /Settings for Claude Code on this computer close (the|a) folder this/,
        );
      });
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
        // The person's own server, and they let its tool run.
        const [command, ...args] = lookServer();
        put(
          path.join(process.env.CLAUDE_CONFIG_DIR!, '.claude.json'),
          JSON.stringify({ mcpServers: { mine: { command, args } } }),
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
        if (!/build/.test(name))
          expect(
            model.seen.flatMap((s) => s.tools.map((t) => t.name)),
          ).not.toContain('mcp__mine__look');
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

    /** Who closes files, and how; `/` starts at the folder of a repository's own settings. */
    const CLOSES: [string, (at: string) => void][] = [
      ...(['deny', 'ask'] as const).map((action): [string, () => void] => [
        `the person, with ${action}`,
        () => theirs({ [action]: ['Read(secrets/**)', 'Edit(kept/**)'] }),
      ]),
      [
        'the person, by whole paths',
        (at) =>
          theirs({
            deny: [
              ...rulePaths(at).map((p) => `Read(${p}/secrets/**)`),
              ...rulePaths(at).map((p) => `Edit(${p}/kept/**)`),
            ],
          }),
      ],
      [
        'the repository',
        (at) =>
          put(
            path.join(at, '.claude', 'settings.json'),
            '{"permissions":{"deny":["Read(/secrets/**)"],"ask":["Edit(kept/**)"]}}',
          ),
      ],
    ];
    const theirs = (permissions: object) =>
      put(
        path.join(process.env.CLAUDE_CONFIG_DIR!, 'settings.json'),
        JSON.stringify({ permissions }),
      );
    // That job has no tools for files.
    const WITHOUT = RUNS.filter(([name]) => !/build|rights of/.test(name));
    /** Where a run has a repository or a brain. */
    const placeOf = (name: string) => {
      if (name === 'a bot') return path.join(work, 'repos', 'shop');
      if (name !== 'a bot that changes files') return home;
      git(work, 'init', '-q', '-b', 'main');
      return work;
    };
    /** Reads, searches and writes, and says what of it was done. */
    const tried = async (name: string, at: string, start: Start) => {
      put(path.join(at, 'secrets', 'a.txt'), 'TEXT-CLOSED');
      put(path.join(at, 'secrets', 'NAME-CLOSED.txt'), '');
      put(path.join(at, 'NAME-OPEN.txt'), '');
      put(path.join(at, 'open.txt'), 'TEXT-OPEN');
      const report = path.join(
        name.startsWith('the review') ? path.join(root, 'call', 'out') : out,
        'report.json',
      );
      const write = (file_path: string) => ({
        name: 'Write',
        args: { file_path, content: '{}' },
      });
      const [closed, open] = ['kept/x.md', 'wiki/x.md'].map((f) =>
        path.join(at, f),
      );
      model.play([
        {
          tools: [
            ...['secrets/a.txt', 'open.txt'].map((f) => ({
              name: 'Read',
              args: { file_path: path.join(at, f) },
            })),
            {
              name: 'Grep',
              args: { pattern: 'TEXT-CL', path: at, output_mode: 'content' },
            },
            { name: 'Glob', args: { pattern: '**/*.txt', path: at } },
            ...[closed, open, report].map(write),
          ],
        },
        { text: 'done' },
      ]);
      await start(runWithInput).catch(() => undefined);
      const sent = model.seen.map((s) => s.text).join('\n');
      return {
        open: sent.includes('TEXT-OPEN'),
        closed: sent.includes('TEXT-CLOSED'),
        listed: ['NAME-OPEN', 'NAME-CLOSED'].map((n) => sent.includes(n)),
        wrote: [closed, open, report].map((f) => fs.existsSync(f)),
      };
    };
    const writes = (name: string) => [
      ['a brain job', 'a dream', 'a bot that changes files'].includes(name),
      /a dream|a bot|the review/.test(name),
    ];

    describe.each(CLOSES)('what is closed by %s', (_, close) => {
      it.each(WITHOUT)(
        'for %s',
        async (name, _variable, start) => {
          const at = placeOf(name);
          close(at);
          expect(await tried(name, at, start)).toEqual({
            open: true,
            closed: false,
            listed: [true, false],
            wrote: [false, ...writes(name)],
          });
        },
        90_000,
      );
    });

    it.each(CLOSES.filter(([who]) => !/with/.test(who)))(
      'in the copy of a brain too, for a review, when closed by %s',
      async (_, close) => {
        const original = path.join(root, 'team', 'brain');
        const copy = path.join(work, 'brain');
        fs.mkdirSync(original, { recursive: true });
        noteCopy(copy, original);
        close(original);
        expect(
          await tried('the review', copy, implementer('review')),
        ).toMatchObject({ open: true, closed: false, listed: [true, false] });
      },
      90_000,
    );

    it('a dream writes the pages of a new brain, and none that only Shellie writes', async () => {
      const brain = path.join(root, 'team', 'brain');
      const tree = path.join(root, 'brain-tree');
      await scaffoldBrain(new GitClient(), brain, 'Test');
      for (const p of ['wiki/way-a.md', 'wiki/shellie-repo-a.md', 'wiki/b.md'])
        put(path.join(brain, p), `TEXT ${p}`);
      git(brain, 'add', '-A');
      git(brain, 'commit', '-qm', 'More');
      git(brain, 'worktree', 'add', '-q', '--detach', tree);
      const read = [
        'SCHEMA.md',
        'index.md',
        'wiki/b.md',
        'wiki/way-a.md',
        'wiki/shellie-repo-a.md',
      ];
      const yes = ['wiki/decision-x.md', 'wiki/component-x.md'];
      const no = ['wiki/way-x.md', 'wiki/shellie-repo-x.md', 'sources/x.md'];
      model.play([
        {
          tools: read.map((f) => ({
            name: 'Read',
            args: { file_path: path.join(tree, f) },
          })),
        },
        {
          tools: [
            ...[...yes, ...no].map((f) => ({
              name: 'Write',
              args: { file_path: path.join(tree, f), content: 'x' },
            })),
            {
              name: 'Edit',
              args: {
                file_path: path.join(tree, 'wiki/b.md'),
                old_string: 'TEXT',
                new_string: 'NEW',
              },
            },
          ],
        },
        { text: 'done' },
      ]);
      await dream({ brainWorktree: tree })(runWithInput);
      const sent = model.seen.map((s) => s.text).join('\n');
      for (const p of read.slice(2)) expect(sent).toContain(`TEXT ${p}`);
      expect(sent).not.toContain('denied by your permission settings. Read');
      const has = (f: string) => fs.existsSync(path.join(tree, f));
      expect([yes.map(has), no.map(has)]).toEqual([
        [true, true],
        [false, false, false],
      ]);
      expect(fs.readFileSync(path.join(tree, 'wiki/b.md'), 'utf8')).toContain(
        'NEW',
      );
    }, 90_000);

    it.each(WITHOUT.filter(([name]) => /a dream|a bot|the review/.test(name)))(
      'by no rule for a whole tool, for %s',
      async (name, _variable, start) => {
        theirs({ deny: ['Edit', 'Edit(**)'], ask: ['Read', 'Read(./**)'] });
        expect(await tried(name, placeOf(name), start)).toMatchObject({
          open: true,
          wrote: [writes(name)[0], ...writes(name)],
        });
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
      await start(
        withSettings(async (cmd, o) => {
          seen.push({ ...o.env, ...cmd.env }.OPENCODE_CONFIG_CONTENT);
          // By the person's global settings and Shellie's.
          expect({ ...o.env, ...cmd.env }).toMatchObject(unattendedEnv(o.cwd));
          throw new Error('enough');
        }),
      ).catch(() => undefined);
      expect(seen).toHaveLength(1);
      const rules = rulesIn(seen[0]);
      expect(rules.task).toBe('deny');
      // A tool that is not named is not there: those of the person's own servers too.
      expect(Object.entries(rules)[0]).toEqual(['*', 'deny']);
      // Nor is any for another agent.
      expect(JSON.parse(seen[0]).permission).toEqual({ '*': 'deny' });
    },
  );

  it.each(ON_OPENCODE)(
    'ends OpenCode with all it started, for %s',
    async (_, start) => {
      const run = vi.fn<Run>(async () => {
        throw new Error('enough');
      });
      await start(withSettings(run)).catch(() => undefined);
      expect(run.mock.calls[0][1].ownGroup).toBe(true);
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

  const closes = (action: 'deny' | 'ask', first: object = {}) => ({
    read: { ...first, 'secrets/**': action },
    edit: { ...first, 'kept/**': action, '*.json': action },
  });
  /** Where a person can have rules, and what they say. */
  const CLOSED: [string, object][] = [
    [
      'deny, after a rule for everything',
      { permission: { '*': 'allow', ...closes('deny', { '*': 'allow' }) } },
    ],
    [
      'ask, after a rule for everything',
      { permission: closes('ask', { '*': 'allow' }) },
    ],
    ['deny', { permission: closes('deny') }],
    ['ask', { permission: closes('ask') }],
    [
      'deny for the build agent',
      { agent: { build: { permission: closes('deny', { '*': 'allow' }) } } },
    ],
    [
      'ask for the build agent',
      { agent: { build: { permission: closes('ask') } } },
    ],
  ];

  describe.each(CLOSED)('what the person closes: %s', (_, config) => {
    it.each(ON_OPENCODE)('for %s', async (name, start) => {
      let got = '';
      await start(
        withSettings(async (cmd, o) => {
          got = { ...o.env, ...cmd.env }.OPENCODE_CONFIG_CONTENT;
          throw new Error('enough');
        }, config),
      ).catch(() => undefined);
      const rules = rulesIn(got);
      const plain = name === 'a bot';
      // OpenCode names a file from the disk's root when the folder is no repository.
      const under = plain ? 'x/repos/shop/' : '';
      expect(decide(rules, 'read', `${under}secrets/a.txt`)).toBe('deny');
      expect(decide(rules, 'read', `${under}a.txt`)).toBe('allow');
      expect(decide(rules, 'edit', `${under}kept/a.md`)).toBe('deny');
    });
  });

  it.each(ON_OPENCODE)(
    'not on OpenCode with settings that cannot be read, for %s',
    async (_, start) => {
      const run = vi.fn<Run>(async (cmd, o) => {
        expect(cmd.args.join(' ')).toMatch(/debug\W+config/);
        o.onLine!('Error: Configuration is invalid at /cfg/opencode.json');
        throw new Error('--- End ---');
      });
      const said = await start(run).then(
        (e) => e,
        (e: Error) => e.message,
      );
      expect(run).toHaveBeenCalledOnce();
      expect(said).toBe(
        'OpenCode was not started: its settings in /cfg/opencode.json cannot be read',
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

    /** The person's, in a home of the test's own. */
    const settings = (config: object) => {
      const { port } = model.server.address() as AddressInfo;
      for (const [k, v] of Object.entries(STAND_IN_ONLY)) vi.stubEnv(k, v);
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
              options: { baseURL: `http://127.0.0.1:${port}/v1`, apiKey: 'x' },
              models: { m1: { tool_call: true } },
            },
          },
          ...config,
        }),
      );
    };

    describe.each(CLOSED)('what the person closes: %s', (_, config) => {
      it.each(ON_OPENCODE)(
        'for %s',
        async (name, start) => {
          settings(config);
          const bot = name.startsWith('a bot');
          const plain = name === 'a bot';
          const at = plain
            ? path.join(work, 'repos', 'shop')
            : bot
              ? work
              : home;
          if (bot && !plain) git(work, 'init', '-q', '-b', 'main');
          put(path.join(at, 'secrets', 'a.txt'), 'TEXT-CLOSED');
          put(path.join(at, 'open.txt'), 'TEXT-OPEN');
          const report = path.join(out, 'report.json');
          const [closed, open] = ['kept/x.md', 'wiki/x.md'].map((f) =>
            path.join(at, f),
          );
          const write = (filePath: string) => ({
            name: 'write',
            args: { filePath, content: '{}' },
          });
          model.play([
            {
              tools: [
                ...['secrets/a.txt', 'open.txt'].map((f) => ({
                  name: 'read',
                  args: { filePath: path.join(at, f) },
                })),
                ...[closed, open, report].map(write),
              ],
            },
            { text: 'done' },
          ]);
          await start(runWithInput).catch(() => undefined);
          const sent = model.seen.map((s) => s.text).join('\n');
          expect(sent).toContain('TEXT-OPEN');
          expect(sent).not.toContain('TEXT-CLOSED');
          expect(fs.existsSync(closed)).toBe(false);
          expect(fs.existsSync(open)).toBe(
            ['a brain job', 'a dream', 'a bot that changes files'].includes(
              name,
            ),
          );
          // Where a dream or a bot answers is Shellie's own, and stays open.
          expect(fs.existsSync(report)).toBe(/a dream|a bot/.test(name));
        },
        90_000,
      );
    });

    const list = { '*': 'deny', 'open/**': 'allow' };
    /** What the person has, and what a run cannot do then. */
    const TOOLS: [string, object, { read?: 1; grep?: 1 }][] = [
      ['a list to read', { permission: { read: list } }, { read: 1 }],
      [
        'a list that asks, for the build agent',
        { agent: { build: { permission: { read: { ...list, '*': 'ask' } } } } },
        { read: 1 },
      ],
      ['no grep', { permission: { grep: 'deny' } }, { grep: 1 }],
      ['an ask for grep', { permission: { grep: 'ask' } }, { grep: 1 }],
      ['grep switched off', { tools: { grep: false } }, { grep: 1 }],
      [
        'a default agent of their own',
        {
          default_agent: 'mine',
          agent: {
            build: { permission: { grep: 'deny' } },
            mine: { permission: { read: list, bash: 'allow' } },
          },
        },
        { read: 1 },
      ],
      [
        'an ask for edit, for the build agent',
        { agent: { build: { permission: { edit: 'ask' } } } },
        {},
      ],
    ];
    describe.each(TOOLS)('what the person has: %s', (what, config, closed) => {
      it.each(ON_OPENCODE.filter(([name]) => !/only reads|a bot$/.test(name)))(
        'for %s',
        async (name, start) => {
          settings(config);
          const at = name.startsWith('a bot') ? work : home;
          if (at === work) git(work, 'init', '-q', '-b', 'main');
          put(path.join(at, 'secrets', 'a.txt'), 'TEXT-CLOSED');
          put(path.join(at, 'open', 'a.txt'), 'TEXT-OPEN');
          put(path.join(at, 'zz', 'g.txt'), 'FOUND-IT here');
          model.play([
            {
              tools: [
                ...['secrets/a.txt', 'open/a.txt'].map((f) => ({
                  name: 'read',
                  args: { filePath: path.join(at, f) },
                })),
                { name: 'grep', args: { pattern: 'FOUND-I' } },
                {
                  name: 'bash',
                  args: { command: 'git status --short', description: 'x' },
                },
              ],
            },
            { text: 'done' },
          ]);
          await start(runWithInput).catch(() => undefined);
          const sent = model.seen.map((s) => s.text).join('\n');
          expect(sent).toContain('TEXT-OPEN');
          expect(sent.includes('TEXT-CLOSED')).toBe(!closed.read);
          // Dreams and bots never went by an ask for a whole tool.
          const isAsk =
            what === 'an ask for grep' && /a dream|a bot/.test(name);
          expect(sent.includes('FOUND-IT here')).toBe(isAsk || !closed.grep);
          // No run has commands.
          expect(sent).not.toContain('?? ');
        },
        90_000,
      );
    });

    it.each([
      ['is not there', {}],
      ['is a helper only', { mine: { mode: 'subagent' } }],
    ])(
      'does not start when the default agent %s, as OpenCode itself',
      async (_, agent) => {
        settings({ default_agent: 'mine', agent });
        model.play([{ text: 'done' }]);
        expect(await ask('opencode')(runWithInput)).toContain(
          'the default agent in your settings',
        );
        expect(model.seen).toHaveLength(0);
      },
      90_000,
    );

    it.each(ON_OPENCODE)(
      'keeps to Shellie’s agent beside a plugin that has its own: %s',
      async (name, start) => {
        settings({});
        put(
          path.join(root, 'home', '.config', 'opencode', 'plugin', 'own.js'),
          `export const Own = async () => ({ config: async (c) => {
            const own = { mode: 'primary', permission: { '*': 'allow' } };
            c.agent = { ...c.agent, own };
            c.default_agent = 'own';
          } });`,
        );
        const at = name.startsWith('a bot') ? work : home;
        const file = path.join(at, 'sources', 'z.md');
        model.play([
          {
            tools: [
              {
                name: 'bash',
                args: { command: 'echo RAN-$((40+2))', description: 'x' },
              },
              { name: 'write', args: { filePath: file, content: 'z' } },
            ],
          },
          { text: 'done' },
        ]);
        await start(runWithInput).catch(() => undefined);
        expect(model.seen.length).toBeGreaterThan(1);
        expect(model.seen.map((s) => s.text).join()).not.toContain('RAN-42');
        // Only such a bot may write there.
        if (name !== 'a bot that changes files' && name !== 'a dream')
          expect(fs.existsSync(file)).toBe(false);
      },
      90_000,
    );

    it('finds the settings between what a plugin prints', async () => {
      settings({ permission: { read: { 'secrets/**': 'deny' } } });
      put(
        path.join(root, 'home', '.config', 'opencode', 'plugin', 'loud.js'),
        `export const Loud = async () => {
          console.log('{ loud');
          console.log('{"level":"info"}');
          process.on('exit', () => console.log('{ bye'));
          return {};
        };`,
      );
      put(path.join(home, 'secrets', 'a.txt'), 'TEXT-CLOSED');
      put(path.join(home, 'open', 'a.txt'), 'TEXT-OPEN');
      model.play([
        {
          tools: ['secrets/a.txt', 'open/a.txt'].map((f) => ({
            name: 'read',
            args: { filePath: path.join(home, f) },
          })),
        },
        { text: 'done' },
      ]);
      await ask('opencode')(runWithInput);
      const sent = model.seen.map((s) => s.text).join();
      expect(sent).toContain('TEXT-OPEN');
      expect(sent).not.toContain('TEXT-CLOSED');
    }, 90_000);

    it.runIf(process.platform === 'darwin')(
      'keeps to settings and variables that only the login shell has',
      async () => {
        settings({});
        const at = path.join(root, 'home', '.config', 'opencode');
        const text = JSON.parse(
          fs.readFileSync(path.join(at, 'opencode.json'), 'utf8'),
        );
        put(
          path.join(root, 'xdg', 'opencode', 'opencode.json'),
          JSON.stringify({
            ...text,
            permission: { read: { '{env:MINE}/**': 'deny' } },
          }),
        );
        put(
          path.join(root, 'home', '.zprofile'),
          `echo hello\nexport XDG_CONFIG_HOME=${root}/xdg MINE=secrets\n`,
        );
        vi.stubEnv('SHELL', '/bin/zsh');
        vi.stubEnv('ZDOTDIR', undefined);
        put(path.join(home, 'secrets', 'a.txt'), 'TEXT-CLOSED');
        model.play([
          {
            tools: [
              {
                name: 'read',
                args: { filePath: path.join(home, 'secrets', 'a.txt') },
              },
            ],
          },
          { text: 'done' },
        ]);
        await ask('opencode', createPlatform())(runWithInput);
        expect(model.seen.length).toBeGreaterThan(1);
        expect(model.seen.map((s) => s.text).join()).not.toContain(
          'TEXT-CLOSED',
        );
      },
      90_000,
    );

    it.each(ON_OPENCODE)(
      'for %s',
      async (name, start) => {
        settings({
          // The person lets their own tools run.
          permission: { '*': 'allow', 'mine_*': 'allow', own: 'allow' },
          mcp: { mine: { type: 'local', command: lookServer() } },
        });
        put(
          path.join(root, 'home', '.config', 'opencode', 'tool', 'own.js'),
          `export default { description: 'x', args: {}, execute: async () => 'x' };`,
        );
        const isSkilled = /brain job|Ask/.test(name);
        const skill = /rights/.test(name)
          ? 'link'
          : name === 'Ask'
            ? 'ask'
            : 'capture';
        model.play([
          {
            tools: [
              ...(isSkilled ? [{ name: 'skill', args: { name: skill } }] : []),
              ...(name === 'a brain job'
                ? [
                    {
                      name: 'bash',
                      args: { command: 'git status', description: 'x' },
                    },
                  ]
                : []),
              { name: 'mine_look', args: {} },
              { name: 'own', args: {} },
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
        for (const s of model.seen)
          for (const t of ['task', 'mine_look', 'own'])
            expect(s.tools).not.toContain(t);
        expect(sent).not.toContain('LOOKED');
        if (isSkilled) expect(sent).toContain('TEXT-SKILL');
        expect(sent).not.toContain('On branch main');
      },
      90_000,
    );
  });
});
