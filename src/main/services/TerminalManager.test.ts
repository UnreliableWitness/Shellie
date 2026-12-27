import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  echoCmd,
  failCmd,
  isWindows,
  sleepCmd,
  testPlatform,
} from '../test-helpers/shell';
import {
  inProcessTerminalHost,
  tempTerminalHosts,
} from '../test-helpers/terminalHost';
import { LeakMatcher } from '../secrets/LeakMatcher';
import type { PtyListeners, TerminalHost } from '../terminalHost/client';
import type { HostTerminal } from '../terminalHost/protocol';
import {
  mergeEnv,
  normaliseExitCode,
  type OutputFilter,
  schemeReport,
  schemeReportsAfter,
  TerminalManager,
  UNKNOWN_EXIT,
} from './TerminalManager';

/** command and args that run one command line in this OS's shell, as a `run` terminal does. */
const sh = (cmd: string) => testPlatform().runCommand(cmd);

const managers: TerminalManager[] = [];
const hosts = tempTerminalHosts();
const create = (o?: {
  killWaitMs?: number;
  now?: () => number;
  flushMs?: number;
}) => {
  const m = new TerminalManager(hosts.client(), o);
  managers.push(m);
  return m;
};

const waitFor = (m: TerminalManager, id: string) =>
  new Promise<number>((resolve) => {
    const listener = (exitedId: string, code: number) => {
      if (exitedId !== id) return;
      m.off('exit', listener);
      resolve(code);
    };
    m.on('exit', listener);
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(async () => {
  for (const m of managers) for (const id of m.ids()) m.kill(id);
  managers.length = 0;
  await hosts.stopAll();
});

describe('TerminalManager', () => {
  it('spawns a process, streams its output and reports exit', async () => {
    const m = create();
    const chunks: string[] = [];
    m.on('data', (_id, d) => chunks.push(d));
    const exited = waitFor(m, 't1');
    m.spawn({
      id: 't1',
      taskId: 'task',
      cwd: os.tmpdir(),
      ...sh(echoCmd('hello-shellie')),
    });
    expect(await exited).toBe(0);
    expect(chunks.join('')).toContain('hello-shellie');
    expect(m.buffer('t1')).toContain('hello-shellie');
    expect(m.isRunning('t1')).toBe(false);
  });

  it('prints text as output without sending it to the program, and knows its pid', async () => {
    const m = create();
    const chunks: string[] = [];
    m.on('data', (_id, d) => chunks.push(d));
    const exited = waitFor(m, 'p1');
    m.spawn({
      id: 'p1',
      taskId: 'task',
      cwd: os.tmpdir(),
      ...sh(echoCmd('after-it')),
    });
    m.print('p1', '$ shown first\r\n');
    expect(await exited).toBe(0);
    expect(chunks[0]).toBe('$ shown first\r\n');
    expect(m.buffer('p1')).toMatch(/^\$ shown first\r\n[\s\S]*after-it/);
  });

  it('killTree passes a running terminal’s pid, never an exited one’s (it may be reused), and forgets it', async () => {
    const pids: (number | undefined)[] = [];
    const m = new TerminalManager(hosts.client(), {
      killTree: (pid, kill, done) => {
        pids.push(pid);
        kill();
        done();
      },
    });
    managers.push(m);
    await m.spawn({
      id: 'live',
      taskId: 'task',
      cwd: os.tmpdir(),
      ...sh(sleepCmd(30)),
    });
    const exited = waitFor(m, 'done');
    await m.spawn({
      id: 'done',
      taskId: 'task',
      cwd: os.tmpdir(),
      ...sh(echoCmd('x')),
    });
    await exited;
    let called = 0;
    m.killTree('live', () => called++);
    m.killTree('done', () => called++);
    m.killTree('missing');
    expect(pids).toEqual([expect.any(Number), undefined, undefined]);
    expect(called).toBe(2);
    expect(m.has('live')).toBe(false);
    expect(m.has('done')).toBe(false);
  });

  it.skipIf(isWindows).each([
    [
      'the program itself',
      `trap '' HUP; echo pid:$$; while :; do sleep 1; done`,
    ],
    ['what it started', `(trap '' HUP; exec sleep 60) & echo pid:$!; wait`],
  ])(
    'end ends %s when it takes no notice of the hang-up',
    async (_who, cmd) => {
      const m = create({ killWaitMs: 300 });
      await m.spawn({
        id: 'deaf',
        taskId: 'task',
        cwd: os.tmpdir(),
        ...sh(cmd),
      });
      await vi.waitFor(() => expect(m.buffer('deaf')).toMatch(/pid:\d+/), 5000);
      const pid = Number(/pid:(\d+)/.exec(m.buffer('deaf')!)![1]);
      await sleep(100);
      expect(await m.end('deaf')).toBe(true);
      expect(m.has('deaf')).toBe(false);
      await vi.waitFor(
        () => expect(() => process.kill(pid, 0)).toThrow(),
        3000,
      );
      expect(await m.end('deaf')).toBe(false);
    },
  );

  it.skipIf(isWindows)(
    'endFully also ends one that was killed before and took no notice',
    async () => {
      const m = create({ killWaitMs: 50 });
      await m.spawn({
        id: 'deaf',
        taskId: 'task',
        cwd: os.tmpdir(),
        ...sh(`trap '' HUP; echo pid:$$; while :; do sleep 1; done`),
      });
      await vi.waitFor(() => expect(m.buffer('deaf')).toMatch(/pid:\d+/), 5000);
      const pid = Number(/pid:(\d+)/.exec(m.buffer('deaf')!)![1]);
      await sleep(100);
      expect(await m.kill('deaf')).toBe(false);
      expect(() => process.kill(pid, 0)).not.toThrow();
      expect(await m.endFully('deaf', 5000)).toBe(true);
      expect(() => process.kill(pid, 0)).toThrow();
    },
  );

  it('endFully says no when the process stays, also when it is asked again, and yes for one that is not there', async () => {
    let listeners: PtyListeners | undefined;
    const host = {
      spawn: (_o: unknown, l: PtyListeners) => {
        listeners = l;
        return {
          proc: { pid: undefined, kill: () => undefined },
          started: Promise.resolve(),
        };
      },
    } as unknown as TerminalHost;
    const m = new TerminalManager(host, { killWaitMs: 10 });
    await m.spawn({
      id: 'stays',
      taskId: 't',
      cwd: '/',
      command: 'x',
      args: [],
    });
    expect(await m.endFully('stays', 60)).toBe(false);
    expect(await m.endFully('stays', 60)).toBe(false);
    const third = m.endFully('stays', 5000);
    listeners?.exit(0);
    expect(await third).toBe(true);
    expect(await m.endFully('stays', 60)).toBe(true);
    expect(await m.endFully('never there', 60)).toBe(true);
  });

  describe('endFully, once the terminal host is lost', () => {
    const lose = async (pid: number | undefined) => {
      let listeners: PtyListeners | undefined;
      const host = {
        spawn: (_o: unknown, l: PtyListeners) => {
          listeners = l;
          return {
            proc: { pid, kill: () => undefined },
            started: Promise.resolve(),
          };
        },
      } as unknown as TerminalHost;
      const killed: unknown[] = [];
      const m = new TerminalManager(host, {
        killWaitMs: 10,
        killTree: (p, kill, done) => {
          if (p !== undefined) killed.push(p);
          kill();
          done();
        },
      });
      await m.spawn({
        id: 'lost',
        taskId: 't',
        cwd: '/',
        command: 'x',
        args: [],
      });
      return { m, killed, lose: () => listeners?.exit(undefined, true) };
    };
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());
    const other = () =>
      spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);

    it('says no while its process is there, also after the tab was closed, and yes once that is gone', async () => {
      const child = other();
      try {
        const x = await lose(child.pid);
        x.lose();
        expect(await x.m.endFully('lost', 60)).toBe(false);
        expect(x.m.has('lost')).toBe(false);
        expect(await x.m.endFully('lost', 60)).toBe(false);
        // Nobody can tell that the pid is still its own.
        expect(x.killed).toEqual([]);
        const third = x.m.endFully('lost', 5000);
        child.kill('SIGKILL');
        expect(await third).toBe(true);
        expect(await x.m.endFully('lost', 60)).toBe(true);
      } finally {
        child.kill('SIGKILL');
      }
    });

    it('also when the person closed the tab, or the host went while it closed', async () => {
      const child = other();
      try {
        const x = await lose(child.pid);
        x.lose();
        await x.m.kill('lost');
        expect(await x.m.endFully('lost', 60)).toBe(false);
        const y = await lose(undefined);
        const closing = y.m.endFully('lost', 60);
        y.lose();
        expect(await closing).toBe(false);
      } finally {
        child.kill('SIGKILL');
      }
    });

    it('says no when the pid is not known', async () => {
      const x = await lose(undefined);
      x.lose();
      expect(await x.m.endFully('lost', 60)).toBe(false);
      expect(await x.m.endFully('lost', 60)).toBe(false);
    });

    it('knows the pid of one that an earlier Shellie started', async () => {
      const child = other();
      try {
        let listeners: PtyListeners | undefined;
        const host = {
          attach: (_n: number, l: PtyListeners) => {
            listeners = l;
            return {
              proc: { kill: () => undefined },
              scrollback: Promise.resolve(''),
            };
          },
        } as unknown as TerminalHost;
        const m = new TerminalManager(host, { killWaitMs: 10 });
        await m.adopt({
          n: 1,
          pid: child.pid!,
          startedAt: 0,
          exited: false,
          meta: { id: 'old', taskId: 't', cwd: '/', command: 'x', args: [] },
        });
        listeners?.exit(undefined, true);
        expect(await m.endFully('old', 60)).toBe(false);
        child.kill('SIGKILL');
        expect(await m.endFully('old', 5000)).toBe(true);
      } finally {
        child.kill('SIGKILL');
      }
    });
  });

  it('sets the task id under the new and the pre-rename name', async () => {
    const m = create();
    const exited = waitFor(m, 'env1');
    m.spawn({
      id: 'env1',
      taskId: 'task-env',
      cwd: os.tmpdir(),
      ...sh(
        isWindows
          ? 'Write-Output "ids:$env:SHELLIE_TASK_ID,$env:MIAC_TASK_ID,$env:SHELLIE_TERMINAL_ID"'
          : 'echo ids:$SHELLIE_TASK_ID,$MIAC_TASK_ID,$SHELLIE_TERMINAL_ID',
      ),
    });
    await exited;
    expect(m.buffer('env1')).toContain('ids:task-env,task-env,env1');
  });

  it('tells programs that xterm draws 24-bit colour', async () => {
    const m = create();
    const exited = waitFor(m, 'ct');
    m.spawn({
      id: 'ct',
      taskId: 't',
      cwd: os.tmpdir(),
      env: { COLORTERM: '' },
      ...sh(
        isWindows ? 'Write-Output "ct:$env:COLORTERM"' : 'echo ct:$COLORTERM',
      ),
    });
    await exited;
    expect(m.buffer('ct')).toContain('ct:truecolor');
  });

  it('writes to stdin and counts running terminals per task', async () => {
    const m = create();
    const exited = waitFor(m, 't2');
    m.spawn({
      id: 't2',
      taskId: 'task',
      cwd: os.tmpdir(),
      ...sh(
        isWindows
          ? '$x = [Console]::In.ReadLine(); Write-Output "got:$x"'
          : 'read x; echo got:$x',
      ),
    });
    expect(m.runningCount('task')).toBe(1);
    // ConPTY needs a carriage return for Enter; a POSIX pty accepts a line feed.
    m.write('t2', isWindows ? 'abc\r' : 'abc\n');
    expect(await exited).toBe(0);
    expect(m.buffer('t2')).toContain('got:abc');
    expect(m.runningCount('task')).toBe(0);
  });

  it('kills everything for a task and forgets the ids', async () => {
    const m = create();
    m.spawn({
      id: 'a',
      taskId: 'x',
      cwd: os.tmpdir(),
      ...sh(sleepCmd(30)),
    });
    m.spawn({
      id: 'b',
      taskId: 'x',
      cwd: os.tmpdir(),
      ...sh(sleepCmd(30)),
    });
    m.spawn({
      id: 'c',
      taskId: 'y',
      cwd: os.tmpdir(),
      ...sh(sleepCmd(30)),
    });
    m.killAllForTask('x');
    expect(m.runningCount('x')).toBe(0);
    expect(m.runningCount('y')).toBe(1);
    expect(() => m.write('a', 'x')).toThrow(/Unknown terminal/);
    // A relaunched app asks for tabs it never started: no buffer, and no error (#180).
    expect(m.buffer('missing')).toBeNull();
    m.kill('c');
  });

  it('restarts with the same options and clears the buffer', async () => {
    const m = create();
    const first = waitFor(m, 'r');
    m.spawn({
      id: 'r',
      taskId: 'task',
      cwd: os.tmpdir(),
      ...sh(echoCmd('run')),
    });
    await first;
    const second = waitFor(m, 'r');
    m.restart('r');
    await second;
    expect(m.buffer('r')!.split('run').length - 1).toBe(1);
  });

  it('restarts at the size the view last gave, not the default (#162)', async () => {
    const m = create();
    const sizeCmd = isWindows
      ? 'Write-Output "size:$($Host.UI.RawUI.WindowSize.Width)x$($Host.UI.RawUI.WindowSize.Height)"'
      : 'set -- $(stty size); echo "size:$2x$1"';
    const first = waitFor(m, 'sz');
    m.spawn({ id: 'sz', taskId: 'task', cwd: os.tmpdir(), ...sh(sizeCmd) });
    await first;
    m.resize('sz', 200, 50);
    const second = waitFor(m, 'sz');
    m.restart('sz');
    await second;
    expect(m.buffer('sz')).toContain('size:200x50');
  });

  it('refuses a duplicate id', () => {
    const m = create();
    m.spawn({
      id: 'd',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh(sleepCmd(30)),
    });
    expect(() =>
      m.spawn({
        id: 'd',
        taskId: 't',
        cwd: os.tmpdir(),
        ...sh(sleepCmd(30)),
      }),
    ).toThrow(/already/);
    expect(m.ids()).toEqual(['d']);
    m.kill('d');
  });

  it('restarting a running terminal does not surface the old process exit', async () => {
    const m = create();
    m.spawn({
      id: 'live',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh(sleepCmd(30)),
    });
    await sleep(100);
    const exits: number[] = [];
    m.on('exit', (id, code) => {
      if (id === 'live') exits.push(code);
    });
    const restarts: string[] = [];
    m.on('restart', (id) => restarts.push(id));
    m.restart('live');
    await sleep(300);
    expect(exits).toEqual([]);
    expect(restarts).toEqual(['live']);
    expect(m.isRunning('live')).toBe(true);
    m.kill('live');
  });

  it('keeps an exited id known until it is killed', async () => {
    const m = create();
    const exited = waitFor(m, 'e');
    m.spawn({
      id: 'e',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh(echoCmd('bye')),
    });
    await exited;
    expect(m.ids()).toEqual(['e']);
    m.kill('e');
    expect(m.ids()).toEqual([]);
  });

  it('ignores write and resize after exit', async () => {
    const m = create();
    const exited = waitFor(m, 'w');
    m.spawn({
      id: 'w',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh(failCmd(0)),
    });
    await exited;
    expect(() => m.write('w', 'x')).not.toThrow();
    expect(() => m.resize('w', 80, 24)).not.toThrow();
  });

  it('reports a non-zero exit code', async () => {
    const m = create();
    const exited = waitFor(m, 'n');
    m.spawn({
      id: 'n',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh(failCmd(3)),
    });
    expect(await exited).toBe(3);
  });

  it('keeps the terminal and its buffer when a restart fails to spawn', async () => {
    const m = create();
    const exited = waitFor(m, 'f');
    m.spawn({
      id: 'f',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh(echoCmd('before')),
    });
    await exited;
    const entry = (
      m as unknown as { entries: Map<string, { options: { args: string[] } }> }
    ).entries.get('f');
    if (!entry) throw new Error('missing entry');
    // node-pty reports a bad cwd asynchronously (exit 1), so force a synchronous spawn error instead.
    entry.options = { ...entry.options, args: [1 as unknown as string] };
    await expect(m.restart('f')).rejects.toThrow();
    expect(m.isRunning('f')).toBe(false);
    expect(m.buffer('f')).toContain('before');
  });

  it('kill resolves once the process has exited', async () => {
    // A long fallback, so resolving in time proves the exit was seen.
    const m = create({ killWaitMs: 60_000 });
    m.spawn({ id: 'k', taskId: 't', cwd: os.tmpdir(), ...sh(sleepCmd(30)) });
    await sleep(200);
    const pid = (
      m as unknown as { entries: Map<string, { proc: { pid: number } }> }
    ).entries.get('k')?.proc.pid;
    const started = Date.now();
    await m.kill('k');
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(m.has('k')).toBe(false);
    if (!isWindows && pid) expect(() => process.kill(pid, 0)).toThrow();
  });

  it('killAllForTask resolves once every terminal of the task has exited', async () => {
    const m = create({ killWaitMs: 60_000 });
    for (const id of ['p', 'q'])
      m.spawn({ id, taskId: 'x', cwd: os.tmpdir(), ...sh(sleepCmd(30)) });
    await sleep(200);
    await m.killAllForTask('x');
    expect(m.ids()).toEqual([]);
  });

  it('kill gives up waiting after the fallback when the process does not exit', async () => {
    const m = create({ killWaitMs: 300 });
    m.spawn({ id: 'z', taskId: 't', cwd: os.tmpdir(), ...sh(sleepCmd(30)) });
    await sleep(200);
    const entry = (
      m as unknown as { entries: Map<string, { proc: { kill(): void } }> }
    ).entries.get('z');
    if (!entry) throw new Error('missing entry');
    const realKill = entry.proc.kill.bind(entry.proc);
    entry.proc.kill = () => {};
    const started = Date.now();
    await m.kill('z');
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
    realKill();
  });

  it('kill of an unknown or exited terminal resolves at once', async () => {
    const m = create({ killWaitMs: 60_000 });
    await m.kill('nope');
    const exited = waitFor(m, 'gone');
    m.spawn({ id: 'gone', taskId: 't', cwd: os.tmpdir(), ...sh(failCmd(0)) });
    await exited;
    await m.kill('gone');
    expect(m.ids()).toEqual([]);
  });

  it('keeps the exit code and logs the exit, marking a lost host (#288)', () => {
    const exits: PtyListeners['exit'][] = [];
    const proc = { write() {}, resize() {}, kill() {} };
    const host: TerminalHost = {
      spawn: (_o, on) => {
        exits.push(on.exit);
        return { proc, started: Promise.resolve() };
      },
      attach: () => ({ proc, scrollback: Promise.resolve('') }),
      detach() {},
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const m = new TerminalManager(host);
      const opts = { taskId: 't', cwd: '/w', command: 'x', args: [] };
      void m.spawn({ id: 'a', ...opts });
      void m.spawn({ id: 'b', ...opts });
      expect(m.exitCode('a')).toBeNull();
      exits[0](7);
      exits[1](undefined, true);
      expect(m.exitCode('a')).toBe(7);
      expect(m.exitCode('b')).toBe(UNKNOWN_EXIT);
      expect(m.exitCode('unknown')).toBeNull();
      expect(log.mock.calls).toEqual([
        ['[terminals] a ended (code 7, host lost: false)'],
        ['[terminals] b ended (code unknown, host lost: true)'],
      ]);
    } finally {
      log.mockRestore();
    }
  });

  it('reports an unknown exit code as UNKNOWN_EXIT, never undefined', () => {
    expect(UNKNOWN_EXIT).toBe(-1);
    expect(normaliseExitCode(0)).toBe(0);
    expect(normaliseExitCode(3)).toBe(3);
    expect(normaliseExitCode(undefined)).toBe(UNKNOWN_EXIT);
    expect(normaliseExitCode(null)).toBe(UNKNOWN_EXIT);
    expect(normaliseExitCode(Number.NaN)).toBe(UNKNOWN_EXIT);
  });
});

// The `run` terminal wrapper inside ConPTY: the program must keep the console (no pipe in between).
describe.runIf(isWindows)('run terminals on Windows', () => {
  const node = `& '${process.execPath.replaceAll("'", "''")}'`;

  it('passes non-ASCII output from a native program through intact', async () => {
    const m = create();
    const exited = waitFor(m, 'u');
    // U+279C (the arrow Vite prints before "Local:"), then " ok".
    m.spawn({
      id: 'u',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh(
        `${node} -e 'process.stdout.write(String.fromCharCode(0x279C,32,111,107,10))'`,
      ),
    });
    expect(await exited).toBe(0);
    expect(m.buffer('u')).toContain(`${String.fromCharCode(0x279c)} ok`);
  });

  it('gives a native program a TTY', async () => {
    const m = create();
    const exited = waitFor(m, 'tty');
    m.spawn({
      id: 'tty',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh(
        `${node} -e 'process.stdout.write(String(process.stdout.isTTY===true))'`,
      ),
    });
    expect(await exited).toBe(0);
    expect(m.buffer('tty')).toContain('true');
  });

  it('native stderr with exit 0 succeeds', async () => {
    const m = create();
    const exited = waitFor(m, 'se');
    m.spawn({
      id: 'se',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh('cmd /c "echo warn 1>&2"'),
    });
    expect(await exited).toBe(0);
    expect(m.buffer('se')).toContain('warn');
  });

  it('passes a native exit code on', async () => {
    const m = create();
    const exited = waitFor(m, 'ne');
    m.spawn({
      id: 'ne',
      taskId: 't',
      cwd: os.tmpdir(),
      ...sh('cmd /c exit 5'),
    });
    expect(await exited).toBe(5);
  });

  it('exits 1 on throw', async () => {
    const m = create();
    const exited = waitFor(m, 'th');
    m.spawn({ id: 'th', taskId: 't', cwd: os.tmpdir(), ...sh("throw 'boom'") });
    expect(await exited).toBe(1);
  });
});

describe('colour scheme reports (mode 2031)', () => {
  it('follows the last set or reset of mode 2031, also among other modes', () => {
    expect(schemeReportsAfter(false, 'hi')).toBe(false);
    expect(schemeReportsAfter(false, '\x1b[?2031h')).toBe(true);
    expect(schemeReportsAfter(false, '\x1b[?1004;2031;2004h')).toBe(true);
    expect(schemeReportsAfter(true, 'x\x1b[?2031lx')).toBe(false);
    expect(schemeReportsAfter(true, '\x1b[?2031l\x1b[?2031h')).toBe(true);
    expect(schemeReportsAfter(true, '\x1b[?20310h\x1b[?12031l')).toBe(true);
  });

  it('reports dark as 1 and light as 2', () => {
    expect(schemeReport('dark')).toBe('\x1b[?997;1n');
    expect(schemeReport('light')).toBe('\x1b[?997;2n');
  });

  it.skipIf(isWindows)(
    'writes the report only to a program that turned the mode on, even when split over chunks',
    async () => {
      const m = create();
      const run = (id: string, cmd: string) =>
        m.spawn({ id, taskId: 't', cwd: os.tmpdir(), ...sh(cmd) });
      // The tty echoes what is written, so the report shows up in the output.
      run('on', "printf '\\033[?20'; sleep 0.2; printf '31hREADY'; sleep 5");
      run('off', "printf 'READY'; sleep 5");
      await vi.waitFor(() => {
        expect(m.buffer('on')).toContain('READY');
        expect(m.buffer('off')).toContain('READY');
      });
      m.reportScheme('on', 'light');
      m.reportScheme('off', 'light');
      m.reportScheme('unknown', 'light');
      await vi.waitFor(() => expect(m.buffer('on')).toContain('[?997;2n'));
      await sleep(300);
      expect(m.buffer('off')).not.toContain('997');
    },
  );
});

describe('TerminalManager run time', () => {
  it('tells how long a terminal ran until it exited (#109)', async () => {
    let now = 1_000;
    const m = create({ now: () => now });
    const exited = waitFor(m, 't1');
    m.spawn({ id: 't1', taskId: 'task', cwd: os.tmpdir(), ...sh(failCmd(3)) });
    now = 1_250;
    expect(m.runMs('t1')).toBe(250);
    expect(await exited).toBe(3);
    now = 9_000;
    // Frozen at the exit: the time it ran, not the time since it started.
    expect(m.runMs('t1')).toBe(250);
    expect(m.runMs('unknown')).toBe(0);
  });
});

describe('TerminalManager output filter (leak watch)', () => {
  const KEY = 'sk_test_51HxAbCdEf';
  const matcher = LeakMatcher.from([
    { name: 'STRIPE_SECRET_KEY', value: KEY, env: 'development' },
  ]);
  const filter: OutputFilter = (_o, data, carry, final) =>
    matcher.mask(data, carry, final);
  /** Prints `a`, waits, then prints `b`: two pty chunks. */
  const twoParts = (a: string, b: string, thenSleep = 0) =>
    sh(
      isWindows
        ? `Write-Host -NoNewline '${a}'; Start-Sleep -Milliseconds 300; Write-Host -NoNewline '${b}'; Start-Sleep -Seconds ${thenSleep}`
        : `printf '${a}'; sleep 0.3; printf '${b}'; sleep ${thenSleep}`,
    );

  it('masks a value split over two chunks in the stream and the buffer, for filtered tabs only', async () => {
    const m = create({ flushMs: 2000 });
    m.setOutputFilter(filter);
    const chunks: string[] = [];
    m.on('data', (id, d) => {
      if (id === 'f1') chunks.push(d);
    });
    const exited = waitFor(m, 'f1');
    const plain = waitFor(m, 'p1');
    m.spawn({
      id: 'f1',
      taskId: 'task',
      cwd: os.tmpdir(),
      filtered: true,
      ...twoParts(`key=${KEY.slice(0, 9)}`, `${KEY.slice(9)} done`),
    });
    m.spawn({
      id: 'p1',
      taskId: 'task',
      cwd: os.tmpdir(),
      ...sh(echoCmd(`plain ${KEY}`)),
    });
    await exited;
    await plain;
    const shown = chunks.join('');
    expect(shown).toContain('key=[STRIPE_SECRET_KEY] done');
    expect(shown).not.toContain(KEY.slice(0, 9));
    expect(m.buffer('f1')).toContain('key=[STRIPE_SECRET_KEY] done');
    expect(m.buffer('f1')).not.toContain('sk_test');
    // A tab that is not an agent's is shown as it is.
    expect(m.buffer('p1')).toContain(`plain ${KEY}`);
  });

  it('shows a held-back tail after a short wait, so the terminal does not stall', async () => {
    const m = create({ flushMs: 30 });
    m.setOutputFilter(filter);
    m.spawn({
      id: 'f2',
      taskId: 'task',
      cwd: os.tmpdir(),
      filtered: true,
      ...twoParts('typing sk_', '', 30),
    });
    // A shell takes seconds to start on a Windows runner; the wait after its output is the 30 ms flush.
    await vi.waitFor(() => expect(m.buffer('f2')).toContain('typing sk_'), {
      timeout: 10_000,
    });
    expect(m.isRunning('f2')).toBe(true);
    m.kill('f2');
  });
});

describe('mergeEnv', () => {
  it('puts the given names over the process environment', () => {
    expect(
      mergeEnv({ A: '1', B: '2', U: undefined }, { B: '3' }, false),
    ).toEqual({ A: '1', B: '3' });
  });

  it('keeps names that differ only in case apart where case counts', () => {
    expect(mergeEnv({ Db: 'machine' }, { DB: 'secret' }, false)).toEqual({
      Db: 'machine',
      DB: 'secret',
    });
  });

  it('on Windows replaces the inherited name in any case, so one value is left', () => {
    expect(
      mergeEnv({ Db: 'machine', Path: 'C:\\bin' }, { DB: 'secret' }, true),
    ).toEqual({ DB: 'secret', Path: 'C:\\bin' });
  });
});

describe('TerminalManager adopting from the terminal host', () => {
  let dir: string;
  let hosts: ReturnType<typeof inProcessTerminalHost>[];
  let adopted: TerminalManager[];
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'tma-'));
    hosts = [];
    adopted = [];
  });
  afterEach(async () => {
    for (const m of adopted) await Promise.all(m.ids().map((id) => m.kill(id)));
    for (const h of hosts) await h.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Manager A on a terminal host, and `restart`: A lets go, and B on a new client adopts what the host runs. */
  const setup = () => {
    const h = inProcessTerminalHost(dir);
    hosts.push(h);
    const a = new TerminalManager(h.client);
    adopted.push(a);
    const restart = async (o: { filter?: OutputFilter } = {}) => {
      a.detachAll();
      const client = h.newClient();
      const list = await client.connect();
      expect(list).not.toBeNull();
      const b = new TerminalManager(client);
      adopted.push(b);
      if (o.filter) b.setOutputFilter(o.filter);
      for (const t of list ?? []) await b.adopt(t);
      return { b, list: list ?? [] };
    };
    return { a, restart };
  };

  it('adopt shows the scrollback and continues live output', async () => {
    const { a, restart } = setup();
    const options = {
      id: 'live',
      taskId: 'task',
      cwd: dir,
      env: { ONLY_THIS: '1' },
      ...sh(
        isWindows
          ? 'Write-Output before; $x = [Console]::In.ReadLine(); Write-Output "after:$x"; Start-Sleep -Seconds 5'
          : 'echo before; read x; echo after:$x; sleep 5',
      ),
    };
    await a.spawn(options);
    await vi.waitFor(() => expect(a.buffer('live')).toContain('before'), {
      timeout: 10_000,
    });
    const { b, list } = await restart();
    // The host keeps the spawn options as given: the tab's own environment, not the merged one.
    expect(list.find((t) => t.meta.id === 'live')?.meta).toEqual(options);
    expect(b.buffer('live')).toContain('before');
    expect(b.isRunning('live')).toBe(true);
    const chunks: string[] = [];
    b.on('data', (id, d) => {
      if (id === 'live') chunks.push(d);
    });
    b.write('live', 'go\r');
    await vi.waitFor(() => expect(chunks.join('')).toContain('after:go'), {
      timeout: 10_000,
    });
    expect(b.buffer('live')).toContain('after:go');
    // A has forgotten it without killing it.
    expect(a.has('live')).toBe(false);
  });

  it('adopt runs the scrollback through the output filter', async () => {
    const { a, restart } = setup();
    await a.spawn({
      id: 'f',
      taskId: 'task',
      cwd: dir,
      filtered: true,
      ...sh(
        isWindows
          ? "Write-Output 'key=SECRET'; Start-Sleep -Seconds 5"
          : 'echo key=SECRET; sleep 5',
      ),
    });
    await vi.waitFor(() => expect(a.buffer('f')).toContain('SECRET'), {
      timeout: 10_000,
    });
    const { b } = await restart({
      filter: (_o, data, carry) => ({
        text: (carry + data).replaceAll('SECRET', '[MASKED]'),
        carry: '',
      }),
    });
    expect(b.buffer('f')).toContain('key=[MASKED]');
    expect(b.buffer('f')).not.toContain('SECRET');
  });

  it.skipIf(isWindows)(
    'adopt keeps colour scheme reports on when the scrollback turned mode 2031 on',
    async () => {
      const { a, restart } = setup();
      await a.spawn({
        id: 'cs',
        taskId: 'task',
        cwd: dir,
        ...sh("printf '\\033[?2031hREADY'; sleep 5"),
      });
      await vi.waitFor(() => expect(a.buffer('cs')).toContain('READY'));
      const { b } = await restart();
      b.reportScheme('cs', 'light');
      // The tty echoes what is written, so the report shows up in the output.
      await vi.waitFor(() => expect(b.buffer('cs')).toContain('[?997;2n'));
    },
  );

  it('adopt of an exited terminal gives its exit code', async () => {
    const { a, restart } = setup();
    const exited = waitFor(a, 'x');
    await a.spawn({ id: 'x', taskId: 'task', cwd: dir, ...sh(failCmd(3)) });
    expect(await exited).toBe(3);
    const { b } = await restart();
    expect(b.has('x')).toBe(true);
    expect(b.isRunning('x')).toBe(false);
    expect(b.exitCode('x')).toBe(3);
    expect(b.buffer('x')).not.toBeNull();
    await b.kill('x');
    expect(b.has('x')).toBe(false);
  });

  it('adopt refuses an id it already knows', async () => {
    const { a, restart } = setup();
    await a.spawn({ id: 'd', taskId: 'task', cwd: dir, ...sh(sleepCmd(5)) });
    const { b, list } = await restart();
    await expect(b.adopt(list[0])).rejects.toThrow('Terminal d already exists');
  });

  it('heldTokens lists running terminals’ tokens only', async () => {
    const { a, restart } = setup();
    const tokens = (attention: string, run: string) => ({
      SHELLIE_ATTENTION_TOKEN: attention,
      SHELLIE_RUN_TOKEN: run,
    });
    const exited = waitFor(a, 'done');
    await a.spawn({
      id: 'done',
      taskId: 'task-2',
      cwd: dir,
      env: tokens('att-2', 'run-2'),
      ...sh(failCmd(0)),
    });
    await exited;
    await a.spawn({
      id: 'agent',
      taskId: 'task-1',
      cwd: dir,
      env: tokens('att-1', 'run-1'),
      ...sh(sleepCmd(5)),
    });
    await a.spawn({
      id: 'shell',
      taskId: 'task-1',
      cwd: dir,
      ...sh(sleepCmd(5)),
    });
    const expected = {
      attention: new Set(['att-1']),
      run: new Map([['run-1', 'task-1']]),
    };
    expect(a.heldTokens()).toEqual(expected);
    const { b } = await restart();
    expect(b.heldTokens()).toEqual(expected);
  });
});

describe('TerminalManager adopt with a hand-driven host', () => {
  const proc = { write() {}, resize() {}, kill() {} };
  const terminal = (filtered = false): HostTerminal => ({
    n: 0,
    meta: {
      id: 'h',
      taskId: 'task',
      command: 'sh',
      args: [],
      cwd: os.tmpdir(),
      filtered,
    },
    pid: 1,
    startedAt: 0,
    exited: false,
  });
  /** A host whose `attach` hands its listeners to `attached` and answers with `scrollback`. */
  const fakeHost = (
    scrollback: string,
    attached: (on: PtyListeners) => void = () => {},
  ) => {
    const host = {
      detached: 0,
      spawn: () => ({ proc, started: Promise.resolve() }),
      attach: (_n: number, on: PtyListeners) => {
        attached(on);
        return { proc, scrollback: Promise.resolve(scrollback) };
      },
      detach: () => {
        host.detached++;
      },
    } satisfies TerminalHost & { detached: number };
    return host;
  };

  it('adopts through the host and lets go of it on detachAll, without killing', async () => {
    const kills: number[] = [];
    const host = fakeHost('old');
    const m = new TerminalManager({
      ...host,
      attach: (n, on) => {
        const a = host.attach(n, on);
        return { ...a, proc: { ...a.proc, kill: () => kills.push(n) } };
      },
    });
    await m.adopt(terminal());
    expect(m.ids()).toEqual(['h']);
    expect(m.isRunning('h')).toBe(true);
    m.detachAll();
    expect(host.detached).toBe(1);
    expect(m.ids()).toEqual([]);
    expect(kills).toEqual([]);
  });

  it('shows live output that came before the scrollback after it', async () => {
    const m = new TerminalManager(fakeHost('old', (on) => on.data('live')));
    const chunks: string[] = [];
    m.on('data', (_id, d) => chunks.push(d));
    await m.adopt(terminal());
    expect(m.buffer('h')).toBe('oldlive');
    expect(chunks).toEqual(['old', 'live']);
    m.detachAll();
  });

  it('carries a value the filter held back from the scrollback into the live output', async () => {
    let on!: PtyListeners;
    const m = new TerminalManager(
      fakeHost('key=SECR', (l) => {
        on = l;
      }),
      { flushMs: 2000 },
    );
    const VALUE = 'SECRET';
    m.setOutputFilter((_o, data, carry, final) => {
      const text = (carry + data).replaceAll(VALUE, '[MASKED]');
      if (!final)
        for (let k = Math.min(VALUE.length - 1, text.length); k > 0; k--)
          if (VALUE.startsWith(text.slice(-k)))
            return { text: text.slice(0, -k), carry: text.slice(-k) };
      return { text, carry: '' };
    });
    const chunks: string[] = [];
    m.on('data', (_id, d) => chunks.push(d));
    await m.adopt(terminal(true));
    expect(m.buffer('h')).toBe('key=');
    on.data('ET!');
    expect(m.buffer('h')).toBe('key=[MASKED]!');
    expect(chunks.join('')).not.toContain(VALUE);
    m.detachAll();
  });
});
