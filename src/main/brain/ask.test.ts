import { CLAUDE_UNATTENDED } from '../agents/claudeUnattended';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BRAIN_JOB_TITLE } from '../../shared/brain';
import { ASK_CAP_MESSAGE } from '../../shared/brainAsk';
import type { Command } from '../platform/Platform';
import type { AskProgress } from '../../shared/askProgress';
import type { RunInput } from './runRecorder';
import {
  askClaudeFlags,
  askOpencodeArgs,
  askOpencodePermission,
  BrainAsks,
  opencodeConfigFiles,
  opencodeRulePatterns,
  type BrainAsksDeps,
} from './ask';
import { brainOpencodePermission } from './templates';

const claudeOut = (result: string, id: string) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    result,
    session_id: id,
  });

type Call = {
  cmd: Command;
  onLine?: (line: string) => void;
  cwd: string;
  input: string;
  timeoutMs: number;
  env?: Record<string, string>;
  signal?: AbortSignal;
};
let calls: Call[];
let run: (cmd: Command, o: Omit<Call, 'cmd'>) => Promise<string>;
let clock: number;

function asks(over: Partial<BrainAsksDeps> = {}) {
  return new BrainAsks({
    platform: {
      claudeCommand: (_c, flags) => ({ command: 'claude', args: flags ?? [] }),
      opencodeCommand: (_b, args) => ({
        command: 'opencode',
        args: args ?? [],
      }),
    },
    run: (cmd, o) => {
      calls.push({ cmd, ...o });
      return run(cmd, o);
    },
    env: (id) => ({ SHELLIE_BRAIN_ID: id }),
    usedToday: () => 0,
    cap: () => 100,
    brainDir: (id) => `/brains/${id}`,
    model: () => 'sonnet',
    agent: () => 'claude',
    opencodeModel: () => null,
    ready: () => true,
    now: () => clock,
    heldReason: () => 'The skills are out of date',
    costOf: () => 0.03,
    rulePatterns: async () => ({ edit: [], bash: [] }),
    snapshot: async () => 'same',
    // Nothing is given unless a test says so: the brain folders here are not on disk.
    given: async () => '',
    ...over,
  });
}

beforeEach(() => {
  calls = [];
  clock = 1000;
  run = async () => {
    clock += 18_000;
    return claudeOut('Semicolons. Sources:\n- wiki/a.md', 's1');
  };
});

describe('the ask flags', () => {
  it('gives Claude Code only reading tools and never acceptEdits', () => {
    const f = askClaudeFlags('sonnet', null);
    expect(f).toEqual(
      expect.arrayContaining([
        '-p',
        '--tools',
        'Read,Glob,Grep',
        '--strict-mcp-config',
        '--model',
        'sonnet',
      ]),
    );
    // The run says what it does as it goes: a stream of events, with the text in pieces.
    expect(f[f.indexOf('--output-format') + 1]).toBe('stream-json');
    expect(f).toEqual(
      expect.arrayContaining(['--verbose', '--include-partial-messages']),
    );
    expect(f).not.toContain('acceptEdits');
    expect(f).not.toContain('--resume');
    expect(f[f.indexOf('--tools') + 1]).toBe('Read,Glob,Grep');
    const again = askClaudeFlags('sonnet', 's1');
    expect(again[again.indexOf('--resume') + 1]).toBe('s1');
    expect(again[again.indexOf('--tools') + 1]).toBe('Read,Glob,Grep');
  });

  it("denies every edit and command on OpenCode, the brain's own allowed git commands too", () => {
    const p = askOpencodePermission();
    expect(p.webfetch).toBe('deny');
    expect(p.edit['*']).toBe('deny');
    expect(p.bash['*']).toBe('deny');
    // A rule in the brain's opencode.json for a narrower pattern would win over '*': each is denied by name.
    for (const pattern of Object.keys(brainOpencodePermission().bash))
      expect(p.bash[pattern]).toBe('deny');
    for (const pattern of Object.keys(brainOpencodePermission().edit))
      expect(p.edit[pattern]).toBe('deny');
    expect(new Set(Object.values(p.bash))).toEqual(new Set(['deny']));
    expect(new Set(Object.values(p.edit))).toEqual(new Set(['deny']));
  });

  it("denies the patterns the brain's own opencode.json names as well", () => {
    const p = askOpencodePermission({
      edit: ['wiki/**'],
      bash: ['npm run *', 'git diff*'],
    });
    expect(p.edit['wiki/**']).toBe('deny');
    expect(p.bash['npm run *']).toBe('deny');
    expect(p.bash['git diff*']).toBe('deny');
  });

  it('reads the rule patterns of every config, with comments and trailing commas, agents included', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'brain-ask-'));
    const a = path.join(dir, 'opencode.json');
    const b = path.join(dir, 'opencode.jsonc');
    expect(await opencodeRulePatterns([a, b])).toEqual({ edit: [], bash: [] });
    await writeFile(
      a,
      JSON.stringify({
        permission: {
          edit: { '*': 'allow', 'wiki/**': 'allow' },
          bash: { 'npm run *': 'allow' },
          webfetch: 'deny',
        },
      }),
    );
    await writeFile(
      b,
      `{
  // the person's own rules, "//" inside a string stays: "http://x"
  "permission": { "bash": { "git *": "allow", /* block */ "ls http://x": "allow", }, "edit": "allow" },
  "agent": { "build": { "permission": { "bash": { "make *": "allow" }, "edit": { "*.md": "allow" } } } },
}`,
    );
    expect(await opencodeRulePatterns([a, b])).toEqual({
      edit: ['*', 'wiki/**', '*.md'],
      bash: ['npm run *', 'git *', 'ls http://x', 'make *'],
    });
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses rules it cannot read rather than guess', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'brain-ask-'));
    const a = path.join(dir, 'opencode.json');
    await writeFile(a, '{ not json');
    await expect(opencodeRulePatterns([a])).rejects.toThrow(
      `Shellie could not read ${a}, so it cannot make sure a question only reads. Fix the file, or ask in the brain's terminal.`,
    );
    await rm(dir, { recursive: true, force: true });
  });

  it('sends OpenCode a plain message, never a command whose template runs shell snippets', () => {
    const a = askOpencodeArgs('p/m', 's9');
    expect(a[0]).toBe('run');
    // `--command` puts the question through the command template, where !`…` runs in the shell and @path attaches a file.
    expect(a).not.toContain('--command');
    expect(a[a.indexOf('--title') + 1].startsWith(BRAIN_JOB_TITLE)).toBe(true);
    expect(a[a.indexOf('-m') + 1]).toBe('p/m');
    expect(a[a.indexOf('--session') + 1]).toBe('s9');
    expect(askOpencodeArgs(null, null)).not.toContain('--session');
    expect(askOpencodeArgs(null, null)).not.toContain('-m');
  });

  it('takes the web search, code search and subagent tools away on OpenCode', () => {
    const p = askOpencodePermission();
    expect(p.websearch).toBe('deny');
    expect(p.codesearch).toBe('deny');
    expect(p.task).toBe('deny');
  });

  it("lists every OpenCode config a run loads: the brain's and the person's own", () => {
    expect(
      opencodeConfigFiles(
        '/b',
        { OPENCODE_CONFIG: '/x/custom.json' },
        '/home/me',
      ),
    ).toEqual([
      path.join('/b', 'opencode.json'),
      path.join('/b', 'opencode.jsonc'),
      path.join('/b', '.opencode', 'opencode.json'),
      path.join('/b', '.opencode', 'opencode.jsonc'),
      path.join('/home/me', '.config', 'opencode', 'opencode.json'),
      path.join('/home/me', '.config', 'opencode', 'opencode.jsonc'),
      '/x/custom.json',
    ]);
    expect(
      opencodeConfigFiles('/b', { XDG_CONFIG_HOME: '/cfg' }, '/home/me'),
    ).toContain(path.join('/cfg', 'opencode', 'opencode.jsonc'));
  });
});

describe('BrainAsks', () => {
  it('sends the question on stdin as the ask prompt, in the brain folder, with the brain env and a 180 s limit', async () => {
    await asks().ask('t1', 'b1', 'Why? (ctx)', null);
    expect(calls).toHaveLength(1);
    expect(calls[0].cwd).toBe('/brains/b1');
    expect(calls[0].input).toBe('/ask Why? (ctx)');
    expect(calls[0].timeoutMs).toBe(180_000);
    expect(calls[0].env).toEqual({
      SHELLIE_BRAIN_ID: 'b1',
      ...CLAUDE_UNATTENDED,
    });
    expect(calls[0].cmd.args).toEqual([
      ...askClaudeFlags('sonnet', null),
      '--settings',
      expect.any(String),
    ]);
  });

  it('returns the answer, the session, the duration and the cost', async () => {
    expect(await asks().ask('t1', 'b1', 'Why?', null)).toEqual({
      ok: true,
      answer: {
        sessionId: 's1',
        answer: 'Semicolons. Sources:\n- wiki/a.md',
        durationMs: 18_000,
        costEur: 0.03,
        changed: false,
        steps: [],
        agent: 'claude',
      },
    });
  });

  it("says so when the brain's folder changed while the question ran", async () => {
    let n = 0;
    const out = await asks({ snapshot: async () => `state ${n++}` }).ask(
      't1',
      'b1',
      'Why?',
      null,
    );
    expect(out.ok && out.answer.changed).toBe(true);
    // A folder whose state cannot be read is not called unchanged.
    const blind = await asks({
      snapshot: async () => {
        throw new Error('not a git repo');
      },
    }).ask('t2', 'b1', 'Why?', null);
    expect(blind.ok && blind.answer.changed).toBe(true);
  });

  it('refuses an OpenCode question when its rules cannot be read', async () => {
    const out = await asks({
      agent: () => 'opencode',
      rulePatterns: async () => {
        throw new Error('Shellie could not read /b/opencode.json');
      },
    }).ask('t1', 'b1', 'Why?', null);
    expect(out).toEqual({
      ok: false,
      refused: null,
      message: 'Shellie could not read /b/opencode.json',
    });
    expect(calls).toHaveLength(0);
  });

  it('leaves the cost out when it cannot be read', async () => {
    const out = await asks({
      costOf: () => {
        throw new Error('no ledger');
      },
    }).ask('t1', 'b1', 'Why?', null);
    expect(out.ok && out.answer.costEur).toBe(null);
  });

  it('resumes the session on a follow-up', async () => {
    await asks().ask('t1', 'b1', 'And then?', 's1');
    expect(calls[0].cmd.args).toEqual([
      ...askClaudeFlags('sonnet', 's1'),
      '--settings',
      expect.any(String),
    ]);
  });

  it('denies every edit and command on OpenCode, on a follow-up too', async () => {
    run = async () =>
      [
        JSON.stringify({
          type: 'text',
          sessionID: 'o1',
          part: { type: 'text', text: 'An answer' },
        }),
      ].join('\n');
    const a = asks({
      agent: () => 'opencode',
      opencodeModel: () => 'p/m',
      rulePatterns: async () => ({ edit: [], bash: ['make *'] }),
    });
    await a.ask('t1', 'b1', 'Why? (ctx)', 's1');
    const c = calls[0];
    expect(c.cmd.command).toBe('opencode');
    expect(c.cmd.args).toEqual(askOpencodeArgs('p/m', 's1'));
    expect(c.input).toBe(
      'Load the ask skill and answer from this brain, reading only: Why? (ctx)',
    );
    expect(JSON.parse(c.env?.OPENCODE_CONFIG_CONTENT ?? '{}')).toEqual({
      permission: askOpencodePermission({ edit: [], bash: ['make *'] }),
      snapshot: false,
      lsp: false,
      formatter: false,
    });
    expect(
      JSON.parse(c.env?.OPENCODE_CONFIG_CONTENT ?? '{}').permission.bash[
        'make *'
      ],
    ).toBe('deny');
    expect(c.env?.SHELLIE_BRAIN_ID).toBe('b1');
  });

  it('is refused at the daily cap without running', async () => {
    const out = await asks({ usedToday: () => 100 }).ask(
      't1',
      'b1',
      'Why?',
      null,
    );
    expect(out).toEqual({
      ok: false,
      refused: 'cap',
      message: ASK_CAP_MESSAGE,
    });
    expect(calls).toHaveLength(0);
  });

  it('waits for what was used before it judges the cap', async () => {
    let used = 0;
    const out = await asks({
      readUsed: async () => {
        await Promise.resolve();
        used = 100;
      },
      usedToday: () => used,
    }).ask('t1', 'b1', 'Why?', null);
    expect(out).toMatchObject({ refused: 'cap' });
    expect(calls).toHaveLength(0);
  });

  it('refuses a second question while what was used is read, and frees the asker after a refusal', async () => {
    let answer = () => {};
    const a = asks({
      readUsed: () => new Promise<void>((r) => (answer = r)),
      usedToday: () => 100,
    });
    const first = a.ask('t1', 'b1', 'Why?', null);
    await expect(a.ask('t1', 'b1', 'And?', null)).rejects.toThrow(
      'already running',
    );
    answer();
    expect(await first).toMatchObject({ refused: 'cap' });
    const next = a.ask('t1', 'b1', 'Again?', null);
    answer();
    expect(await next).toMatchObject({ refused: 'cap' });
  });

  it('still holds the cap when what was used could not be fetched', async () => {
    const out = await asks({
      readUsed: async () => {
        throw new Error('no worker');
      },
      usedToday: () => 100,
    }).ask('t1', 'b1', 'Why?', null);
    expect(out).toMatchObject({ refused: 'cap' });
    expect(calls).toHaveLength(0);
  });

  it('is refused while the brain is held, with the reason', async () => {
    const out = await asks({ ready: () => false }).ask(
      't1',
      'b1',
      'Why?',
      null,
    );
    expect(out).toEqual({
      ok: false,
      refused: 'held',
      message: 'The skills are out of date',
    });
    expect(calls).toHaveLength(0);
  });

  it('says what the agent does while it reads, and keeps the steps with the answer', async () => {
    const seen: [string, AskProgress][] = [];
    const tool = (name: string, input: unknown) =>
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', name, input }] },
      });
    const delta = (text: string) =>
      JSON.stringify({
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'text_delta', text },
        },
      });
    run = async (_c, o) => {
      o.onLine?.(delta('Let me look.'));
      o.onLine?.(tool('Grep', { pattern: 'export' }));
      o.onLine?.(tool('Read', { file_path: '/brains/b1/wiki/a.md' }));
      o.onLine?.(tool('Read', { file_path: '/brains/b1/wiki/b.md' }));
      o.onLine?.(tool('Read', { file_path: '/brains/b1/wiki/a.md' }));
      o.onLine?.(delta('Semi'));
      o.onLine?.(delta('colons.'));
      return claudeOut('Semicolons.', 's1');
    };
    const out = await asks({ progress: (key, p) => seen.push([key, p]) }).ask(
      't1',
      'b1',
      'Why?',
      null,
    );
    expect(seen.every(([key]) => key === 't1')).toBe(true);
    expect(seen.at(-1)?.[1]).toEqual({
      steps: [
        { kind: 'search', label: 'Searched for “export”' },
        { kind: 'read', label: 'Read wiki/a.md' },
        { kind: 'read', label: 'Read wiki/b.md' },
        { kind: 'read', label: 'Read wiki/a.md' },
      ],
      earlier: 0,
      text: 'Semicolons.',
    });
    expect(out).toMatchObject({
      ok: true,
      answer: { answer: 'Semicolons.', pagesRead: 2 },
    });
    if (!out.ok) throw new Error('not ok');
    expect(out.answer.steps).toHaveLength(4);
  });

  it('takes the answer from the lines when the collected output was cut before it', async () => {
    run = async (_c, o) => {
      o.onLine?.(claudeOut('Semicolons.', 's7'));
      // What a run that printed more than the runner keeps looks like: the result line is not in it.
      return '{"type":"user","message":{}}';
    };
    expect(await asks().ask('t1', 'b1', 'Why?', null)).toMatchObject({
      ok: true,
      answer: { answer: 'Semicolons.', sessionId: 's7' },
    });
  });

  it("reads OpenCode's finished tool calls as steps", async () => {
    const seen: AskProgress[] = [];
    run = async (_c, o) => {
      o.onLine?.(
        JSON.stringify({
          type: 'tool_use',
          part: {
            tool: 'read',
            state: { status: 'completed', input: { filePath: 'wiki/a.md' } },
          },
        }),
      );
      return [
        JSON.stringify({ type: 'step_start', sessionID: 'o1' }),
        JSON.stringify({ type: 'text', part: { text: 'Semicolons.' } }),
      ].join('\n');
    };
    const out = await asks({
      agent: () => 'opencode',
      progress: (_key, p) => seen.push(p),
    }).ask('t1', 'b1', 'Why?', null);
    expect(seen.at(-1)?.steps).toEqual([
      { kind: 'read', label: 'Read wiki/a.md' },
    ]);
    expect(out).toMatchObject({ ok: true, answer: { pagesRead: 1 } });
  });

  it('answers as before when the agent says nothing readable on the way', async () => {
    const out = await asks().ask('t1', 'b1', 'Why?', null);
    expect(out).toMatchObject({ ok: true, answer: { sessionId: 's1' } });
    if (!out.ok) throw new Error('not ok');
    expect(out.answer.steps).toEqual([]);
    expect(out.answer).not.toHaveProperty('pagesRead');
  });

  it('continues a session only on the agent that held it', async () => {
    const a = asks();
    // The same agent: continued, and the answer names it.
    const same = await a.ask('t1', 'b1', 'And?', 's1', 'claude');
    expect(calls[0].cmd.args).toContain('--resume');
    expect(same).toMatchObject({ ok: true, answer: { agent: 'claude' } });
    if (!same.ok) throw new Error('not ok');
    expect(same.answer).not.toHaveProperty('restarted');
    // Not known (an answer of before this was kept): continued, as it was.
    await a.ask('t1', 'b1', 'And?', 's1');
    expect(calls[1].cmd.args).toContain('--resume');
    // The brain is on another agent now: a new conversation, said so.
    const other = await a.ask('t1', 'b1', 'And?', 'ses_1', 'opencode');
    expect(calls[2].cmd.args).not.toContain('--resume');
    expect(other).toMatchObject({
      ok: true,
      answer: { agent: 'claude', restarted: true },
    });
  });

  it('stop aborts the run and resolves Stopped', async () => {
    run = (_c, o) =>
      new Promise((_res, rej) =>
        o.signal?.addEventListener('abort', () => rej(new Error('stopped'))),
      );
    const a = asks();
    const p = a.ask('t1', 'b1', 'Why?', null);
    await Promise.resolve();
    a.stop('t1');
    expect(await p).toEqual({
      ok: false,
      refused: null,
      message: 'Stopped',
      stopped: true,
    });
    // The key is free again.
    run = async () => claudeOut('ok', 's2');
    expect((await a.ask('t1', 'b1', 'Again?', null)).ok).toBe(true);
  });

  it('says the program is missing in plain words', async () => {
    run = async () => {
      throw Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' });
    };
    expect(await asks().ask('t1', 'b1', 'Why?', null)).toEqual({
      ok: false,
      refused: null,
      message: 'Claude Code was not found',
    });
    expect(
      await asks({ agent: () => 'opencode' }).ask('t2', 'b1', 'Why?', null),
    ).toEqual({
      ok: false,
      refused: null,
      message: 'OpenCode (opencode) was not found',
    });
  });

  it('reports a run that printed nothing as a failure', async () => {
    run = async () => '';
    const out = await asks().ask('t1', 'b1', 'Why?', null);
    expect(out).toEqual({
      ok: false,
      refused: null,
      message: 'Claude Code printed nothing',
    });
  });

  it('refuses a second question for the same key while one runs', async () => {
    let finish: (s: string) => void = () => undefined;
    run = () => new Promise((res) => (finish = res));
    const a = asks();
    const first = a.ask('t1', 'b1', 'Why?', null);
    await Promise.resolve();
    await expect(a.ask('t1', 'b1', 'Again?', null)).rejects.toThrow(
      'A question is already running',
    );
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    finish(claudeOut('ok', 's1'));
    expect((await first).ok).toBe(true);
  });

  it('a question starting with "-" or "/" stays stdin text', async () => {
    await asks().ask('t1', 'b1', '--help', null);
    expect(calls[0].cmd.args).not.toContain('--help');
    expect(calls[0].input).toBe('/ask --help');
  });
});

describe('BrainAsks run log', () => {
  let recorded: RunInput[];
  const logged = (over: Partial<BrainAsksDeps> = {}) =>
    asks({ runs: { record: (r) => recorded.push(r) }, ...over });
  beforeEach(() => {
    recorded = [];
  });

  it('logs an answered question as an ask run by hand that changed nothing, with its session', async () => {
    await logged().ask('t1', 'b1', 'Why?', null);
    expect(recorded).toEqual([
      {
        brainId: 'b1',
        channel: 'ask',
        outcome: 'nothing',
        startedAt: new Date(1000).toISOString(),
        sessionId: 's1',
        byHand: true,
        agent: true,
      },
    ]);
  });

  it('logs a failed question as failed, with the session it continued', async () => {
    run = async () => '';
    await logged().ask('t1', 'b1', 'Why?', 's0');
    expect(recorded).toEqual([
      expect.objectContaining({
        channel: 'ask',
        outcome: 'failed',
        sessionId: 's0',
        byHand: true,
        agent: true,
      }),
    ]);
  });

  it('logs a question refused at the budget as waited, and one refused while held not at all', async () => {
    await logged({ usedToday: () => 100 }).ask('t1', 'b1', 'Why?', null);
    await logged({ ready: () => false }).ask('t1', 'b1', 'Why?', null);
    expect(recorded).toEqual([
      expect.objectContaining({
        channel: 'ask',
        outcome: 'waited',
        sessionId: null,
        byHand: true,
        // Refused before anything ran.
        agent: false,
      }),
    ]);
  });

  it('logs a stopped question as stopped', async () => {
    run = (_c, o) =>
      new Promise((_res, rej) =>
        o.signal?.addEventListener('abort', () => rej(new Error('stopped'))),
      );
    const a = logged();
    const p = a.ask('t1', 'b1', 'Why?', null);
    await Promise.resolve();
    a.stop('t1');
    await p;
    expect(recorded).toEqual([
      expect.objectContaining({
        channel: 'ask',
        outcome: 'stopped',
        agent: true,
      }),
    ]);
  });

  it('a record that throws does not fail the ask', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = await asks({
      runs: {
        record: () => {
          throw new Error('disk full');
        },
      },
    }).ask('t1', 'b1', 'Why?', null);
    expect(out.ok).toBe(true);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('BrainAsks and what a question is given', () => {
  const given =
    'Shellie already read index.md.\n\n<brain-file path="index.md">\n# Acme\n</brain-file>';

  it("puts the index after a conversation's first question and shows it as read", async () => {
    const out = await asks({
      given: async (dir) => {
        expect(dir).toBe('/brains/b1');
        return given;
      },
    }).ask('t1', 'b1', 'Why?', null);
    expect(calls[0].input).toBe(`/ask Why?\n\n${given}`);
    expect(out.ok && out.answer.steps?.[0]).toEqual({
      kind: 'read',
      label: 'index.md',
    });
  });

  it('gives OpenCode the same text in its plain message', async () => {
    run = async () =>
      JSON.stringify({
        type: 'text',
        sessionID: 'o1',
        part: { type: 'text', text: 'An answer' },
      });
    await asks({ agent: () => 'opencode', given: async () => given }).ask(
      't1',
      'b1',
      'Why?',
      null,
    );
    expect(calls[0].input).toBe(
      `Load the ask skill and answer from this brain, reading only: Why?\n\n${given}`,
    );
  });

  it('gives a follow-up nothing: its conversation has the index', async () => {
    let asked = 0;
    await asks({
      given: async () => {
        asked++;
        return given;
      },
    }).ask('t1', 'b1', 'And then?', 's1');
    expect(asked).toBe(0);
    expect(calls[0].input).toBe('/ask And then?');
  });
});
