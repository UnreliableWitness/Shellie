import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isWindows, testPlatform } from '../test-helpers/shell';
import { inProcessTerminalHost } from '../test-helpers/terminalHost';
import type { TerminalMeta } from './protocol';

let dir: string;
let hosts: ReturnType<typeof inProcessTerminalHost>[];
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'thc-'));
  hosts = [];
});
afterEach(async () => {
  for (const h of hosts) await h.stop();
  rmSync(dir, { recursive: true, force: true });
});

const harness = () => {
  const h = inProcessTerminalHost(dir);
  hosts.push(h);
  return h;
};

const until = async (f: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  expect(f()).toBe(true);
};

const meta = (id: string): TerminalMeta => ({
  id,
  taskId: 'task',
  command: 'sh',
  args: [],
  cwd: dir,
});

/** A shell command line that reads one line and echoes it back as `got:<line>`. */
const readAndEcho = () =>
  testPlatform().shellCommand(
    isWindows
      ? 'Write-Output ready; $x = Read-Host; Write-Output "got:$x"'
      : 'echo ready; read x; echo got:$x',
  );

const spawnOptions = (
  command: { command: string; args: string[] },
  id: string,
) => ({
  file: command.command,
  args: command.args,
  cols: 80,
  rows: 24,
  cwd: dir,
  env: Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] => e[1] !== undefined,
    ),
  ),
  meta: meta(id),
});

describe('TerminalHostClient', () => {
  it('connect returns null when no host runs', async () => {
    const h = harness();
    expect(await h.client.connect()).toBeNull();
    expect(h.launches()).toBe(0);
  });

  it('spawn launches the host when none runs, then streams output', async () => {
    const h = harness();
    let out = '';
    let exitCode: unknown = 'none';
    const { proc, started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('echo hello-host'), 't1'),
      { data: (d) => (out += d), exit: (c) => (exitCode = c) },
    );
    await started;
    expect(h.launches()).toBe(1);
    expect(proc.pid).toBeGreaterThan(0);
    await until(() => exitCode !== 'none');
    expect(out).toContain('hello-host');
    expect(exitCode).toBe(0);
  });

  it('a second client attaches to a running terminal, gets its scrollback and types into it', async () => {
    const h = harness();
    let first = '';
    const { started } = h.client.spawn(spawnOptions(readAndEcho(), 'r1'), {
      data: (d) => (first += d),
      exit: () => {},
    });
    await started;
    // The shell is reading once it said ready; that output is in the scrollback.
    await until(() => first.includes('ready'), 30_000);
    h.client.detach();

    const second = h.newClient();
    const listed = await second.connect();
    expect(listed).toHaveLength(1);
    const [term] = listed ?? [];
    expect(term).toMatchObject({ meta: meta('r1'), exited: false });
    let out = '';
    let exitCode: unknown = 'none';
    const { proc, scrollback } = second.attach(term.n, {
      data: (d) => (out += d),
      exit: (c) => (exitCode = c),
    });
    const back = await scrollback;
    expect(back).toContain('ready');
    expect(back).toBe(first);
    proc.write('hi\r');
    await until(() => exitCode !== 'none');
    expect(out).toContain('got:hi');
    expect(exitCode).toBe(0);
    expect(h.launches()).toBe(1);

    // New spawns continue numbering after the host's terminals.
    const next = second.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'r2'),
      {
        data: () => {},
        exit: () => {},
      },
    );
    await next.started;
    const all = await second.connect();
    expect(all?.map((t) => t.n)).toEqual([term.n, term.n + 1]);
  });

  it('ptys exit with hostLost when the host goes away', async () => {
    const h = harness();
    const exits: [unknown, boolean | undefined][] = [];
    const { started } = h.client.spawn(spawnOptions(readAndEcho(), 'l1'), {
      data: () => {},
      exit: (c, lost) => exits.push([c, lost]),
    });
    await started;
    await h.stop();
    await until(() => exits.length === 1);
    expect(exits).toEqual([[undefined, true]]);
  });

  it('fails a spawn when the host does not start', async () => {
    const h = inProcessTerminalHost(dir, {
      launch: async () => {},
      connectTimeoutMs: 300,
    });
    hosts.push(h);
    const { started } = h.client.spawn(
      spawnOptions(testPlatform().shellCommand('exit 0'), 'n1'),
      { data: () => {}, exit: () => {} },
    );
    await expect(started).rejects.toThrow('The terminal host did not start');
  });

  it('releasePort resolves null without a host', async () => {
    const h = harness();
    expect(await h.client.releasePort()).toBeNull();
  });
});
