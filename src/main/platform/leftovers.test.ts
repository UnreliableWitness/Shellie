import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { endMarked, namedCommand, watchGroups } from './leftovers';

describe('endMarked', () => {
  const list = async () =>
    [
      `${process.pid} 40 electron A=1`,
      '  51  50 node server.js HOME=/x CALL=abc PATH=/bin',
      '  52  50 node other.js CALL=abc',
      '  61  60 node server.js CALL=abcd',
      '  71  70 echo NOT_CALL=abc',
      '  81  40 node inside CALL=abc',
    ].join('\n');
  const ended = async (os: NodeJS.Platform) => {
    const pids: number[] = [];
    await endMarked('CALL', 'abc', {
      os,
      list,
      kill: (pid) => {
        pids.push(pid);
        throw new Error('ESRCH');
      },
    });
    return pids;
  };

  it('ends the groups of what carries the mark, never the group Shellie is in', async () => {
    expect(await ended('darwin')).toEqual([-50, 81]);
  });

  it('leaves Windows to the tree kill', async () => {
    expect(await ended('win32')).toEqual([]);
  });
});

describe('namedCommand', () => {
  const cmd = {
    command: '/bin/sh',
    args: ['-c', 'exit "$X"'],
    env: { X: '3' },
  };

  it.skipIf(process.platform === 'win32')(
    'runs the command as it is, under a shell that carries the name to the end',
    () => {
      const named = namedCommand(cmd, 'n-1');
      expect(named.env).toEqual({ X: '3' });
      expect(named.args).toContain('n-1');
      const { status } = spawnSync(named.command, named.args, {
        env: { ...process.env, ...named.env },
      });
      expect(status).toBe(3);
      const odd = namedCommand(
        { command: '/bin/echo', args: ['a  b', '$HOME', "'"] },
        'n-1',
      );
      expect(spawnSync(odd.command, odd.args).stdout.toString()).toBe(
        "a  b $HOME '\n",
      );
    },
  );

  it('is the command itself on Windows', () => {
    expect(namedCommand(cmd, 'n-1', 'win32')).toBe(cmd);
  });
});

describe('watchGroups', () => {
  type Row = [
    pid: number,
    parent: number,
    group: number,
    time: string,
    command?: string,
  ];
  const me = process.pid;
  const SHELLIE: Row = [me, 1, 40, '09:00:00', 'electron'];
  const AGENT: Row = [
    100,
    me,
    100,
    '10:00:00',
    "zsh -lc claude --session-id 's-1'",
  ];
  const text = (rows: Row[]) =>
    rows
      .map(
        ([pid, parent, group, time, command = 'zsh']) =>
          `  ${pid} ${parent} ${group} Wed Dec 23 ${time} 2026     ${command}`,
      )
      .join('\n');
  /** What is ended when each look, and then the end, sees the next of `lists`. */
  const ended = async (lists: Row[][], os: NodeJS.Platform = 'darwin') => {
    const pids: number[] = [];
    let n = 0;
    const w = watchGroups('s-1', {
      os,
      list: async () => text(lists[n++] ?? []),
      kill: (pid) => {
        pids.push(pid);
        throw new Error('ESRCH');
      },
    });
    for (let i = 1; i < lists.length; i++) await w.look();
    await w.end();
    return pids;
  };
  afterEach(() => void vi.useRealTimers());

  it('ends each group that began under the agent, also when its parent is gone', async () => {
    const seen: Row[] = [
      SHELLIE,
      AGENT,
      [200, 100, 200, '10:01:00'],
      [201, 200, 200, '10:01:00', 'sleep 1'],
      [202, 200, 202, '10:01:01', 'node server.js'],
      // Of somebody else: another tab, and one that only names the session.
      [300, me, 300, '10:00:00', 'claude --session-id s-2'],
      [301, 300, 301, '10:01:00'],
      [400, 1, 400, '10:00:00', 'grep s-1'],
    ];
    const left: Row[] = [
      SHELLIE,
      [200, 1, 200, '10:01:00'],
      [205, 200, 200, '10:03:00', 'sleep 1'],
      [202, 1, 202, '10:01:01', 'node server.js'],
      [301, 300, 301, '10:01:00'],
      [400, 1, 400, '10:00:00', 'grep s-1'],
    ];
    expect(await ended([seen, left])).toEqual([-200, -202]);
    expect(await ended([seen, left], 'win32')).toEqual([]);
  });

  it('finds the agent under the pty host, which starts it in the app, and leaves the host alone', async () => {
    const host: Row = [90, me, 40, '09:00:01', 'electron --type=utility'];
    const agent: Row = [100, 90, 100, '10:00:00', "zsh -lc claude 's-1'"];
    expect(
      await ended([
        [SHELLIE, host, agent, [200, 100, 200, '10:01:00']],
        [SHELLIE, host, [200, 1, 200, '10:01:00']],
      ]),
    ).toEqual([-200]);
  });

  it('finds what a group it knows starts later, with the agent gone', async () => {
    expect(
      await ended([
        [SHELLIE, AGENT, [200, 100, 200, '10:01:00']],
        [SHELLIE, [200, 1, 200, '10:01:00'], [210, 200, 210, '10:05:00']],
        [SHELLIE, [210, 1, 210, '10:05:00']],
      ]),
    ).toEqual([-210]);
  });

  it('knows a group by any member it saw, when the one that began it is gone', async () => {
    const child: Row = [201, 200, 200, '10:01:00', 'node'];
    const seen: Row[] = [SHELLIE, AGENT, [200, 100, 200, '10:01:00'], child];
    expect(await ended([seen, [SHELLIE, [201, 1, 200, '10:01:00']]])).toEqual([
      -200,
    ]);
  });

  it('never ends a number that is of another by now', async () => {
    const seen: Row[] = [SHELLIE, AGENT, [200, 100, 200, '10:01:00']];
    // The same number later, and the same process in a group it did not have.
    for (const now of [
      [200, 1, 200, '10:09:00'],
      [200, 1, 700, '10:01:00'],
      [900, 1, 200, '10:09:00'],
    ] as Row[])
      expect(await ended([seen, [SHELLIE, now]])).toEqual([]);
    // Linux works the time out anew at each look, and can be a second off.
    expect(await ended([seen, [SHELLIE, [200, 1, 200, '10:01:01']]])).toEqual([
      -200,
    ]);
  });

  it('never ends the group Shellie is in, nor 0 or 1, nor anything without a list', async () => {
    const all: Row[] = [
      SHELLIE,
      [100, me, 40, '10:00:00', 'claude s-1'],
      [200, 100, 40, '10:01:00'],
      [201, 100, 1, '10:01:00'],
      [202, 100, 0, '10:01:00'],
    ];
    expect(await ended([all, all])).toEqual([]);
    const seen: Row[] = [SHELLIE, AGENT, [200, 100, 200, '10:01:00']];
    expect(await ended([seen, []])).toEqual([]);
    // Without Shellie itself in it the list is not whole.
    expect(await ended([seen, seen.slice(1)])).toEqual([]);
  });

  it('looks once every few seconds however often it is asked, one at a time, and not after the end', async () => {
    vi.useFakeTimers();
    let looks = 0;
    let running = 0;
    const w = watchGroups('s-1', {
      os: 'darwin',
      kill: () => undefined,
      list: async () => {
        looks++;
        expect(++running).toBe(1);
        await new Promise((r) => setTimeout(r, 100));
        running--;
        return '';
      },
    });
    for (let i = 0; i < 60; i++) {
      w.soon();
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(looks).toBeGreaterThanOrEqual(2);
    expect(looks).toBeLessThanOrEqual(3);
    // By itself now and then, for what a long command starts.
    looks = 0;
    await vi.advanceTimersByTimeAsync(65_000);
    expect(looks).toBeGreaterThanOrEqual(2);
    expect(looks).toBeLessThanOrEqual(3);
    void w.look();
    void w.look();
    const end = w.end();
    await vi.advanceTimersByTimeAsync(1000);
    await end;
    looks = 0;
    w.soon();
    await vi.advanceTimersByTimeAsync(65_000);
    expect(looks).toBe(0);
  });
});
