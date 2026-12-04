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

function setup(o: Parameters<typeof fakeClient>[0] & { failAdopt?: string }) {
  const f = fakeClient(o);
  const manager = new TerminalManager(f.client);
  const terminals = {
    adopt: (t: HostTerminal) =>
      t.meta.id === o.failAdopt
        ? Promise.reject(new Error('adopt failed'))
        : manager.adopt(t),
    detachAll: () => manager.detachAll(),
  };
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
  return { ...f, terminals: manager, events, logs, run };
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

  it('keeps one terminal per tab id: a running one first, then the newest', () => {
    const exited = term(1, 'a', true);
    const older = term(2, 'a');
    const newer = term(3, 'a');
    const onlyExited = term(4, 'b', true);
    const newerExited = term(5, 'b', true);
    expect(
      claimTerminals(
        [exited, older, newer, onlyExited, newerExited],
        () => true,
      ),
    ).toEqual({
      adopt: [newer, newerExited],
      kill: [exited, older, onlyExited],
    });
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

  it('gives up on an adopt whose scrollback never comes and keeps none of the others', async () => {
    const s = setup({
      list: [term(1, 'a'), term(2, 'b'), term(3, 'c')],
      scrollback: (n) =>
        n === 2 ? new Promise<never>(() => undefined) : Promise.resolve(''),
    });
    await s.run(() => true, 20);
    expect(s.terminals.ids()).toEqual([]);
    // The adopts run at once: all three attached, then let go of at the timeout.
    expect(s.attached).toEqual([1, 2, 3]);
    // Nothing is killed on a failed reattach: the next launch may still claim them.
    expect(s.discarded).toEqual([]);
    expect(s.events).toEqual([
      ['terminalHost.connectFailed', { reason: 'timeout' }],
    ]);
  });

  it('skips a terminal that fails to adopt and adopts the rest', async () => {
    const s = setup({
      list: [term(1, 'a'), term(2, 'bad'), term(3, 'c')],
      failAdopt: 'bad',
    });
    await s.run(() => true);
    expect(s.terminals.ids().sort()).toEqual(['a', 'c']);
    expect(s.discarded).toEqual([{ n: 2, exited: false }]);
    expect(s.logs).toEqual(['[terminals] could not reattach a terminal']);
    expect(s.events).toEqual([
      ['terminalHost.reattached', { terminals: 2, exitedMeanwhile: 0 }],
    ]);
  });

  it('adopts one terminal of a duplicated tab id and discards the other', async () => {
    const s = setup({ list: [term(1, 'a'), term(2, 'a')] });
    await s.run(() => true);
    expect(s.terminals.ids()).toEqual(['a']);
    expect(s.attached).toEqual([2]);
    expect(s.discarded).toEqual([{ n: 1, exited: false }]);
    expect(s.logs).toEqual([]);
  });
});
