import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type {
  SetupCheck,
  SetupCheckId,
  SetupFixState,
  SetupReport,
  SetupState,
} from '../../shared/setup';
import type { Platform } from '../platform/Platform';
import type { SpawnOptions } from '../services/TerminalManager';
import { claimTerminals } from '../terminalHost/reattach';
import type { HostTerminal } from '../terminalHost/protocol';
import { setupFake } from './fake';
import {
  SETUP_OWNER_ID,
  SETUP_TERMINAL_ID,
  createSetupFixes,
  isSetupTerminal,
  type SetupFixesDeps,
} from './SetupFixes';

const line = (
  id: SetupCheckId,
  state: SetupState,
  detail: string | null = null,
): SetupCheck => ({ id, state, detail, needed: true });

class FakeTerminals extends EventEmitter<{
  data: [id: string, data: string];
  exit: [id: string, exitCode: number];
}> {
  spawned: SpawnOptions[] = [];
  printed: string[] = [];
  killed: string[] = [];
  live = new Set<string>();
  /** Known terminals whose process has exited. */
  exited = new Set<string>();
  failSpawn = false;
  /** The terminals whose process tree was killed. */
  killedTrees: string[] = [];
  /** Windows: taskkill ends the process, whose exit arrives before kill() forgets the terminal. */
  exitOnKill = false;
  spawn(o: SpawnOptions): Promise<void> {
    if (this.live.has(o.id)) throw new Error(`Terminal ${o.id} already exists`);
    this.spawned.push(o);
    this.live.add(o.id);
    this.exited.delete(o.id);
    return this.failSpawn
      ? Promise.reject(new Error('no pty'))
      : Promise.resolve();
  }
  print(id: string, text: string) {
    this.printed.push(`${id}:${text}`);
  }
  has(id: string) {
    return this.live.has(id);
  }
  killTree(id: string, done: () => void) {
    this.killedTrees.push(id);
    if (this.exitOnKill && !this.exited.has(id)) this.exitWith(1);
    void this.kill(id);
    done();
  }
  kill(id: string): Promise<boolean> {
    this.killed.push(id);
    this.live.delete(id);
    this.exited.delete(id);
    return Promise.resolve(true);
  }
  /** The running step's process exits with `code` (it stays known, as TerminalManager keeps an exited terminal). */
  exitWith(code: number) {
    this.exited.add(SETUP_TERMINAL_ID);
    this.emit('exit', SETUP_TERMINAL_ID, code);
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
/** Lets the runner reach its next wait (spawn, exit, recheck). */
const settle = async () => {
  for (let i = 0; i < 10; i++) await tick();
};

function setup(
  checks: SetupCheck[],
  o: {
    /** What a recheck of each id finds next. */
    after?: Partial<Record<SetupCheckId, SetupState>>;
    installers?: Partial<Record<'winget' | 'brew' | 'npm', number | 'throw'>>;
    /** The line's recheck after a step rejects. */
    recheckThrows?: boolean;
    /** The installers the platform has (all three unless given). */
    platformInstallers?: ('winget' | 'brew' | 'npm')[];
    deps?: Partial<SetupFixesDeps>;
    exitOnKill?: boolean;
  } = {},
) {
  let report: SetupReport = { checkedAt: 'x', checks };
  const terminals = new FakeTerminals();
  terminals.exitOnKill = o.exitOnKill ?? false;
  const states: SetupFixState[] = [];
  const events: Record<string, string | number | boolean>[] = [];
  const rechecked: SetupCheckId[] = [];
  const assumed: SetupCheckId[] = [];
  const gitCalls: string[][] = [];
  let refreshed = 0;
  const seenHas: unknown[] = [];
  const set = (id: SetupCheckId, state: SetupState) => {
    report = {
      ...report,
      checks: report.checks.map((c) => (c.id === id ? { ...c, state } : c)),
    };
    return report;
  };
  const platform = {
    installers: o.platformInstallers ?? ['winget', 'brew', 'npm'],
    toolCommand: (name: string, args: string[]) => ({ command: name, args }),
    installWays: (check: string, has: { winget: boolean }) => {
      seenHas.push(has);
      return check === 'git'
        ? has.winget
          ? [{ id: 'winget', label: 'winget', commandLine: 'install git' }]
          : [
              {
                id: 'xcode',
                label: 'xcode',
                commandLine: 'xcode-select --install',
                handsOff: true,
              },
            ]
        : check === 'node'
          ? [{ id: 'winget', label: 'winget', commandLine: 'install node' }]
          : [
              {
                id: 'script',
                label: 'script',
                commandLine: `install ${check}`,
              },
            ];
    },
    runCommand: (cmd: string) => ({ command: 'sh', args: ['-c', cmd] }),
    setupStandIn: (text: string, fail: boolean) =>
      fail ? `say ${text}; fail` : `say ${text}; wait`,
  } as unknown as Platform;
  let probes = 0;
  const d: SetupFixesDeps = {
    platform,
    run: async (cmd) => {
      probes++;
      const r = o.installers?.[cmd.command as 'winget'];
      if (r === 'throw') throw new Error('nope');
      return { code: r ?? 1, stdout: '' };
    },
    terminals,
    check: {
      check: async () => report,
      cached: () => report,
      recheck: async (id) => {
        rechecked.push(id);
        if (o.recheckThrows) throw new Error('recheck broke');
        const next = o.after?.[id];
        return next ? set(id, next) : report;
      },
      assume: (id, state) => {
        assumed.push(id);
        return set(id, state);
      },
    },
    home: '/home/me',
    git: async (args) => {
      gitCalls.push(args);
    },
    refreshPath: async () => {
      refreshed++;
    },
    fake: null,
    now: () => 0,
    onState: (s) => states.push(s),
    event: (_name, props) => events.push(props),
    ...o.deps,
  };
  const fixes = createSetupFixes(d);
  return {
    fixes,
    terminals,
    states,
    events,
    rechecked,
    assumed,
    gitCalls,
    seenHas,
    probes: () => probes,
    refreshed: () => refreshed,
    report: () => report,
  };
}

describe('isSetupTerminal', () => {
  it('is the setup terminal only', () => {
    expect(isSetupTerminal(SETUP_TERMINAL_ID)).toBe(true);
    expect(isSetupTerminal('t1-claude')).toBe(false);
  });

  it('keeps the setup terminal out of the terminals adopted after a restart', () => {
    const t = (id: string, n: number): HostTerminal =>
      ({
        n,
        exited: false,
        startedAt: 0,
        meta: { id, taskId: id === SETUP_TERMINAL_ID ? SETUP_OWNER_ID : 't' },
      }) as unknown as HostTerminal;
    // Main's claim: the terminals a task or brain lists, which never include the setup terminal.
    const listed = ['tab'];
    const { adopt, kill } = claimTerminals(
      [t(SETUP_TERMINAL_ID, 1), t('tab', 2)],
      (id) => listed.includes(id),
    );
    expect(adopt.map((x) => x.meta.id)).toEqual(['tab']);
    expect(kill.map((x) => x.meta.id)).toEqual([SETUP_TERMINAL_ID]);
  });
});

describe('setup:fixes', () => {
  it('probes the installers (a throw is absent) and reads node22 from the Node line', async () => {
    const s = setup(
      [
        line('copilot', 'missing'),
        line('node', 'ok', 'Node 22.1.0, npm 10.0.0'),
      ],
      { installers: { winget: 0, brew: 'throw', npm: 0 } },
    );
    const fixes = await s.fixes.fixes();
    expect(fixes.map((f) => f.checkId)).toEqual(['copilot']);
    expect(s.seenHas).toEqual([
      { winget: true, brew: false, npm: true, node22: true },
    ]);
  });

  it('probes only the installers the platform has; the others are absent', async () => {
    const s = setup([line('git', 'missing')], {
      installers: { winget: 0, brew: 0, npm: 0 },
      platformInstallers: ['brew', 'npm'],
    });
    await s.fixes.fixes();
    expect(s.probes()).toBe(2);
    expect(s.seenHas).toEqual([
      { winget: false, brew: true, npm: true, node22: false },
    ]);
  });

  it('does not remember a probe that could not run: a slow first look is taken again', async () => {
    const s = setup([line('git', 'missing')], {
      installers: { winget: 'throw', brew: 0, npm: 0 },
    });
    await s.fixes.fixes();
    await s.fixes.fixes();
    expect(s.probes()).toBe(6);
  });

  it('forgets the installers after an install step even when the step breaks', async () => {
    const s = setup([line('git', 'missing')], {
      installers: { winget: 0 },
      recheckThrows: true,
    });
    await s.fixes.fixes();
    expect(s.probes()).toBe(3);
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    s.terminals.exitWith(0);
    await settle();
    await s.fixes.fixes();
    expect(s.probes()).toBe(6);
  });

  it('remembers the installers until forgotten (a forced check) or an install step ends', async () => {
    const s = setup([line('git', 'missing'), line('node', 'missing')], {
      installers: { winget: 0 },
    });
    await s.fixes.fixes();
    await s.fixes.fixes();
    expect(s.probes()).toBe(3);
    s.fixes.forgetInstallers();
    await s.fixes.fixes();
    expect(s.probes()).toBe(6);
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    expect(s.probes()).toBe(6);
    s.terminals.exitWith(1);
    await settle();
    await s.fixes.fixes();
    expect(s.probes()).toBe(9);
  });

  it('is not node22 below 22 or without a Node line', async () => {
    const s = setup([
      line('copilot', 'missing'),
      line('node', 'ok', 'Node 20.9.0'),
    ]);
    await s.fixes.fixes();
    expect(s.seenHas).toEqual([
      { winget: false, brew: false, npm: false, node22: false },
    ]);
  });

  it('shows stand-ins in fake mode', async () => {
    const platform = {
      setupStandIn: (text: string, fail: boolean) => `${text}|${fail}`,
    } as unknown as Platform;
    const fake = setupFake({
      packaged: false,
      env: { SHELLIE_SETUP_FAKE: '1', SHELLIE_SETUP_FAKE_FAIL: 'git' },
      platform,
    });
    const s = setup([line('git', 'missing'), line('claude', 'missing')], {
      deps: { fake },
      installers: { winget: 0 },
    });
    const fixes = await s.fixes.fixes();
    expect(fixes.map((f) => f.ways[0].commandLine)).toEqual([
      'Shellie setup stand-in: winget for git|true',
      'Shellie setup stand-in: script for claude|false',
    ]);
  });
});

describe('setupFake', () => {
  const platform = {
    setupStandIn: () => 'x',
  } as unknown as Platform;
  it('is off unless asked, and always in a packaged app', () => {
    expect(setupFake({ packaged: false, env: {}, platform })).toBeNull();
    expect(
      setupFake({ packaged: true, env: { SHELLIE_SETUP_FAKE: '1' }, platform }),
    ).toBeNull();
    expect(
      setupFake({
        packaged: false,
        env: { SHELLIE_SETUP_FAKE: '1' },
        platform,
      }),
    ).not.toBeNull();
  });
});

describe('setup:run', () => {
  it('runs the way as runCommand(commandLine) in the home folder under the setup owner', async () => {
    const s = setup([line('git', 'missing')], {
      installers: { winget: 0 },
      after: { git: 'ok' },
    });
    const def = await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    expect(def.id).toBe(SETUP_TERMINAL_ID);
    expect(s.terminals.spawned).toEqual([
      {
        id: SETUP_TERMINAL_ID,
        taskId: SETUP_OWNER_ID,
        cwd: '/home/me',
        command: 'sh',
        args: ['-c', 'install git'],
      },
    ]);
    expect(s.terminals.printed).toEqual([
      `${SETUP_TERMINAL_ID}:$ install git\r\n`,
    ]);
    s.terminals.exitWith(0);
    await settle();
    expect(s.refreshed()).toBe(1);
    expect(s.rechecked).toEqual(['git']);
    expect(s.states.at(-1)).toEqual({
      running: false,
      step: 1,
      total: 1,
      checkId: 'git',
      outcome: 'ok',
      commandLine: 'install git',
    });
    expect(s.events).toEqual([
      { check: 'git', way: 'winget', outcome: 'ok', seconds: 0 },
    ]);
  });

  it('signs in again an agent that is signed in, only when asked for', async () => {
    const step = { checkId: 'claude' as const, wayId: 'login' };
    const s = setup([line('claude', 'ok')], { after: { claude: 'ok' } });
    await s.fixes.run([step]);
    await settle();
    expect(s.terminals.spawned).toHaveLength(0);
    await s.fixes.run([{ ...step, again: true }]);
    expect(s.terminals.spawned[0]).toMatchObject({
      args: ['-c', 'claude auth login'],
    });
    s.terminals.exitWith(0);
    await settle();
    expect(s.states.at(-1)?.outcome).toBe('ok');
    // Nothing but its own sign-in.
    await s.fixes.run([{ ...step, wayId: 'npm', again: true }]);
    await settle();
    expect(s.states.at(-1)?.outcome).toBe('failed');
  });

  it('exit 0 with the line still a problem is not-found', async () => {
    const s = setup([line('node', 'missing')], { installers: { winget: 0 } });
    await s.fixes.run([{ checkId: 'node', wayId: 'winget' }]);
    s.terminals.exitWith(0);
    await settle();
    expect(s.states.at(-1)?.outcome).toBe('not-found');
    expect(s.events[0]).toMatchObject({ check: 'node', outcome: 'not-found' });
  });

  it('an agent install that leaves it signed out is ok: its sign-in is the next fix', async () => {
    const s = setup([line('claude', 'missing')], {
      after: { claude: 'signed-out' },
    });
    await s.fixes.run([{ checkId: 'claude', wayId: 'script' }]);
    s.terminals.exitWith(0);
    await settle();
    expect(s.states.at(-1)?.outcome).toBe('ok');
    expect(await s.fixes.fixes()).toMatchObject([
      { checkId: 'claude', kind: 'sign-in' },
    ]);
  });

  it('a non-zero exit whose line is fixed by then is ok (winget: already installed, PATH was stale)', async () => {
    const s = setup([line('git', 'missing')], {
      installers: { winget: 0 },
      after: { git: 'ok' },
    });
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    s.terminals.exitWith(1);
    await settle();
    expect(s.refreshed()).toBe(1);
    expect(s.states.at(-1)).toMatchObject({ running: false, outcome: 'ok' });
    expect(s.events[0]).toMatchObject({ check: 'git', outcome: 'ok' });
  });

  it('a non-zero agent install that leaves it signed out is ok, and the run goes on', async () => {
    const s = setup([line('claude', 'missing'), line('node', 'missing')], {
      after: { claude: 'signed-out' },
    });
    await s.fixes.run([
      { checkId: 'claude', wayId: 'script' },
      { checkId: 'node', wayId: 'winget' },
    ]);
    s.terminals.exitWith(3);
    await settle();
    expect(s.events[0]).toMatchObject({ outcome: 'ok' });
    expect(s.terminals.spawned.map((x) => x.args[1])).toEqual([
      'install claude',
      'install node',
    ]);
  });

  it('a hands-off way that exits 0 with the line still a problem is handed-off, and the run stops there', async () => {
    const s = setup([line('git', 'missing'), line('node', 'missing')]);
    await s.fixes.run([
      { checkId: 'git', wayId: 'xcode' },
      { checkId: 'node', wayId: 'winget' },
    ]);
    expect(s.terminals.spawned[0].args).toEqual([
      '-c',
      'xcode-select --install',
    ]);
    s.terminals.exitWith(0);
    await settle();
    expect(s.terminals.spawned).toHaveLength(1);
    expect(s.states.at(-1)).toMatchObject({
      running: false,
      step: 1,
      checkId: 'git',
      outcome: 'handed-off',
    });
    expect(s.fixes.status()).toMatchObject({ outcome: 'handed-off' });
    expect(s.events).toEqual([
      { check: 'git', way: 'xcode', outcome: 'handed-off', seconds: 0 },
    ]);
  });

  it('a hands-off way that fails or fixes its line is failed or ok as any other', async () => {
    const failed = setup([line('git', 'missing')]);
    await failed.fixes.run([{ checkId: 'git', wayId: 'xcode' }]);
    failed.terminals.exitWith(1);
    await settle();
    expect(failed.states.at(-1)?.outcome).toBe('failed');
    const fixed = setup([line('git', 'missing')], { after: { git: 'ok' } });
    await fixed.fixes.run([{ checkId: 'git', wayId: 'xcode' }]);
    fixed.terminals.exitWith(0);
    await settle();
    expect(fixed.states.at(-1)?.outcome).toBe('ok');
  });

  it('installs an agent, then signs it in: the second step finds the sign-in the install made the line’s fix', async () => {
    const after: Partial<Record<SetupCheckId, SetupState>> = {
      claude: 'signed-out',
    };
    const s = setup([line('claude', 'missing')], { after });
    await s.fixes.run([
      { checkId: 'claude', wayId: 'script' },
      { checkId: 'claude', wayId: 'login' },
    ]);
    s.terminals.exitWith(0);
    await settle();
    expect(s.terminals.spawned.map((x) => x.args[1])).toEqual([
      'install claude',
      'claude auth login',
    ]);
    expect(s.states.at(-1)).toMatchObject({
      running: true,
      step: 2,
      commandLine: 'claude auth login',
    });
    after.claude = 'ok';
    s.terminals.exitWith(0);
    await settle();
    expect(s.states.at(-1)).toMatchObject({
      running: false,
      step: 2,
      total: 2,
      outcome: 'ok',
    });
    expect(s.events).toEqual([
      { check: 'agent', way: 'script', outcome: 'ok', seconds: 0 },
      { check: 'sign-in', way: 'login', outcome: 'ok', seconds: 0 },
    ]);
  });

  it('every state carries the running step’s command line', async () => {
    const s = setup([line('git', 'missing'), line('node', 'missing')], {
      installers: { winget: 0 },
      after: { git: 'ok' },
    });
    await s.fixes.run([
      { checkId: 'git', wayId: 'winget' },
      { checkId: 'node', wayId: 'winget' },
    ]);
    expect(s.states[0]).toEqual({
      running: true,
      step: 1,
      total: 2,
      checkId: 'git',
      outcome: null,
      commandLine: 'install git',
    });
    s.terminals.exitWith(0);
    await settle();
    expect(s.states.at(-1)).toEqual({
      running: true,
      step: 2,
      total: 2,
      checkId: 'node',
      outcome: null,
      commandLine: 'install node',
    });
  });

  it('refuses malformed steps without getting stuck', async () => {
    const s = setup([line('git', 'missing')], { installers: { winget: 0 } });
    for (const bad of [
      [],
      null,
      'git',
      [{ checkId: 'git' }],
      [{ checkId: 'git', wayId: 3 }],
      [null],
    ])
      await expect(
        s.fixes.run(bad as unknown as { checkId: 'git'; wayId: string }[]),
      ).rejects.toThrow('Nothing to run');
    expect(s.fixes.status()).toBe(null);
    await expect(
      s.fixes.run([{ checkId: 'git', wayId: 'winget' }]),
    ).resolves.toMatchObject({ id: SETUP_TERMINAL_ID });
  });

  it('a stop between steps is cancelled and starts nothing more', async () => {
    let release = () => {};
    // The report the held recheck answers with: git fixed, so the run would go on to node.
    const s = setup([line('git', 'ok'), line('node', 'missing')]);
    const s2Report: SetupReport = {
      checkedAt: 'x',
      checks: [line('git', 'missing'), line('node', 'missing')],
    };
    const s2 = setup(s2Report.checks, {
      installers: { winget: 0 },
      deps: {
        check: {
          check: async () => s2Report,
          cached: () => s2Report,
          recheck: () =>
            new Promise<SetupReport>((r) => {
              release = () => r(s.report());
            }),
          assume: () => s.report(),
        },
      },
    });
    await s2.fixes.run([
      { checkId: 'git', wayId: 'winget' },
      { checkId: 'node', wayId: 'winget' },
    ]);
    s2.terminals.exitWith(0);
    await settle();
    await s2.fixes.stop();
    expect(s2.terminals.killedTrees).toEqual([SETUP_TERMINAL_ID]);
    release();
    await settle();
    expect(s2.states.at(-1)).toMatchObject({ outcome: 'cancelled' });
    expect(s2.terminals.spawned).toHaveLength(1);
  });

  it('fixStatus: the run while it runs, its end until cleared or a new run', async () => {
    const s = setup([line('git', 'missing')], { installers: { winget: 0 } });
    expect(s.fixes.status()).toBe(null);
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    expect(s.fixes.status()).toEqual({
      running: true,
      step: 1,
      total: 1,
      checkId: 'git',
      outcome: null,
      steps: [{ checkId: 'git', wayId: 'winget' }],
      commandLine: 'install git',
    });
    s.terminals.exitWith(1);
    await settle();
    expect(s.fixes.status()).toMatchObject({
      running: false,
      outcome: 'failed',
      commandLine: 'install git',
    });
    s.fixes.clear();
    expect(s.fixes.status()).toBe(null);
  });

  it('fixStatus is not cleared while a run runs', async () => {
    const s = setup([line('git', 'missing')], { installers: { winget: 0 } });
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    s.fixes.clear();
    expect(s.fixes.status()).toMatchObject({ running: true });
  });

  it('fake mode replaces the sign-in after an install too', async () => {
    const s = setup([line('claude', 'missing')], {
      deps: {
        fake: setupFake({
          packaged: false,
          env: { SHELLIE_SETUP_FAKE: '1' },
          platform: { setupStandIn: (t: string) => `say ${t}` },
        }),
      },
    });
    const [fix] = await s.fixes.fixes();
    expect(fix.thenSignIn?.commandLine).toBe(
      'say Shellie setup stand-in: login for claude',
    );
  });

  it('a non-zero exit is failed, and a sign-in is reported as sign-in', async () => {
    const s = setup([line('claude', 'signed-out', '2.1.0')]);
    await s.fixes.run([{ checkId: 'claude', wayId: 'login' }]);
    expect(s.terminals.spawned[0].args).toEqual(['-c', 'claude auth login']);
    s.terminals.exitWith(1);
    await settle();
    expect(s.rechecked).toEqual(['claude']);
    // A sign-in cannot change the PATH.
    expect(s.refreshed()).toBe(0);
    expect(s.states.at(-1)).toMatchObject({
      running: false,
      outcome: 'failed',
    });
    expect(s.events[0]).toMatchObject({
      check: 'sign-in',
      way: 'login',
      outcome: 'failed',
    });
  });

  it('stops at a failing second step and never starts the third', async () => {
    const s = setup(
      [
        line('git', 'missing'),
        line('node', 'missing'),
        line('claude', 'missing'),
      ],
      { installers: { winget: 0 }, after: { git: 'ok' } },
    );
    await s.fixes.run([
      { checkId: 'git', wayId: 'winget' },
      { checkId: 'node', wayId: 'winget' },
      { checkId: 'claude', wayId: 'script' },
    ]);
    s.terminals.exitWith(0);
    await settle();
    expect(s.terminals.spawned.map((x) => x.args[1])).toEqual([
      'install git',
      'install node',
    ]);
    // The first step's terminal was replaced, so the id is reused.
    expect(s.terminals.killed).toEqual([SETUP_TERMINAL_ID]);
    s.terminals.exitWith(2);
    await settle();
    expect(s.terminals.spawned).toHaveLength(2);
    expect(s.states.at(-1)).toEqual({
      running: false,
      step: 2,
      total: 3,
      checkId: 'node',
      outcome: 'failed',
      commandLine: 'install node',
    });
    expect(s.events.map((e) => e.outcome)).toEqual(['ok', 'failed']);
  });

  it('skips a step whose check is already ok', async () => {
    const s = setup(
      [line('git', 'ok', '2.40'), line('claude', 'signed-out', '2.1')],
      {
        after: { claude: 'ok' },
      },
    );
    await s.fixes.run([
      { checkId: 'git', wayId: 'winget' },
      { checkId: 'claude', wayId: 'login' },
    ]);
    expect(s.terminals.spawned.map((x) => x.args[1])).toEqual([
      'claude auth login',
    ]);
    s.terminals.exitWith(0);
    await settle();
    expect(s.states.at(-1)).toMatchObject({
      running: false,
      step: 2,
      outcome: 'ok',
    });
    expect(s.events).toHaveLength(1);
  });

  it('rejects a second run while one runs', async () => {
    const s = setup([line('git', 'missing')], { installers: { winget: 0 } });
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    await expect(
      s.fixes.run([{ checkId: 'git', wayId: 'winget' }]),
    ).rejects.toThrow('A setup step is already running');
    s.terminals.exitWith(1);
    await settle();
    // Done: a new run may start.
    await expect(
      s.fixes.run([{ checkId: 'git', wayId: 'winget' }]),
    ).resolves.toMatchObject({ id: SETUP_TERMINAL_ID });
  });

  it('stop kills the tree and reports cancelled', async () => {
    const s = setup([line('git', 'missing'), line('node', 'missing')], {
      installers: { winget: 0 },
    });
    await s.fixes.run([
      { checkId: 'git', wayId: 'winget' },
      { checkId: 'node', wayId: 'winget' },
    ]);
    await s.fixes.stop();
    await settle();
    expect(s.terminals.killedTrees).toEqual([SETUP_TERMINAL_ID]);
    expect(s.terminals.killed).toEqual([SETUP_TERMINAL_ID]);
    expect(s.terminals.spawned).toHaveLength(1);
    expect(s.states.at(-1)).toMatchObject({
      running: false,
      step: 1,
      outcome: 'cancelled',
    });
    expect(s.events[0]).toMatchObject({ outcome: 'cancelled' });
  });

  it('a stop whose process exit arrives first is still cancelled, without a recheck', async () => {
    const s = setup([line('git', 'missing')], {
      installers: { winget: 0 },
      exitOnKill: true,
    });
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    await s.fixes.stop();
    await settle();
    expect(s.states.at(-1)).toMatchObject({
      running: false,
      outcome: 'cancelled',
    });
    expect(s.rechecked).toEqual([]);
    expect(s.events).toEqual([
      { check: 'git', way: 'winget', outcome: 'cancelled', seconds: 0 },
    ]);
  });

  it('ends ok with no check when every step was skipped', async () => {
    const s = setup([line('git', 'ok', '2.40')]);
    const def = await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    await settle();
    expect(def.id).toBe(SETUP_TERMINAL_ID);
    expect(s.terminals.spawned).toEqual([]);
    expect(s.states).toEqual([
      {
        running: false,
        step: 1,
        total: 1,
        checkId: null,
        outcome: 'ok',
        commandLine: null,
      },
    ]);
  });

  it('a step whose way is not offered fails without running anything', async () => {
    const s = setup([line('git', 'missing')]);
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    await settle();
    expect(s.terminals.spawned).toEqual([]);
    expect(s.states.at(-1)).toMatchObject({
      running: false,
      outcome: 'failed',
    });
  });

  it('a spawn that fails is failed', async () => {
    const s = setup([line('git', 'missing')], { installers: { winget: 0 } });
    s.terminals.failSpawn = true;
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    await settle();
    expect(s.states.at(-1)).toMatchObject({
      running: false,
      outcome: 'failed',
    });
  });

  it('in fake mode runs the stand-in and an exit 0 marks the line ok without probing', async () => {
    const platform = {
      setupStandIn: (text: string) => `stand-in ${text}`,
    } as unknown as Platform;
    const fake = setupFake({
      packaged: false,
      env: { SHELLIE_SETUP_FAKE: '1' },
      platform,
    });
    const s = setup([line('git', 'missing')], {
      installers: { winget: 0 },
      deps: { fake },
    });
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    expect(s.terminals.spawned[0].args).toEqual([
      '-c',
      'stand-in Shellie setup stand-in: winget for git',
    ]);
    s.terminals.exitWith(0);
    await settle();
    expect(s.assumed).toEqual(['git']);
    expect(s.rechecked).toEqual([]);
    expect(s.states.at(-1)?.outcome).toBe('ok');
  });
});

describe('kill', () => {
  it('is false for any other terminal', async () => {
    const s = setup([line('git', 'missing')]);
    expect(await s.fixes.kill('t1-claude')).toBe(false);
    expect(s.terminals.killed).toEqual([]);
  });

  it('stops a running fix', async () => {
    const s = setup([line('git', 'missing')], { installers: { winget: 0 } });
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    expect(await s.fixes.kill(SETUP_TERMINAL_ID)).toBe(true);
    await settle();
    expect(s.terminals.killedTrees).toEqual([SETUP_TERMINAL_ID]);
    expect(s.states.at(-1)).toMatchObject({ outcome: 'cancelled' });
  });

  it('with no run going, forgets the finished terminal', async () => {
    const s = setup([line('git', 'missing')], { installers: { winget: 0 } });
    await s.fixes.run([{ checkId: 'git', wayId: 'winget' }]);
    s.terminals.exitWith(1);
    await settle();
    expect(await s.fixes.kill(SETUP_TERMINAL_ID)).toBe(true);
    expect(s.terminals.killedTrees).toEqual([]);
    expect(s.terminals.has(SETUP_TERMINAL_ID)).toBe(false);
  });
});

describe('setup:identity', () => {
  it('refuses an empty name and a malformed email', async () => {
    const s = setup([line('git-identity', 'missing')]);
    await expect(s.fixes.identity('  ', 'a@b.co')).rejects.toThrow();
    await expect(s.fixes.identity('Ann', 'not an email')).rejects.toThrow();
    await expect(s.fixes.identity('Ann', 'a@b')).rejects.toThrow();
    expect(s.gitCalls).toEqual([]);
  });

  it('saves the values as argv, rechecks the line and returns the report', async () => {
    const s = setup([line('git-identity', 'missing')], {
      after: { 'git-identity': 'ok' },
    });
    const name = `Ann "O'Neil"; rm -rf ~`;
    const r = await s.fixes.identity(` ${name} `, 'ann@example.com');
    expect(s.gitCalls).toEqual([
      ['config', '--global', 'user.name', name],
      ['config', '--global', 'user.email', 'ann@example.com'],
    ]);
    expect(s.rechecked).toEqual(['git-identity']);
    expect(r.checks[0].state).toBe('ok');
    expect(s.events).toEqual([
      { check: 'identity', way: 'form', outcome: 'ok', seconds: 0 },
    ]);
  });
});
