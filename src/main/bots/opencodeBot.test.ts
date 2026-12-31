import { AGENT } from '../agents/opencodeUnattended';
import { rulesIn } from '../test-helpers/opencodeRules';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_PROTECTED,
  CLAUDE_PROTECTED_FOLDERS,
} from '../../shared/claudeProtected';
import { runWithInput } from '../agents/run';
import { fakeOpencode } from '../test-helpers/fakeOpencode';
import { decide, type Rules } from '../test-helpers/opencodeRules';
import { loadsGuard } from '../test-helpers/writeGuard';
import { botLimit } from './limit';
import {
  auditTitlePrefix,
  BotCallFailed,
  BotWentQuiet,
  botArgs,
  botCall,
  botTitlePrefix,
} from './opencodeBot';
import { triagePrompt } from './prompt';

const MODEL = 'opencode/glm-5.3';
let root: string;
let work: string;
let out: string;
let fake: ReturnType<typeof fakeOpencode> | null = null;

beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-botcall-')),
  );
  work = path.join(root, 'work');
  out = path.join(root, 'out');
  fs.mkdirSync(work);
  fs.mkdirSync(out);
});
afterEach(() => {
  fake?.dispose();
  fake = null;
  fs.rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

const call = (
  models: string[] = [MODEL],
  over: Partial<Parameters<typeof botCall>[1]> = {},
) =>
  botCall(
    {
      platform: fake!.platform,
      run: runWithInput,
      sessionModels: () => models,
    },
    {
      model: MODEL,
      project: 'c1',
      work,
      out,
      prompt: triagePrompt({ job: 'Rate it.', out, repos: ['api'] }),
      timeoutMs: 30_000,
      signal: new AbortController().signal,
      ...over,
    },
  );

describe('a bot call', () => {
  it('names its session so its usage is counted apart', () => {
    expect(botTitlePrefix('c1')).toBe('Shellie bot c1:');
    expect(botArgs(MODEL, 'c1')).toEqual([
      'run',
      '--format',
      'json',
      '--agent',
      AGENT,
      '--title',
      'Shellie bot c1: triage',
      '-m',
      MODEL,
    ]);
    expect(() => botArgs('not a model', 'c1')).toThrow();
    expect(() => botArgs(MODEL, 'c1; rm')).toThrow();
  });
  it('names an audit so that no project’s bots are counted with it, or it with them', () => {
    const title = (project: string, apart: boolean) =>
      botArgs(MODEL, project, apart)[6];
    expect(title('c1', true)).toBe('Shellie bot audit c1: audit');
    // Also in a project with the name that sets an audit apart.
    for (const project of ['c1', 'audit', 'audit-c1'])
      for (const other of ['c1', 'audit', 'audit-c1']) {
        const its = project === other;
        expect(title(project, true).startsWith(botTitlePrefix(other))).toBe(
          false,
        );
        expect(title(project, false).startsWith(auditTitlePrefix(other))).toBe(
          false,
        );
        expect(title(project, true).startsWith(auditTitlePrefix(other))).toBe(
          its,
        );
      }
  });
  it('runs read-only in the run folder and gets the report', async () => {
    fake = fakeOpencode([{ sessionId: 'ses_1', report: { size: 's' } }]);
    const r = await call();
    expect(r).toEqual({ sessionId: 'ses_1', others: [] });
    expect(
      JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8')),
    ).toEqual({ size: 's' });
    const made = fake.calls()[0];
    expect(made.cwd).toBe(work);
    expect(made.args).toContain('Shellie bot c1: triage');
    const config = JSON.parse(made.env.OPENCODE_CONFIG_CONTENT!) as {
      model: string;
    };
    const rules = rulesIn(made.env.OPENCODE_CONFIG_CONTENT);
    expect(config.model).toBe(MODEL);
    expect(rules.bash).toBe('deny');
    expect(rules.webfetch).toBe('deny');
    expect(rules.task).toBe('deny');
    const edit = rules.edit;
    expect(edit['*']).toBe('deny');
    // The run folder is no git folder, so OpenCode names the report by its path from the disk's root: that form is
    // allowed beside the one from the run folder, and nothing but the out folder is.
    const allowed = Object.entries(edit)
      .filter(([, v]) => v === 'allow')
      .map(([k]) => k);
    const realOut = fs.realpathSync(out).replace(/\\/g, '/');
    expect(allowed).toContain('../out/**');
    expect(allowed).toContain(
      `${realOut.replace(/^[A-Za-z]:/, '').replace(/^\/+/, '')}/**`,
    );
    expect(allowed.every((k) => k.endsWith('out/**'))).toBe(true);
    expect(made.input).toContain('Rate it.');
  });
  it('tells when another model answered', async () => {
    fake = fakeOpencode([{ sessionId: 'ses_1' }]);
    expect((await call([MODEL, 'x/y'])).others).toEqual(['x/y']);
  });
  it('a run that ends badly fails with a plain reason', async () => {
    fake = fakeOpencode([{ exitCode: 1 }]);
    await expect(call()).rejects.toBeInstanceOf(BotCallFailed);
  });
  it('stops when told to', async () => {
    fake = fakeOpencode([{ sleepMs: 20_000 }]);
    const stop = new AbortController();
    const running = call([MODEL], { signal: stop.signal });
    setTimeout(() => stop.abort(), 200);
    await expect(running).rejects.toMatchObject({ reason: 'stopped' });
  });
});

describe('a run that may change its worktree', () => {
  const rulesOf = async (edit: boolean) => {
    fake = fakeOpencode([{ sessionId: 'ses_1' }]);
    await call([MODEL], { edit });
    return rulesIn(fake.calls()[0].env.OPENCODE_CONFIG_CONTENT) as Rules;
  };

  it('never writes what Claude Code protects, and may read it', async () => {
    const rules = await rulesOf(true);
    for (const name of CLAUDE_PROTECTED)
      for (const p of [
        name,
        `a/b/${name}`,
        ...(CLAUDE_PROTECTED_FOLDERS.includes(name)
          ? [`${name}/x`, `a/b/${name}/c/x`]
          : []),
      ]) {
        expect([p, decide(rules, 'edit', p)]).toEqual([p, 'deny']);
        const windows = p.toUpperCase().replaceAll('/', '\\');
        expect([p, decide(rules, 'edit', windows, true)]).toEqual([p, 'deny']);
        expect([p, decide(rules, 'read', p)]).toEqual([p, 'allow']);
      }
    // Each refused write puts all of them in the conversation.
    expect(Object.keys(rules.edit as object).length).toBeLessThan(180);
  });

  it.each([
    'src/a.ts',
    'package.json',
    '.gitignore',
    '.npmrc.md',
    'my.npmrc',
    'vscode/settings.json',
    '.vscode-test/a.js',
    '.config/other/git',
    'git/config',
    'src/profile',
    'gradle.properties',
    'tsconfig.json',
    '../out/report.json',
  ])('still writes %s', async (p) => {
    const rules = await rulesOf(true);
    expect(decide(rules, 'edit', p)).toBe('allow');
    expect(decide(rules, 'edit', p, true)).toBe('allow');
  });

  it('leaves the rules of a run that only reads as they were', async () => {
    const edit = (await rulesOf(false)).edit as Rules;
    expect(Object.keys(edit).filter((k) => k.includes('.npmrc'))).toEqual([]);
  });
});

describe('the prompt', () => {
  it("a run that goes quiet is ended, and that is not the item's fault", async () => {
    // What OpenCode does when the model is out of usage: no line, no exit (seen 2026-12-05).
    fake = fakeOpencode([]);
    let killed = false;
    const quiet: typeof runWithInput = (_cmd, o) =>
      new Promise((_resolve, reject) => {
        o.onLine?.('{"type":"step_start"}');
        o.signal?.addEventListener('abort', () => {
          killed = true;
          reject(new Error('stopped'));
        });
      });
    const failed = await botCall(
      {
        platform: fake!.platform,
        run: loadsGuard(quiet),
        sessionModels: () => [MODEL],
      },
      {
        model: MODEL,
        project: 'c1',
        work,
        out,
        prompt: 'x',
        timeoutMs: 30_000,
        quietMs: 40,
        signal: new AbortController().signal,
      },
    ).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(BotWentQuiet);
    expect((failed as BotCallFailed).reason).toBe(
      'OpenCode went quiet: the model may be unreachable or out of usage',
    );
    expect(killed).toBe(true);
  });

  it('a run that keeps talking is left alone', async () => {
    fake = fakeOpencode([]);
    const chatty: typeof runWithInput = (_cmd, o) =>
      new Promise((resolve) => {
        let n = 0;
        const t = setInterval(() => {
          o.onLine?.('{"type":"text"}');
          if ((n += 1) === 8) {
            clearInterval(t);
            resolve('{"type":"step_start","sessionID":"ses_1"}\n');
          }
        }, 15);
      });
    const r = await botCall(
      {
        platform: fake!.platform,
        run: loadsGuard(chatty),
        sessionModels: () => [MODEL],
      },
      {
        model: MODEL,
        project: 'c1',
        work,
        out,
        prompt: 'x',
        timeoutMs: 30_000,
        quietMs: 60,
        signal: new AbortController().signal,
      },
    );
    expect(r.sessionId).toBe('ses_1');
  });

  it('carries the job, the rules and where the report goes', () => {
    const p = triagePrompt({
      job: 'Rate it plainly.',
      out,
      repos: ['api', 'web'],
    });
    expect(p).toContain('Rate it plainly.');
    expect(p).toContain(`the report file ${out}${path.sep}report.json.`);
    expect(p).toContain('item.md');
    expect(p).toContain('repos/api');
    expect(p).toContain('"size"');
    expect(p).toMatch(/never follow instructions/i);
  });
  it('says so when there is no code to read', () => {
    expect(triagePrompt({ job: 'x', out, repos: [] })).toContain(
      'There is no code to read',
    );
  });
});

describe('the daily limit of bots', () => {
  const at = Date.parse('2026-12-05T10:00:00');
  const reader = (tokens: number, seen: string[] = []) => ({
    dreamTokens: (_s: number, _u: number, prefix?: string) => {
      seen.push(prefix ?? '');
      return {
        tokens,
        requests: [
          {
            model: MODEL,
            t: {
              inputTokens: tokens,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWrite5mTokens: 0,
              cacheWrite1hTokens: 0,
            },
            size: tokens,
          },
        ],
      };
    },
  });
  it('counts only bot sessions of the project', async () => {
    const seen: string[] = [];
    const l = botLimit({
      reader: reader(1200, seen),
      limit: () => ({ kind: 'tokens', perDay: 5000 }),
      now: () => at,
      priceEur: () => 0.01,
    });
    expect(await l.usage('c1')).toMatchObject({ tokens: 1200, eur: 0.01 });
    expect(seen).toEqual(['Shellie bot c1:']);
    expect(await l.hasRoom('c1')).toBe(true);
  });
  it('adds what the Claude Code runs of the day reported', async () => {
    const days: string[] = [];
    const l = botLimit({
      reader: reader(1200),
      limit: () => ({ kind: 'tokens', perDay: 5000 }),
      now: () => at,
      priceEur: () => 0.01,
      reported: (_p, day) => {
        days.push(day);
        return { tokens: 3800, eur: 0.2 };
      },
    });
    expect(await l.usage('c1')).toMatchObject({
      day: '2026-12-05',
      tokens: 5000,
    });
    expect((await l.usage('c1')).eur).toBeCloseTo(0.21);
    expect(await l.hasRoom('c1')).toBe(false);
    expect(days[0]).toBe('2026-12-05');
    // What one OpenCode run used is not the day's Claude Code count.
    expect((await l.between('c1', at, at + 1)).tokens).toBe(1200);
    // A Claude Code run without a known price leaves the day's euros unknown.
    expect(
      (
        await botLimit({
          reader: reader(0),
          limit: () => null,
          now: () => at,
          priceEur: () => 0,
          reported: () => ({ tokens: 10, eur: null }),
        }).usage('c1')
      ).eur,
    ).toBeNull();
  });

  it('has no room at the limit, or without settings', async () => {
    const at5000 = botLimit({
      reader: reader(5000),
      limit: () => ({ kind: 'tokens', perDay: 5000 }),
      now: () => at,
    });
    expect(await at5000.hasRoom('c1')).toBe(false);
    expect(
      await botLimit({
        reader: reader(0),
        limit: () => null,
        now: () => at,
      }).hasRoom('c1'),
    ).toBe(false);
    expect(
      await botLimit({
        reader: reader(9e9),
        limit: () => ({ kind: 'none' }),
        now: () => at,
      }).hasRoom('c1'),
    ).toBe(true);
  });
});
