import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rulePaths } from '../agents/claudeOutput';
import { ExitError, runWithInput } from '../agents/run';
import { testPlatform } from '../test-helpers/shell';
import { claudeBotCall, claudeBotFlags, claudeBotSettings } from './claudeBot';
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
  run: typeof runWithInput = runWithInput,
) =>
  claudeBotCall(
    { platform: testPlatform(), run, base, onUsed },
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
    const unread = [
      'Read(//gone/work/**/.git)',
      'Read(//gone/work/**/.git/**)',
      'Read(//gone/out/**/.git)',
      'Read(//gone/out/**/.git/**)',
    ];
    expect(p.deny).toEqual([
      ...unread,
      'Edit(//gone/work/.git)',
      'Edit(//gone/work/.git/**)',
      'Edit(//gone/work/**/.git)',
      'Edit(//gone/work/**/.git/**)',
      'Edit(//gone/work/.claude/**)',
    ]);
    expect(
      claudeBotSettings('/gone/work', '/gone/out').permissions.deny,
    ).toEqual(unread);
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

  it('says in its log which copy is closed to it', async () => {
    const shop = path.join(work, 'repos', 'shop');
    fs.mkdirSync(path.join(shop, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(shop, '.claude', 'settings.json'),
      JSON.stringify({
        permissions: { deny: [`Read(${rulePaths(shop)[0]})`] },
      }),
    );
    const said: string[] = [];
    await call(fake(lines(init, result())), {
      onLine: (l: string) => said.push(l),
    });
    expect(said[0]).toBe(
      'Closed to this run by settings on this computer: repos/shop',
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
      expect.objectContaining({
        tokens: 16_204,
        eur: expect.any(Number) as number,
      }),
      { tokens: 15, newTokens: 15, eur: expect.any(Number) as number },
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

  it.each([
    [Object.assign(new Error('spawn'), { code: 'ENOENT' }), 'was not found'],
    [new ExitError('x', 1, ''), 'stopped'],
  ])(
    'a program that is missing or ends badly: the reason names Claude Code',
    async (e, end) => {
      await expect(
        call('claude', {}, undefined, () => Promise.reject(e)),
      ).rejects.toMatchObject({ reason: `Claude Code ${end}` });
    },
  );

  it('told to stop: stopped', async () => {
    const abort = new AbortController();
    const going = call(fake(lines(init, result()), 15_000), {
      signal: abort.signal,
    });
    setTimeout(() => abort.abort(), 300);
    await expect(going).rejects.toEqual(new BotCallFailed('stopped'));
  });
});
