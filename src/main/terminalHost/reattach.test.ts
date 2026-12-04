import { describe, expect, it } from 'vitest';
import type { PtyListeners, PtyProcess } from '../ptyHost/client';
import { TerminalManager } from '../services/TerminalManager';
import type { HostTerminal } from './protocol';
import { claimTerminals, reattach, type ReattachClient } from './reattach';

const term = (n: number, id: string, exited = false): HostTerminal => ({
  n,
  meta: { id, taskId: 'task', command: 'sh', args: [], cwd: '/' },
  pid: 100 + n,
  startedAt: 1,
  exited,
  ...(exited ? { exitCode: 0 } : {}),
});

const proc = (): PtyProcess => ({
  write: () => undefined,
  resize: () => undefined,
  kill: () => undefined,
});

/** A terminal host client: `connect` answers `list` (never, when undefined); `scrollback` is what attach gives. */
function fakeClient(o: {
  list?: HostTerminal[] | null;
  scrollback?: (n: number) => Promise<string>;
}) {
  const discarded: { n: number; exited: boolean }[] = [];
  const attached: number[] = [];
  let detached = 0;
  const client: ReattachClient & {
    attach(
      n: number,
      on: PtyListeners,
    ): { proc: PtyProcess; scrollback: Promise<string> };
    detach(): void;
    spawn(): never;
  } = {
    connect: () =>
      o.list === undefined
        ? new Promise<never>(() => undefined)
        : Promise.resolve(o.list),
    discard: (t) => discarded.push({ n: t.n, exited: t.exited }),
    attach: (n) => {
      attached.push(n);
      return {
        proc: proc(),
        scrollback: o.scrollback?.(n) ?? Promise.resolve(`scroll ${n}`),
      };
    },
    detach: () => {
      detached++;
    },
    spawn: () => {
      throw new Error('no spawns here');
    },
  };
  return {
    client,
    discarded,
    attached,
    detached: () => detached,
  };
}

function setup(o: Parameters<typeof fakeClient>[0]) {
  const f = fakeClient(o);
  const terminals = new TerminalManager(f.client);
  const events: [string, Record<string, unknown> | undefined][] = [];
  const logs: string[] = [];
  const run = (claimed: (id: string) => boolean, timeoutMs = 5000) =>
    reattach({
      client: f.client,
      terminals,
      claimed,
      timeoutMs,
      track: (event, props) => events.push([event, props]),
      log: (line) => logs.push(line),
    });
  return { ...f, terminals, events, logs, run };
}

describe('claimTerminals', () => {
  it('claimTerminals adopts tabs and brain terminals and kills the rest', () => {
    const tab = term(1, 'tab-1');
    const brain = term(2, 'brain-term');
    const closed = term(3, 'closed-tab');
    const gone = term(4, 'gone', true);
    const tabs = new Set(['tab-1', 'brain-term']);
    expect(
      claimTerminals([tab, brain, closed, gone], (id) => tabs.has(id)),
    ).toEqual({ adopt: [tab, brain], kill: [closed, gone] });
  });
});

describe('reattach', () => {
  it('adopts the claimed terminals, discards the rest and says how many it took', async () => {
    const s = setup({
      list: [
        term(1, 'a'),
        term(2, 'b', true),
        term(3, 'old'),
        term(4, 'x', true),
      ],
    });
    await s.run((id) => id === 'a' || id === 'b');
    expect(s.terminals.ids().sort()).toEqual(['a', 'b']);
    expect(s.terminals.buffer('a')).toContain('scroll 1');
    expect(s.terminals.isRunning('a')).toBe(true);
    expect(s.terminals.isRunning('b')).toBe(false);
    expect(s.discarded).toEqual([
      { n: 3, exited: false },
      { n: 4, exited: true },
    ]);
    expect(s.events).toEqual([
      ['terminalHost.reattached', { terminals: 2, exitedMeanwhile: 1 }],
    ]);
    expect(s.logs).toEqual([]);
  });

  it('sends nothing when no host runs', async () => {
    const s = setup({ list: null });
    await s.run(() => true);
    expect(s.terminals.ids()).toEqual([]);
    expect(s.events).toEqual([]);
  });

  it('reattach gives up after the timeout and leaves the manager empty', async () => {
    const s = setup({});
    await s.run(() => true, 20);
    expect(s.terminals.ids()).toEqual([]);
    expect(s.detached()).toBe(1);
    expect(s.logs).toEqual(['[terminals] reattach failed']);
    expect(s.events).toEqual([
      ['terminalHost.connectFailed', { reason: 'timeout' }],
    ]);
  });

  it('gives up on an adopt whose scrollback never comes, and adopts nothing after', async () => {
    const s = setup({
      list: [term(1, 'a'), term(2, 'b'), term(3, 'c')],
      scrollback: (n) =>
        n === 2 ? new Promise<never>(() => undefined) : Promise.resolve(''),
    });
    await s.run(() => true, 20);
    expect(s.terminals.ids()).toEqual([]);
    expect(s.attached).toEqual([1, 2]);
    // Nothing is killed on a failed reattach: the next launch may still claim them.
    expect(s.discarded).toEqual([]);
    expect(s.events).toEqual([
      ['terminalHost.connectFailed', { reason: 'timeout' }],
    ]);
  });

  it('reports a failed adopt as refused', async () => {
    const s = setup({ list: [term(1, 'a'), term(2, 'a')] });
    await s.run(() => true);
    expect(s.terminals.ids()).toEqual([]);
    expect(s.logs).toEqual(['[terminals] reattach failed']);
    expect(s.events).toEqual([
      ['terminalHost.connectFailed', { reason: 'refused' }],
    ]);
  });
});
