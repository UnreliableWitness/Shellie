import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BrainAgent } from '../../shared/brain';
import type { AskProgress } from '../../shared/askProgress';
import {
  codexAnswer,
  codexBegin,
  codexPlays,
  codexRequest,
  CODEX_SESSION,
  noCodex,
  type CodexRun,
} from '../test-helpers/codex';
import { agentClock, type AgentRun } from '../time/AgentRuns';
import { BrainAsks, type BrainAsksDeps } from './ask';
import type { RunInput } from './runRecorder';

const MODEL = 'gpt-6.3-astra';
const OTHER_SESSION = '11112222-3333-4444-8555-666677778888';

let root: string;
let home: string;
let dir: string;
let runs: CodexRun[];
let logged: RunInput[];
/** What the clock of this computer wrote down. */
let hours: AgentRun[];
let tick: number;
let act: (r: CodexRun) => Promise<void>;

const good = async (r: CodexRun) => {
  r.say(codexBegin);
  codexRequest(home, `r${runs.length}`, MODEL);
  r.say(...codexAnswer('Semicolons. Sources:\n- wiki/a.md'));
};
function asks(over: Partial<BrainAsksDeps> = {}) {
  const codex = codexPlays(async (r) => {
    runs.push(r);
    await act(r);
  });
  const no = () => {
    throw new Error('not this agent');
  };
  return new BrainAsks({
    platform: {
      claudeCommand: no,
      opencodeCommand: no,
      codexCommand: codex.codexCommand,
    },
    run: agentClock({
      run: codex.run,
      add: (r) => hours.push(r),
      now: () => (tick += 1000),
    }).run,
    codex: {
      home,
      find: async () => ({ found: true, version: '0.180.0', path: '/x' }),
    },
    env: () => ({}),
    usedToday: () => 0,
    cap: () => 100,
    brainDir: () => dir,
    model: () => 'sonnet',
    agent: () => 'codex',
    opencodeModel: () => null,
    codexModel: () => MODEL,
    ready: () => true,
    now: () => Date.now(),
    heldReason: () => 'held',
    costOf: () => 0.03,
    snapshot: async () => 'same',
    runs: {
      record: async (r: RunInput) => {
        logged.push(r);
      },
    } as unknown as BrainAsksDeps['runs'],
    given: async () => '',
    ...over,
  });
}

beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-codexask-')),
  );
  [home, dir] = ['home', 'brain'].map((d) => path.join(root, d)) as [
    string,
    string,
  ];
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(dir, 'wiki'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'wiki/a.md'), 'PAGE');
  runs = [];
  logged = [];
  hours = [];
  tick = 0;
  act = good;
});
afterEach(() =>
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 }),
);

/** One stretch of work that a person waited for, in the session of the run. */
const ASKED = {
  id: expect.any(String),
  tool: 'codex',
  session: CODEX_SESSION,
  at: [[expect.any(Number), expect.any(Number)]],
  asked: true,
};

describe('a question on Codex', () => {
  it('is answered from the brain, with its session, and nothing can be written', async () => {
    const said: AskProgress[] = [];
    let read = '';
    let wrote = '';
    act = async (r) => {
      read = await r.call('read_file', { path: 'wiki/a.md' });
      for (const tool of ['write_file', 'edit_file', 'remove_file'])
        wrote += await r.call(tool, { path: 'wiki/b.md', content: 'x' });
      r.say(codexBegin, {
        type: 'item.completed',
        item: {
          type: 'mcp_tool_call',
          status: 'completed',
          server: 'shellie',
          tool: 'read_file',
          arguments: { path: 'wiki/a.md' },
        },
      });
      codexRequest(home, 'r1', MODEL);
      r.say(...codexAnswer('Semicolons.'));
    };
    const out = await asks({ progress: (_k, p) => void said.push(p) }).ask(
      't1',
      'b1',
      'Why?',
      null,
    );
    expect(out).toEqual({
      ok: true,
      answer: {
        sessionId: CODEX_SESSION,
        answer: 'Semicolons.',
        durationMs: expect.any(Number),
        costEur: 0.03,
        changed: false,
        steps: [{ kind: 'read', label: 'Read wiki/a.md' }],
        pagesRead: 1,
        agent: 'codex',
      },
    });
    expect(read).toContain('PAGE');
    expect(wrote.match(/"isError":true/g)).toHaveLength(3);
    expect(fs.readdirSync(path.join(dir, 'wiki'))).toEqual(['a.md']);
    expect(runs[0]!.o.cwd).toBe(dir);
    expect(runs[0]!.o.input).toContain('The argument is: Why?');
    expect(hours).toEqual([ASKED]);
    expect(runs[0]!.args).toContain(MODEL);
    expect(said.at(-1)?.steps).toHaveLength(1);
    expect(logged).toEqual([
      expect.objectContaining({ outcome: 'nothing', sessionId: CODEX_SESSION }),
    ]);
  });

  it('goes on in its session on a follow-up', async () => {
    const out = await asks().ask('t1', 'b1', 'And?', CODEX_SESSION, 'codex');
    expect(runs[0]!.args.slice(0, 3)).toEqual([
      'exec',
      'resume',
      CODEX_SESSION,
    ]);
    expect(out).toMatchObject({ ok: true });
    expect(out.ok && out.answer).not.toHaveProperty('restarted');
  });

  it.each(['claude', 'opencode', null, undefined] as const)(
    'begins anew after a session of %s, and says so',
    async (was: BrainAgent | null | undefined) => {
      const out = await asks().ask('t1', 'b1', 'And?', OTHER_SESSION, was);
      expect(runs[0]!.args.join(' ')).not.toContain(OTHER_SESSION);
      expect(runs[0]!.args).not.toContain('resume');
      expect(out).toMatchObject({ ok: true, answer: { restarted: true } });
    },
  );

  it('never gives a session of Codex to another agent', async () => {
    const seen: string[][] = [];
    await asks({
      agent: () => 'claude',
      platform: {
        claudeCommand: (_c, flags) => {
          seen.push(flags ?? []);
          return { command: 'claude', args: flags ?? [] };
        },
        opencodeCommand: () => ({ command: '', args: [] }),
        codexCommand: () => ({ command: '', args: [] }),
      },
      run: async () =>
        JSON.stringify({ type: 'result', result: 'x', session_id: 's' }),
    }).ask('t1', 'b1', 'And?', CODEX_SESSION, 'codex');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.join(' ')).not.toContain(CODEX_SESSION);
  });

  it('Stop ends it, and the session is in the log', async () => {
    const a = asks();
    act = (r) =>
      new Promise((_, reject) => {
        r.say(codexBegin);
        r.o.signal!.addEventListener('abort', () =>
          reject(new Error('killed')),
        );
        a.stop('t1');
      });
    expect(await a.ask('t1', 'b1', 'Why?', null)).toMatchObject({
      ok: false,
      stopped: true,
    });
    expect(logged).toEqual([
      expect.objectContaining({ outcome: 'stopped', sessionId: CODEX_SESSION }),
    ]);
    expect(hours).toEqual([ASKED]);
  });

  it('says why it cannot answer', async () => {
    expect(
      await asks({ codex: noCodex }).ask('t1', 'b1', 'Why?', null),
    ).toMatchObject({
      ok: false,
      message: expect.stringContaining('Codex'),
    });
    expect(hours).toEqual([]);
    act = async (r) => {
      r.say(codexBegin);
      r.say({
        type: 'turn.failed',
        error: { message: "You've hit your usage limit." },
      });
      throw new Error('exit 1');
    };
    expect(await asks().ask('t1', 'b1', 'Why?', null)).toMatchObject({
      ok: false,
      message: expect.stringContaining('usage limit'),
    });
    expect(hours).toEqual([ASKED]);
  });
});
