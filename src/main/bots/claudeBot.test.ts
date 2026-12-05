import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runWithInput } from '../services/prSummary';
import { testPlatform } from '../test-helpers/shell';
import {
  claudeBotCall,
  claudeBotFlags,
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
const call = (base: string, over: Record<string, unknown> = {}) =>
  claudeBotCall(
    { platform: testPlatform(), run: runWithInput, base },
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
    const f = claudeBotFlags('sonnet', work, out);
    const after = (flag: string) => f[f.indexOf(flag) + 1];
    expect(after('--tools')).toBe('Read,Glob,Grep,Write');
    expect(after('--permission-mode')).toBe('dontAsk');
    expect(after('--setting-sources')).toBe('');
    expect(after('--model')).toBe('sonnet');
    expect(f).toContain('--strict-mcp-config');
    expect(f).toContain('--disable-slash-commands');
    expect(f.join(' ')).not.toMatch(
      /Bash|WebFetch|WebSearch|Task|acceptEdits|bypass/,
    );
  });

  it('may read the run folder and write only in out', () => {
    const f = claudeBotFlags('sonnet', work, out);
    const allow = (
      JSON.parse(f[f.indexOf('--settings') + 1]) as {
        permissions: { allow: string[] };
      }
    ).permissions.allow;
    const rule = (p: string) =>
      `/${p.replaceAll('\\', '/')}`.replace(/^\/(\w:)/, '//$1');
    expect(allow).toContain(`Read(${rule(work)}/**)`);
    expect(allow).toContain(`Edit(${rule(out)}/**)`);
    expect(allow.filter((a) => a.startsWith('Edit('))).toEqual([
      `Edit(${rule(out)}/**)`,
    ]);
    expect(
      allow.some((a) => a.startsWith('Write') || a.startsWith('Bash')),
    ).toBe(false);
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
    const used = usedOf(r.byModel);
    expect(used.tokens).toBe(16_204);
    expect(used.eur).toBeGreaterThan(0);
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
      usedOf({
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

describe('a Claude Code bot call', () => {
  it('runs in the work folder with the prompt on stdin, and gives the session and the use', async () => {
    const r = await call(fake(lines(init, result())));
    expect(r).toEqual({
      sessionId: 's-1',
      others: [],
      used: { tokens: 16_204, eur: expect.any(Number) as number },
    });
    const made = JSON.parse(
      fs.readFileSync(path.join(root, 'call.json'), 'utf8'),
    ) as { args: string[]; cwd: string; input: string };
    expect(fs.realpathSync.native(made.cwd)).toBe(work);
    expect(made.input).toBe('Triage it.');
    expect(made.args).toEqual(claudeBotFlags('haiku', work, out));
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

  it('a run without a result fails with a plain reason', async () => {
    await expect(call(fake(lines(init)))).rejects.toEqual(
      new BotCallFailed('Claude Code stopped'),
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
