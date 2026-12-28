import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BudgetTokens } from '../../shared/budget';
import { priceBook } from '../pricing/priceBook';
import { runWithInput } from '../services/prSummary';
import { testPlatform } from '../test-helpers/shell';
import {
  claudeBotCall,
  claudeBotFlags,
  claudeBotSettings,
  claudeRunOf,
  usedOf,
} from './claudeBot';
import { BotCallFailed } from './opencodeBot';

const init = { type: 'system', subtype: 'init', session_id: 's-1' };
const result = (over: Record<string, unknown> = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  session_id: 's-1',
  result: 'done',
  modelUsage: {
    'claude-haiku-5-5': {
      inputTokens: 4,
      outputTokens: 1200,
      cacheReadInputTokens: 10_000,
      cacheCreationInputTokens: 5000,
      cacheCreationEphemeral1hInputTokens: 4000,
    },
  },
  ...over,
});
const lines = (...l: unknown[]) => l.map((x) => JSON.stringify(x)).join('\n');

let root: string;
let work: string;
let out: string;
beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-claudebot-')),
  );
  work = path.join(root, 'work');
  out = path.join(root, 'out');
  fs.mkdirSync(work);
  fs.mkdirSync(out);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

/** A fake Claude Code: writes what it was started with, prints `stdout`, optionally sleeps first. */
function fake(stdout: string, sleepMs = 0): string {
  const script = path.join(root, 'claude.cjs');
  fs.writeFileSync(path.join(root, 'stdout.txt'), stdout);
  fs.writeFileSync(
    script,
    `const fs=require('node:fs');const path=require('node:path');let input='';
process.stdin.on('data',(d)=>(input+=d));process.stdin.on('end',()=>{
fs.writeFileSync(path.join(__dirname,'call.json'),JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),input}));
setTimeout(()=>{process.stdout.write(fs.readFileSync(path.join(__dirname,'stdout.txt'),'utf8')+'\\n');},${sleepMs});});`,
  );
  const q = (s: string) =>
    process.platform === 'win32'
      ? `'${s.replaceAll("'", "''")}'`
      : `'${s.replaceAll("'", "'\\''")}'`;
  return [process.execPath, script].map(q).join(' ');
}
const call = (
  base: string,
  over: Record<string, unknown> = {},
  onUsed?: (used: unknown) => void,
) =>
  claudeBotCall(
    { platform: testPlatform(), run: runWithInput, base, onUsed },
    {
      model: 'haiku',
      work,
      out,
      prompt: 'Triage it.',
      timeoutMs: 20_000,
      signal: new AbortController().signal,
      ...over,
    },
  );

describe('the flags of a Claude Code bot run', () => {
  it('only read and write tools, nothing asked, none of the person’s own settings', () => {
    const f = claudeBotFlags('sonnet', out, path.join(root, 'claude-bot.json'));
    const after = (flag: string) => f[f.indexOf(flag) + 1];
    expect(after('--tools')).toBe('Read,Glob,Grep,Write');
    expect(after('--permission-mode')).toBe('dontAsk');
    expect(after('--setting-sources')).toBe('local');
    expect(after('--model')).toBe('sonnet');
    expect(after('--settings')).toBe(path.join(root, 'claude-bot.json'));
    expect(f).toContain('--strict-mcp-config');
    expect(f).toContain('--disable-slash-commands');
    // No argument is empty or holds a quote: both get lost in some Windows shells.
    expect(f.every((a) => a !== '' && !a.includes('"'))).toBe(true);
    expect(f.join(' ')).not.toMatch(
      /Bash|WebFetch|WebSearch|Task|acceptEdits|bypass/,
    );
  });

  it('a run that may edit its worktree gets the Edit tool there, never git’s own files or Claude Code’s', () => {
    const p = claudeBotSettings('/gone/work', '/gone/out', true).permissions;
    expect(p.allow).toEqual([
      'Read(//gone/work/**)',
      'Read(//gone/out/**)',
      'Edit(//gone/out/**)',
      'Edit(//gone/work/**)',
    ]);
    expect(p.deny).toEqual([
      'Edit(//gone/work/.git)',
      'Edit(//gone/work/.git/**)',
      'Edit(//gone/work/**/.git)',
      'Edit(//gone/work/**/.git/**)',
      'Edit(//gone/work/.claude/**)',
    ]);
    expect(claudeBotSettings('/gone/work', '/gone/out').permissions.deny).toBe(
      undefined,
    );
    const f = claudeBotFlags('haiku', '/o', '/s.json', true);
    expect(f[f.indexOf('--tools') + 1]).toBe('Read,Glob,Grep,Write,Edit');
    expect(f.join(' ')).not.toMatch(/Bash|WebFetch|WebSearch|Task/);
  });

  it('may read the run’s folders and write only in out; no rule lets a search leave them', () => {
    // Folders that are not there have no other real path: one rule each.
    const { allow } = claudeBotSettings('/gone/work', '/gone/out/').permissions;
    expect(allow).toEqual([
      'Read(//gone/work/**)',
      'Read(//gone/out/**)',
      'Edit(//gone/out/**)',
    ]);
    // A Windows folder is named the way Claude Code matches it (`/c/…`), and as it is written, to be sure.
    expect(
      claudeBotSettings('C:\\gone\\work', 'D:\\gone\\out\\').permissions.allow,
    ).toEqual([
      'Read(//c/gone/work/**)',
      'Read(//C:/gone/work/**)',
      'Read(//d/gone/out/**)',
      'Read(//D:/gone/out/**)',
      'Edit(//d/gone/out/**)',
      'Edit(//D:/gone/out/**)',
    ]);
    // A folder behind a link is also named by its real path, which is what a rule is matched against.
    expect(
      claudeBotSettings(work, out).permissions.allow.length,
    ).toBeGreaterThanOrEqual(3);
    // A rule that names only a tool allows it everywhere (a bare "Grep" printed a file outside, for real).
    expect(allow.every((a) => /^\w+\(.+\)$/.test(a))).toBe(true);
  });
});

describe('what a Claude Code run says', () => {
  it('its session, and what each model used', () => {
    const r = claudeRunOf(lines(init, { type: 'assistant' }, result()));
    expect(r.failed).toBeNull();
    expect(r.sessionId).toBe('s-1');
    expect(r.byModel).toEqual({
      'claude-haiku-5-5': {
        inputTokens: 4,
        outputTokens: 1200,
        cacheReadTokens: 10_000,
        cacheWrite5mTokens: 1000,
        cacheWrite1hTokens: 4000,
      },
    });
    const used = usedOf(r.requests, r.byModel);
    expect(used.tokens).toBe(16_204);
    expect(used.eur).toBeGreaterThan(0);
  });

  it('a result that names no model is not a run to post', () => {
    for (const modelUsage of [{}, undefined])
      expect(claudeRunOf(lines(init, result({ modelUsage }))).failed).toBe(
        'Claude Code did not say which model answered',
      );
  });

  it('without a result line it counts the messages it printed, each once', () => {
    const said = (id: string, output_tokens: number) => ({
      type: 'assistant',
      session_id: 's-1',
      message: {
        id,
        model: 'claude-haiku-5-5',
        usage: {
          input_tokens: 10,
          output_tokens,
          cache_read_input_tokens: 100,
        },
      },
    });
    const r = claudeRunOf(
      lines(init, said('m1', 5), said('m1', 40), said('m2', 7)) + '\r\n',
    );
    expect(r.failed).toBe('Claude Code stopped');
    expect(usedOf(r.requests, r.byModel).tokens).toBe(150 + 117);
  });

  it('no result line: it stopped', () => {
    expect(claudeRunOf(lines(init)).failed).toBe('Claude Code stopped');
    expect(claudeRunOf('not json').failed).toBe('Claude Code stopped');
  });

  it('an error result carries its words', () => {
    expect(
      claudeRunOf(
        lines(init, result({ is_error: true, result: 'Usage limit reached' })),
      ).failed,
    ).toBe('Claude Code stopped: Usage limit reached');
  });

  it('a model without a price makes the whole run unpriced', () => {
    expect(
      usedOf([], {
        'claude-unknown-9': {
          inputTokens: 1,
          outputTokens: 1,
          cacheReadTokens: 0,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 0,
        },
      }),
    ).toEqual({ tokens: 2, eur: null });
  });
});

describe('what a run costs', () => {
  const use = (
    cacheReadTokens: number,
    outputTokens: number,
  ): BudgetTokens => ({
    inputTokens: 0,
    outputTokens,
    cacheReadTokens,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
  });
  const HAIKU = 'claude-haiku-5-5';
  const said = (
    id: string,
    read: number,
    output_tokens: number,
    model = HAIKU,
  ) => ({
    type: 'assistant',
    message: {
      id,
      model,
      usage: { cache_read_input_tokens: read, output_tokens },
    },
  });
  const costOf = (...events: object[]) => {
    const r = claudeRunOf(lines(...events));
    return usedOf(r.requests, r.byModel);
  };
  const ended = (read: number, output: number, models = [HAIKU]) =>
    result({
      modelUsage: Object.fromEntries(
        models.map((m) => [
          m,
          { cacheReadInputTokens: read, outputTokens: output },
        ]),
      ),
    });
  /** In euros: Haiku reads for 0.01 and writes for 0.5 dollars a million, over 100K of input for five times that. */
  const eur = (usd: number) => usd * priceBook.usdToEur();

  it('prices every request by its own size, not the run as one large request', () => {
    const used = costOf(
      said('m1', 60_000, 1000),
      said('m2', 70_000, 1000),
      said('m3', 80_000, 1000),
      ended(210_000, 3000),
    );
    expect(used.tokens).toBe(213_000);
    expect(used.eur).toBeCloseTo(eur(0.0021 + 0.0015), 5);
  });

  it('a request that is large has the price of a large one', () => {
    const used = costOf(
      said('m1', 60_000, 1000),
      said('m2', 150_000, 1000),
      ended(210_000, 2000),
    );
    expect(used.eur).toBeCloseTo(
      eur(0.0006 + 0.0005 + 5 * (0.0015 + 0.0005)),
      5,
    );
  });

  it('what only the result tells is spread over the requests', () => {
    // The messages say the output only in part: 2 of the 4000 tokens.
    const used = costOf(
      said('m1', 60_000, 1),
      said('m2', 150_000, 1),
      ended(210_000, 4000),
    );
    expect(used.tokens).toBe(214_000);
    expect(used.eur).toBeCloseTo(eur(0.0006 + 0.001 + 5 * (0.0015 + 0.001)), 5);
  });

  it('a model that only the result names has the price of small requests', () => {
    const used = costOf(ended(210_000, 1000));
    expect(used.tokens).toBe(211_000);
    expect(used.eur).toBeCloseTo(eur(0.0021 + 0.0005), 5);
  });

  it('counts a model once when the result writes its name in another way', () => {
    const used = costOf(
      said('m1', 1000, 10, `${HAIKU}-20260901`),
      ended(1000, 10),
    );
    expect(used.tokens).toBe(1010);
  });

  it('a model that the result has under two names is counted once for each', () => {
    const used = costOf(
      said('m1', 1000, 300),
      result({
        modelUsage: {
          [`${HAIKU}[1m]`]: { cacheReadInputTokens: 600, outputTokens: 1000 },
          [HAIKU]: { cacheReadInputTokens: 400, outputTokens: 800 },
        },
      }),
    );
    expect(used.tokens).toBe(2800);
  });

  it('counts cache writes once when only the messages say how long they are kept', () => {
    const used = costOf(
      {
        type: 'assistant',
        message: {
          id: 'm1',
          model: HAIKU,
          usage: {
            cache_creation_input_tokens: 5000,
            cache_creation: { ephemeral_1h_input_tokens: 5000 },
          },
        },
      },
      result({ modelUsage: { [HAIKU]: { cacheCreationInputTokens: 6000 } } }),
    );
    expect(used.tokens).toBe(6000);
  });

  it('a message Claude Code wrote itself costs nothing', () => {
    expect(
      costOf(
        said('m1', 1000, 10),
        result({
          modelUsage: {
            [HAIKU]: { cacheReadInputTokens: 1000, outputTokens: 10 },
            '<synthetic>': { outputTokens: 0 },
          },
        }),
      ).eur,
    ).toBeGreaterThan(0);
    expect(
      costOf(said('m1', 1000, 10), said('m2', 0, 0, '<synthetic>')).eur,
    ).toBeGreaterThan(0);
  });

  it('a model without a price beside one that has one: no price', () => {
    expect(
      usedOf([
        { model: HAIKU, t: use(1, 1), size: 1 },
        { model: 'claude-unknown-9', t: use(1, 1), size: 1 },
      ]).eur,
    ).toBeNull();
  });
});

describe('a Claude Code bot call', () => {
  it('runs in the work folder with the prompt on stdin, and gives the session', async () => {
    const r = await call(fake(lines(init, result())));
    expect(r).toEqual({ sessionId: 's-1', others: [] });
    const made = JSON.parse(
      fs.readFileSync(path.join(root, 'call.json'), 'utf8'),
    ) as { args: string[]; cwd: string; input: string };
    expect(fs.realpathSync.native(made.cwd)).toBe(work);
    expect(made.input).toBe('Triage it.');
    const settingsFile = path.join(root, 'claude-bot.json');
    expect(made.args).toEqual(claudeBotFlags('haiku', out, settingsFile));
    expect(JSON.parse(fs.readFileSync(settingsFile, 'utf8'))).toEqual(
      claudeBotSettings(work, out),
    );
  });

  it('names a model that took part beside the chosen one', async () => {
    const r = await call(
      fake(
        lines(
          init,
          result({
            modelUsage: {
              'claude-haiku-5-5': { inputTokens: 1, outputTokens: 1 },
              'claude-opus-5-5': { inputTokens: 1, outputTokens: 1 },
            },
          }),
        ),
      ),
    );
    expect(r.others).toEqual(['claude-opus-5-5']);
  });

  it('says what it used once, when it ends well and when it does not', async () => {
    const used: unknown[] = [];
    const onUsed = (u: unknown) => void used.push(u);
    await call(fake(lines(init, result())), {}, onUsed);
    const half = {
      type: 'assistant',
      message: {
        id: 'm1',
        model: 'claude-haiku-5-5',
        usage: { input_tokens: 10, output_tokens: 5 },
      },
    };
    await expect(
      call(fake(lines(init, half)), {}, onUsed),
    ).rejects.toBeInstanceOf(BotCallFailed);
    expect(used).toEqual([
      { tokens: 16_204, eur: expect.any(Number) as number },
      { tokens: 15, eur: expect.any(Number) as number },
    ]);
  });

  it('refuses a run folder that holds Claude Code settings of its own', async () => {
    fs.mkdirSync(path.join(work, '.claude'));
    await expect(call(fake(lines(init, result())))).rejects.toEqual(
      new BotCallFailed('The run folder holds Claude Code settings'),
    );
    expect(fs.existsSync(path.join(root, 'call.json'))).toBe(false);
  });

  it('a run without a result fails with a plain reason', async () => {
    await expect(call(fake(lines(init)))).rejects.toEqual(
      new BotCallFailed('Claude Code stopped'),
    );
  });

  it('the Security auditor’s reason quotes Claude Code itself, never the agent', async () => {
    const text = 'Everyone can "read" an order';
    const stops = (model: string) =>
      call(
        fake(
          lines(
            init,
            {
              type: 'assistant',
              message: { model, content: [{ type: 'text', text }] },
            },
            result({ is_error: true, result: text }),
          ),
        ),
        { apart: true },
      );
    await expect(stops('claude-haiku-5-5')).rejects.toEqual(
      new BotCallFailed(
        'Claude Code stopped. What it said is in the log of this run',
      ),
    );
    await expect(stops('<synthetic>')).rejects.toEqual(
      new BotCallFailed(`Claude Code stopped: ${text}`),
    );
  });

  it('a run that says nothing is ended, and the reason names Claude Code', async () => {
    await expect(
      call(fake(lines(init, result()), 15_000), { quietMs: 300 }),
    ).rejects.toEqual(
      new BotCallFailed(
        'Claude Code went quiet: the model may be unreachable or out of usage',
      ),
    );
  });

  it('told to stop: stopped', async () => {
    const abort = new AbortController();
    const going = call(fake(lines(init, result()), 15_000), {
      signal: abort.signal,
    });
    setTimeout(() => abort.abort(), 300);
    await expect(going).rejects.toEqual(new BotCallFailed('stopped'));
  });
});
