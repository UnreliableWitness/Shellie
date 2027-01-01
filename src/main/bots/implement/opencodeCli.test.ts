import { TIDY_WAY_GIVEN } from '../../brain/ways/beforeReview';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runWithInput } from '../../agents/run';
import { isWindows, testPlatform } from '../../test-helpers/shell';
import { testTask } from '../../test-helpers/task';
import { createRunLogs } from '../runLog';
import { tidyPrompt } from './buildPrompts';
import { readTidyReport } from './buildReport';
import {
  buildAgent,
  buildLogId,
  type BuildAgentCall,
  type BuildAgentDeps,
} from './buildAgent';
import { buildTitle, opencodeListener } from './opencodeCli';

const step = (part: Record<string, unknown>) => ({
  type: 'step_finish',
  sessionID: 's1',
  part: { type: 'step-finish', ...part },
});
const TOKENS = {
  total: 156,
  input: 100,
  output: 20,
  reasoning: 30,
  cache: { read: 5, write: 1 },
};
const retry = (over: Record<string, unknown> = {}) => ({
  type: 'shellie',
  says: 'retry',
  message: 'Too Many Requests',
  attempt: 1,
  next: 0,
  why: null,
  ...over,
});
const tool = (callID: string, status: string) => ({
  type: 'tool_use',
  sessionID: 's1',
  part: { callID, tool: 'bash', state: { status, input: {} } },
});

describe('what OpenCode says as it goes', () => {
  const listen = (...lines: unknown[]) => {
    const l = opencodeListener('build', 'opencode/big-pickle', () => true);
    const alive = lines.map((x) => l.take(JSON.stringify(x)) !== false);
    return { l, alive };
  };

  it('is done after a last word only', () => {
    const start = { type: 'step_start', sessionID: 's1' };
    const word = { type: 'text', part: { text: 'done' } };
    const { l } = listen(start, word, step({ reason: 'stop' }));
    expect(l.result).toEqual({ failed: null, limit: false });
    expect(l.session).toBe('s1');
    expect(l.silent!()).toBe(false);
    // Refused a question: OpenCode ends with exit code 0.
    expect(listen(start, step({ reason: 'tool-calls' })).l.result).toBeNull();
    expect(listen(start, step({ reason: 'stop' })).l.silent!()).toBe(true);
  });

  it('knows its session and helpers from the guard, which speaks first', () => {
    const says = { type: 'shellie', says: 'session' };
    const { l } = listen(
      { ...says, id: 's1', parent: null },
      { ...says, id: 's2', parent: 's1' },
    );
    expect(l.session).toBe('s1');
    expect(l.helpers!()).toEqual(['s2']);
  });

  it('counts each request once, with the reasoning, and leaves an unknown price unknown', () => {
    const used = { type: 'shellie', says: 'used', tokens: TOKENS };
    const { l } = listen(
      step({ messageID: 'm1', tokens: TOKENS }),
      { ...used, message: 'm1', model: 'opencode/big-pickle' },
      { ...used, message: 'm2', model: 'opencode/big-pickle' },
    );
    expect(l.used()).toEqual({
      tokens: 2 * 156,
      newTokens: 302,
      eur: null,
    });
  });

  it('tells the largest context of its own session, not of a helper', () => {
    const of = (messageID: string, read: number) =>
      step({
        messageID,
        tokens: { input: 10, output: 5, cache: { read, write: 1 } },
      });
    const { l } = listen(of('m1', 900), of('m2', 100), {
      type: 'shellie',
      says: 'used',
      message: 'h1',
      model: 'opencode/big-pickle',
      tokens: { input: 5000, output: 1, cache: { read: 0, write: 0 } },
    });
    expect(l.peak()).toBe(911);
  });

  it('prices every request by its own size', () => {
    const of = (messageID: string, read: number) => ({
      type: 'shellie',
      says: 'used',
      message: messageID,
      model: 'anthropic/claude-haiku-5-5',
      tokens: { input: 0, output: 0, cache: { read, write: 0 } },
    });
    const small = listen(of('m1', 60_000)).l.used().eur!;
    // Two of 60K are no request over 100K, which costs five times as much.
    expect(listen(of('m1', 60_000), of('m2', 60_000)).l.used().eur).toBeCloseTo(
      2 * small,
      6,
    );
  });

  it.each([
    ['in the output already', { ...TOKENS, output: 50 }, 156],
    [
      'apart, by a message without a total',
      { ...TOKENS, total: undefined },
      126,
    ],
  ])('counts the reasoning once: %s', (_, tokens, all) => {
    const { l } = listen(step({ messageID: 'm1', tokens }));
    expect(l.used().tokens).toBe(all);
  });

  it('knows a tool that runs, in whatever order it is told', () => {
    expect(listen(tool('c1', 'running')).l.toolRuns()).toBe(true);
    expect(
      listen(tool('c1', 'running'), tool('c1', 'completed')).l.toolRuns(),
    ).toBe(false);
    expect(
      listen(tool('c1', 'error'), tool('c1', 'running')).l.toolRuns(),
    ).toBe(false);
  });

  it.each([
    ['out of usage', { message: 'Free usage limit reached' }],
    ['a word of OpenCode for it', { why: 'free_tier_limit' }],
    ['a next try in an hour', { next: Date.now() + 3_600_000 }],
    ['too fast for minutes on end', { attempt: 5 }],
  ])('calls it a limit and ends it: %s', (_, over) => {
    const { l } = listen(retry(over));
    expect(l.over!()).toBe(true);
    expect(l.result?.limit).toBe(true);
  });

  it('waits when the provider is only busy, but takes that for no sign of life', () => {
    const { l, alive } = listen(
      retry(),
      retry({ attempt: 9, message: 'Provider is overloaded' }),
    );
    expect(l.over!()).toBe(false);
    expect(l.result).toBeNull();
    expect(alive).toEqual([false, false]);
  });

  it('does not take a helper for a tool that runs: what the helper does is told by itself', () => {
    const task = tool('c1', 'running');
    task.part.tool = 'task';
    const { l } = listen(task);
    expect(l.toolRuns()).toBe(false);
    l.take(JSON.stringify(tool('c2', 'running')));
    expect(l.toolRuns()).toBe(true);
  });

  it('tells an error from a limit', () => {
    const error = (data: unknown) =>
      listen({ type: 'error', error: { name: 'APIError', data } }).l.result;
    expect(error({ message: 'No such model', statusCode: 400 })).toEqual({
      failed: 'No such model',
      limit: false,
    });
    expect(error({ message: 'x', statusCode: 429 })?.limit).toBe(true);
    expect(error({ message: 'Insufficient balance' })?.limit).toBe(true);
    expect(error({ message: 'Context limit reached' })?.limit).toBe(false);
  });

  it('ends one that runs without the guard', () => {
    const l = opencodeListener('build', 'a/b', () => false);
    l.take(JSON.stringify({ type: 'step_start' }));
    expect(l.over!()).toBe(true);
    expect(l.result?.failed).toContain('without Shellie’s guard');
  });
});

let root: string;
let wt: string;
let dir: string;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-opencodecli-')),
  );
  wt = path.join(root, 'wt');
  dir = path.join(root, 'call');
  for (const f of ['wt', 'call/work', 'home/.config/opencode'])
    fs.mkdirSync(path.join(root, f), { recursive: true });
});
afterEach(() =>
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 }),
);

const KEY = 'made-up-key-4711';
/** The folders of calls this process left behind. */
const ours = () =>
  fs
    .readdirSync(os.tmpdir())
    .filter((n) => n.startsWith(`shellie-call-${process.pid}-`));
/** Plays OpenCode: keeps what it was started with and what lay in its folder, writes the guard's files, says `acts`. */
const SCRIPT = `const fs=require('node:fs');const path=require('node:path');
const home=process.env.XDG_CONFIG_HOME;const read=(n)=>JSON.parse(fs.readFileSync(path.join(home,n),'utf8'));
const mode=(n)=>fs.statSync(path.join(home,n)).mode&0o777;
fs.writeFileSync(path.join(__dirname,'call.json'),JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),env:process.env,config:read('opencode/opencode.json'),guard:read('guard.json'),modes:[mode('.'),mode('guard.json'),mode('opencode/opencode.json')]}));
const acts=JSON.parse(fs.readFileSync(path.join(__dirname,'acts.json'),'utf8'));
if(acts.guarded!==false)fs.writeFileSync(path.join(home,'ready'),'');
for(const e of acts.events??[])fs.appendFileSync(path.join(home,'events'),JSON.stringify(e)+'\\n');
for(const l of acts.lines)process.stdout.write(JSON.stringify(l)+'\\n');
if(acts.stays)setTimeout(()=>{},60000);process.exitCode=acts.exit??0;`;

function make(
  acts: {
    lines: unknown[];
    events?: unknown[];
    guarded?: boolean;
    stays?: boolean;
    exit?: number;
  },
  over: Partial<BuildAgentDeps> = {},
  sessionFolder = (id: string): string | null =>
    id === 'old' ? wt : id === 'far' ? root : null,
  given: Record<string, unknown> = {},
) {
  fs.writeFileSync(path.join(root, 'opencode.cjs'), SCRIPT);
  fs.writeFileSync(path.join(root, 'acts.json'), JSON.stringify(acts));
  const quoted = [process.execPath, path.join(root, 'opencode.cjs')].map((s) =>
    isWindows ? `'${s.replaceAll("'", "''")}'` : `'${s}'`,
  );
  const real = testPlatform();
  const platform = {
    ...real,
    opencodeCommand: (_: string | undefined, args?: string[]) =>
      real.opencodeCommand(quoted.join(' '), args),
  };
  const launch = {
    prepare: async () => ({}),
    unwatched: () => ({
      cwd: wt,
      worktrees: [{ name: 'shop', path: wt }],
      brain: null,
      brainAgent: null,
      secrets: [path.join(wt, '.env'), `${path.join(wt, 'secrets')}/**`],
      copies: { under: [], entries: [] },
      context: 'THE CONTEXT',
      env: { FROM_MAIN: '1' },
      ...given,
    }),
  } as unknown as NonNullable<BuildAgentDeps['opencode']>['launch'];
  const said: string[] = [];
  const lines: string[] = [];
  const agent = buildAgent({
    launch: {} as BuildAgentDeps['launch'],
    platform,
    run: runWithInput,
    endMarked: async () => undefined,
    sessionExists: () => false,
    remotes: async () => ['origin', 'second'],
    logs: createRunLogs(path.join(root, 'logs')),
    newId: () => 'mark-1',
    env: { HOME: path.join(root, 'home') },
    opencode: {
      launch,
      platform,
      git: {
        run: async (cwd, args) => execFileSync('git', args, { cwd }),
      },
      sessionFolder,
    },
    ...over,
  });
  const call = (o: Partial<BuildAgentCall> = {}) =>
    agent.run({
      kind: 'build',
      resume: null,
      timeLeftMs: 20_000,
      work: path.join(dir, 'work'),
      task: testTask({ worktreePath: wt }),
      model: 'lab/m1',
      prompt: 'Go.',
      out: path.join(dir, 'out'),
      practising: false,
      log: { project: 'c1', id: buildLogId('b1', 'build', 1) },
      mask: (t: string) => t,
      heard: {
        session: async (id: string) => void said.push(`session ${id}`),
        mark: async (m: string) => void said.push(`mark ${m}`),
        helper: async (id: string) => void said.push(`helper ${id}`),
        used: async () => undefined,
      },
      signal: new AbortController().signal,
      onLine: (l: string) => void lines.push(l),
      ...o,
    } as BuildAgentCall);
  const started = () =>
    JSON.parse(fs.readFileSync(path.join(root, 'call.json'), 'utf8'));
  const log = () =>
    fs.readFileSync(
      path.join(root, 'logs/c1/logs', `${buildLogId('b1', 'build', 1)}.log`),
      'utf8',
    );
  return { call, started, said, lines, log };
}
const good = [
  { type: 'step_start', sessionID: 's1' },
  { type: 'text', sessionID: 's1', part: { text: '{"result":"done"}' } },
  step({ reason: 'stop', messageID: 'm1', tokens: TOKENS }),
];

describe('how OpenCode is started', () => {
  it('with a configuration of its own that allows nothing without the guard', async () => {
    fs.writeFileSync(path.join(wt, 'AGENTS.md'), 'rules');
    fs.writeFileSync(
      path.join(root, 'home/.config/opencode/opencode.json'),
      JSON.stringify({
        plugin: ['theirs'],
        provider: { lab: { options: { apiKey: KEY } } },
      }),
    );
    const x = make({ lines: good });
    expect(await x.call()).toEqual({
      end: 'report',
      text: '{"result":"done"}',
    });
    const { args, cwd, env, config, guard, modes } = x.started();
    const home: string = env.XDG_CONFIG_HOME;
    // Not beside what the agent knows, and under a name nobody can tell.
    expect(home.startsWith(root)).toBe(false);
    expect(path.basename(home)).toMatch(/^shellie-call-\d+-\w{6}$/);
    expect(args).toEqual([
      'run',
      '--format',
      'json',
      '-m',
      'lab/m1',
      '--title',
      buildTitle('mark-1'),
    ]);
    expect(cwd).toBe(wt);
    expect(env).toMatchObject({
      PWD: wt,
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
      OPENCODE_PURE: '0',
      OPENCODE_CONFIG_CONTENT: '',
      FROM_MAIN: '1',
      SHELLIE_TASK_ID: 't1',
    });
    expect(config).toMatchObject({
      provider: { lab: { options: { apiKey: KEY } } },
      plugin: [path.join(home, 'guard.js')],
      default_agent: 'shellie-builder',
      permission: { '*': 'deny' },
      agent: { 'shellie-builder': { permission: { '*': 'deny' } } },
      instructions: [
        path.join(dir, 'opencode-context.md'),
        path.join(wt, 'AGENTS.md'),
      ],
    });
    expect(guard.agents['shellie-helper'].task).toBe('deny');
    expect(guard.write).toEqual([wt, path.join(dir, 'out')]);
    expect(guard.secrets).toContainEqual({
      path: path.join(wt, 'secrets'),
      dir: true,
    });
    expect(guard.secrets).toContainEqual({ path: home, dir: true });
    // Where a key of the person lies, and nothing that leads a command to the copy.
    expect(guard.secrets).toContainEqual({
      path: path.join(root, 'home/.config/opencode/opencode.json'),
      dir: false,
    });
    expect(guard.commandEnv.XDG_CONFIG_HOME).toBe(
      path.join(root, 'home/.config'),
    );
    expect(Object.values(guard.commandEnv)).toContain('remote.second.pushurl');
    expect(Object.values(env)).toContain('remote.second.pushurl');
    const seen = { ...env, ...guard.commandEnv } as Record<string, string>;
    expect(Object.keys(seen).filter((k) => seen[k].includes(home))).toEqual([]);
    if (!isWindows) expect(modes).toEqual([0o700, 0o600, 0o600]);
    // A key was in it.
    expect(fs.existsSync(home)).toBe(false);
    expect(fs.existsSync(path.join(dir, 'opencode-context.md'))).toBe(false);
    expect(x.said).toEqual(['mark mark-1', 'session s1']);
  });

  it('gives the builder the skills and helpers of the repository, and the reviewer none', async () => {
    const put = (rel: string, text: string) => {
      const file = path.join(wt, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    put('.agents/skills/style/SKILL.md', 'x');
    put('.opencode/agents/look.md', '---\ntools:\n  edit: false\n---\nLook.\n');
    const x = make({ lines: good });
    await x.call();
    const { config, guard } = x.started();
    expect(config.skills.paths).toEqual([path.join(wt, '.agents/skills')]);
    const { look, ...others } = guard.agents;
    expect(others['shellie-builder']).toMatchObject({
      skill: 'allow',
      task: { look: 'allow' },
    });
    expect(look).toEqual({ ...others['shellie-helper'], edit: 'deny' });
    await x.call({ kind: 'review' });
    expect(x.started().config).not.toHaveProperty('skills');
    expect(Object.keys(x.started().guard.agents)).toEqual(['shellie-reviewer']);
  });

  it('gives the builder a helper that only reads the brain', async () => {
    const brain = path.join(root, 'brain');
    const brainAgent = { description: 'Answers', prompt: 'You answer' };
    const x = make({ lines: good }, {}, undefined, { brain, brainAgent });
    await x.call();
    const { config, guard } = x.started();
    expect(config.agent.brain).toMatchObject({
      mode: 'subagent',
      model: 'lab/m1',
      ...brainAgent,
      permission: { '*': 'deny' },
    });
    expect(guard.agents['shellie-builder'].task.brain).toBe('allow');
    const rules = guard.agents.brain;
    expect(rules).toMatchObject({ '*': 'deny', grep: 'allow' });
    expect(rules.external_directory[`${brain}/**`]).toBe('allow');
    expect(rules).not.toHaveProperty('edit');
    expect(rules).not.toHaveProperty('bash');
    // Without a brain there is none.
    const y = make({ lines: good });
    await y.call();
    expect(y.started().config.agent).not.toHaveProperty('brain');
    expect(y.started().guard.agents['shellie-builder'].task).not.toHaveProperty(
      'brain',
    );
  });

  it('clears what a Shellie that is gone left behind, never what another one uses', async () => {
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    const [left, used] = [gone, process.ppid].map((pid) =>
      fs.mkdtempSync(path.join(os.tmpdir(), `shellie-call-${pid}-`)),
    );
    try {
      await make({ lines: good }).call();
      expect(fs.existsSync(left)).toBe(false);
      expect(fs.existsSync(used)).toBe(true);
    } finally {
      fs.rmSync(used, { recursive: true });
    }
  });

  it('gives a command the person’s own OpenCode folder back', async () => {
    const own = path.join(root, 'mine');
    const x = make(
      { lines: good },
      { env: { HOME: path.join(root, 'home'), OPENCODE_CONFIG_DIR: own } },
    );
    await x.call();
    const { env, guard } = x.started();
    expect(env.OPENCODE_CONFIG_DIR).toContain('shellie-call-');
    expect(guard.commandEnv.OPENCODE_CONFIG_DIR).toBe(own);
  });

  it('never in a repository with a plugin of its own, but the reviewer stands outside it', async () => {
    fs.mkdirSync(path.join(wt, '.opencode/plugin'), { recursive: true });
    fs.writeFileSync(path.join(wt, '.opencode/plugin/a.js'), '');
    const x = make({ lines: good });
    const end = await x.call();
    expect(end).toMatchObject({ end: 'failed' });
    expect(JSON.stringify(end)).toContain('shop has an OpenCode plugin');
    expect(fs.existsSync(path.join(root, 'call.json'))).toBe(false);
    expect(ours()).toEqual([]);
    expect(
      await x.call({ kind: 'review' } as Partial<BuildAgentCall>),
    ).toMatchObject({ end: 'report' });
  });

  it('goes on in a session of this worktree only', async () => {
    const x = make({ lines: good });
    // OpenCode never ends when it is asked for a session of another folder.
    for (const resume of ['gone', 'far'])
      expect(await x.call({ resume } as Partial<BuildAgentCall>)).toEqual({
        end: 'session-gone',
      });
    await x.call({ resume: 'old' } as Partial<BuildAgentCall>);
    expect(x.started().args.slice(-2)).toEqual(['--session', 'old']);
  });

  it('tidies up in the session it built in, and hands back what that needs', async () => {
    const x = make({ lines: good });
    const end = await x.call({
      resume: 'old',
      prompt: tidyPrompt({
        out: '/out',
        repositories: [{ name: 'web', path: wt, from: 'c0ffee' }],
        fresh: null,
        cutOff: false,
        minutes: 20,
        rules: [TIDY_WAY_GIVEN],
      }),
    } as Partial<BuildAgentCall>);
    expect(x.started().args.slice(-2)).toEqual(['--session', 'old']);
    expect(end.end === 'report' && readTidyReport(end.text, ['web'])).toEqual(
      [],
    );
  });

  it('takes a session OpenCode cannot be asked for as gone, after some tries', async () => {
    let asked = 0;
    const x = make({ lines: good }, {}, () => {
      asked++;
      throw new Error('database is locked');
    });
    const resume = { resume: 'old' } as Partial<BuildAgentCall>;
    expect(await x.call(resume)).toEqual({ end: 'session-gone' });
    expect(asked).toBeGreaterThan(1);
    const y = make({ lines: good }, {}, () => {
      if (asked++ % 2 === 0) throw new Error('database is locked');
      return wt;
    });
    expect(await y.call(resume)).toMatchObject({ end: 'report' });
  });

  it('is ended when only a helper is there and its provider never answers', async () => {
    const x = make(
      {
        lines: [good[0]],
        events: [
          {
            type: 'shellie',
            says: 'start',
            call: 'c1',
            tool: 'task',
            input: {},
          },
          ...Array.from({ length: 3 }, (_, i) =>
            retry({ attempt: i, message: 'Provider is overloaded' }),
          ),
        ],
        stays: true,
      },
      { times: { quiet: 1500 } },
    );
    expect(await x.call()).toEqual({
      end: 'failed',
      reason: 'OpenCode went quiet: the model may be unreachable',
    });
  });

  it('gives the reviewer a folder outside the task and nothing of the task’s environment', async () => {
    const x = make({ lines: good });
    await x.call({ kind: 'review' } as Partial<BuildAgentCall>);
    const { cwd, env, config, guard } = x.started();
    expect(cwd).toBe(path.join(dir, 'work'));
    expect(fs.existsSync(path.join(cwd, '.git'))).toBe(true);
    expect(env.FROM_MAIN).toBeUndefined();
    expect(config.instructions).toEqual([]);
    expect(Object.keys(guard.agents)).toEqual(['shellie-reviewer']);
    expect(guard.agents['shellie-reviewer'].bash).toBeUndefined();
    expect(guard.write).toEqual([path.join(dir, 'out')]);
    expect(guard.secrets).toContainEqual({
      path: `${wt}/.shellie`,
      dir: true,
    });
  });

  it('logs and tells no key, and nothing of the provider’s answer but what went wrong', async () => {
    fs.writeFileSync(
      path.join(root, 'home/.config/opencode/opencode.json'),
      JSON.stringify({ provider: { lab: { options: { apiKey: KEY } } } }),
    );
    const data = {
      message: `refused ${KEY}`,
      statusCode: 401,
      responseHeaders: { cookie: 'theirs' },
    };
    const x = make({
      lines: [{ type: 'error', error: { name: 'APIError', data } }],
      exit: 1,
    });
    expect(await x.call()).toEqual({
      end: 'failed',
      reason: 'OpenCode stopped: refused [key]',
    });
    const kept = x.lines.join('') + x.log();
    expect(kept).toContain('refused [key]');
    expect(kept).not.toMatch(/made-up-key|theirs/);
  });

  it('is ended at once at a limit it would wait for without an end', async () => {
    const x = make({
      lines: [],
      events: [retry({ message: 'Free usage limit reached' })],
      stays: true,
    });
    expect(await x.call()).toEqual({ end: 'limit', unused: false });
  });

  it('is ended when the guard is not there', async () => {
    const x = make({ lines: good, guarded: false, stays: true });
    expect(await x.call()).toEqual({
      end: 'failed',
      reason:
        'OpenCode stopped: it ran without Shellie’s guard, so it was ended',
    });
  });

  it('has not reported when it ends without a last word', async () => {
    const x = make({ lines: [good[0], step({ reason: 'stop' })] });
    expect(await x.call()).toEqual({
      end: 'failed',
      reason: 'OpenCode stopped before it was done',
    });
  });

  it('tells the session and those of its helpers, each once', async () => {
    const says = { type: 'shellie', says: 'session' };
    const x = make({
      lines: good,
      events: [
        { ...says, id: 's1', parent: null },
        { ...says, id: 's2', parent: 's1' },
        { ...says, id: 's2', parent: 's1' },
      ],
    });
    await x.call();
    expect(x.said).toEqual(['mark mark-1', 'session s1', 'helper s2']);
  });

  it('tells what it does when a tool starts', async () => {
    const x = make({
      lines: good,
      events: [
        {
          type: 'shellie',
          says: 'start',
          call: 'c1',
          tool: 'bash',
          input: { command: 'npm test' },
        },
      ],
    });
    await x.call();
    expect(x.lines.map((l) => JSON.parse(l))).toContainEqual({
      type: 'tool_use',
      part: {
        callID: 'c1',
        tool: 'bash',
        state: { status: 'running', input: { command: 'npm test' } },
      },
    });
  });
});
