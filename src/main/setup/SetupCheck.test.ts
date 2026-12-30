import { describe, expect, it, vi } from 'vitest';
import { AGENT_PICK_ORDER, type AgentsDetected } from '../../shared/agents';
import type { SetupReport } from '../../shared/setup';
import type { Platform } from '../platform/Platform';
import { AdoError } from '../services/AdoClient';
import { TrackerError } from '../trackers/TrackerError';
import { TokenUnavailableError } from '../services/ConnectionStore';
import { createSetupCheck, type SetupCheckDeps } from './SetupCheck';

function detected(found: Partial<Record<string, string>>): AgentsDetected {
  const a = (id: string) => ({
    found: id in found,
    version: found[id] ?? null,
    path: id in found ? `/bin/${id}` : null,
  });
  return {
    checkedAt: 'x',
    agents: {
      claude: a('claude'),
      copilot: a('copilot'),
      opencode: a('opencode'),
      codex: a('codex'),
    },
    shell: { label: 'zsh' },
  };
}

function setup(
  o: Partial<SetupCheckDeps> = {},
  replies: Record<string, string | 'throw' | 'hang'> = {},
) {
  const calls: string[] = [];
  const events: Record<string, boolean | number | string>[] = [];
  const timings: {
    props: Record<string, boolean | number | string>;
    ms: number | undefined;
  }[] = [];
  const changed: SetupReport[] = [];
  let t = 1_000_000;
  const d: SetupCheckDeps = {
    platform: {
      toolCommand: (name: string, args: string[]) => ({
        command: 'tool',
        args: [name, ...args],
      }),
    } as unknown as Platform,
    run: async (cmd) => {
      const key = [cmd.command, ...cmd.args].join(' ');
      calls.push(key);
      const r = replies[key];
      if (r === 'throw') throw new Error('boom');
      // A probe whose process never ends, and whose runner never gives up on it.
      if (r === 'hang') return new Promise(() => {});
      return { code: 0, stdout: r ?? '' };
    },
    findGit: () => '/usr/bin/git',
    readFile: async () => null,
    home: '/home/x',
    detect: async () => detected({ claude: '2.1.0' }),
    connections: () => [],
    verify: async () => undefined,
    now: () => t,
    onChanged: (r) => changed.push(r),
    event: (n, p, m) => {
      if (n === 'setup.checked') events.push(p);
      else timings.push({ props: p, ms: m?.ms });
    },
    ...o,
  };
  const defaults: Record<string, string> = {
    '/usr/bin/git --version': 'git version 2.39.0',
    '/usr/bin/git -C /home/x config --includes --get user.name': 'Ann',
    '/usr/bin/git -C /home/x config --includes --get user.email': 'a@b.c',
    'tool node --version': 'v20.1.0',
    'tool npm --version': '10.0.0',
    'tool claude auth status': '{"loggedIn":true,"email":"me@x.y"}',
  };
  for (const [k, v] of Object.entries(defaults)) replies[k] ??= v;
  return {
    svc: createSetupCheck(d),
    calls,
    events,
    timings,
    changed,
    d,
  };
}

const ids = (r: SetupReport) => r.checks.map((c) => c.id);
const state = (r: SetupReport, id: string) =>
  r.checks.find((c) => c.id === id)?.state;

describe('createSetupCheck', () => {
  it('gives an agent sign-in probe that never ends a time limit, then could not be checked, and Check again probes anew', async () => {
    const { svc, calls } = setup(
      { signInLimitMs: 50 },
      { 'tool claude auth status': 'hang' },
    );
    const r = await svc.check();
    expect(r.checks.find((c) => c.id === 'claude')).toMatchObject({
      state: 'unknown',
      detail: '2.1.0',
    });
    const probes = () =>
      calls.filter((c) => c === 'tool claude auth status').length;
    expect(probes()).toBe(1);
    await svc.check(true);
    expect(probes()).toBe(2);
  });

  it('reuses the shared detection on a plain check and detects again on a forced check or an agent recheck', async () => {
    const forced: boolean[] = [];
    const { svc } = setup({
      detect: async (force) => {
        forced.push(force);
        return detected({ claude: '2.1.0' });
      },
    });
    await svc.check();
    expect(forced).toEqual([false]);
    await svc.check(true);
    expect(forced).toEqual([false, true]);
    await svc.recheck('claude');
    expect(forced).toEqual([false, true, true]);
  });

  it('runs every probe and orders the report', async () => {
    const { svc } = setup({
      connections: () => [{ id: 'c1', name: 'Org', project: 'P' }],
    });
    const r = await svc.check();
    expect(ids(r)).toEqual([
      'git',
      'git-identity',
      'claude',
      'opencode',
      'copilot',
      'codex',
      'node',
      'ado:c1',
    ]);
    expect(r.checks.find((c) => c.id === 'claude')).toMatchObject({
      state: 'ok',
      detail: 'me@x.y',
    });
    expect(state(r, 'opencode')).toBe('missing');
    expect(r.checks.find((c) => c.id === 'ado:c1')).toMatchObject({
      state: 'ok',
      detail: 'Org/P',
      needed: false,
    });
  });

  it("marks a GitHub project's line as GitHub", async () => {
    const { svc } = setup({
      connections: () => [
        { id: 'c1', name: 'Org', project: 'P' },
        { id: 'g1', name: 'acme', project: 'Board', provider: 'github' },
      ],
    });
    const r = await svc.check();
    expect(r.checks.find((c) => c.id === 'ado:c1')).not.toHaveProperty(
      'provider',
    );
    expect(r.checks.find((c) => c.id === 'ado:g1')).toMatchObject({
      detail: 'acme/Board',
      provider: 'github',
    });
  });

  it('adds the Azure CLI line only when a brain has Azure environments, and never as needed', async () => {
    const show = 'tool az account show -o json';
    const without = setup({ azure: async () => false });
    expect(ids(await without.svc.check())).not.toContain('az');
    expect(without.calls).not.toContain(show);

    const wanted = setup(
      { azure: async () => true },
      { [show]: '{"user":{"name":"me@example.com"}}' },
    );
    const r = await wanted.svc.check();
    expect(ids(r).at(-1)).toBe('az');
    expect(r.checks.find((c) => c.id === 'az')).toEqual({
      id: 'az',
      state: 'ok',
      detail: 'me@example.com',
      needed: false,
    });
    expect(state(await wanted.svc.recheck('az'), 'az')).toBe('ok');
  });

  it('uses the version when sign-in has no detail', async () => {
    const { svc } = setup(
      {},
      { 'tool claude auth status': '{"loggedIn":true}' },
    );
    expect(
      (await svc.check()).checks.find((c) => c.id === 'claude')?.detail,
    ).toBe('2.1.0');
  });

  it('gives unknown for the id of a probe that rejects, and only that id', async () => {
    const { svc } = setup({
      detect: async () => detected({ copilot: '1.0', claude: '2.1.0' }),
      readFile: async () => {
        throw new Error('EACCES');
      },
    });
    const r = await svc.check();
    expect(state(r, 'copilot')).toBe('unknown');
    expect(state(r, 'claude')).toBe('ok');
    expect(state(r, 'git')).toBe('ok');
  });

  it('gives unknown for every agent when detect rejects', async () => {
    const { svc } = setup({
      detect: async () => {
        throw new Error('x');
      },
    });
    const r = await svc.check();
    expect(['claude', 'opencode', 'copilot'].map((i) => state(r, i))).toEqual([
      'unknown',
      'unknown',
      'unknown',
    ]);
  });

  it('cached gives null before a run and the report after, without probing', async () => {
    const { svc, calls } = setup();
    expect(svc.cached()).toBeNull();
    expect(calls).toEqual([]);
    const r = await svc.check();
    expect(svc.cached()).toBe(r);
  });

  it('caches, and probes again on force', async () => {
    const { svc, calls } = setup();
    await svc.check();
    const n = calls.length;
    await svc.check();
    expect(calls.length).toBe(n);
    await svc.check(true);
    expect(calls.length).toBe(n * 2);
  });

  it('shares one run between concurrent calls', async () => {
    const { svc, calls } = setup();
    const [a, b] = await Promise.all([svc.check(), svc.check(true)]);
    expect(a).toBe(b);
    const n = calls.length;
    await svc.check();
    expect(calls.length).toBe(n);
    expect(calls.filter((c) => c.endsWith('git --version')).length).toBe(1);
  });

  it('maps connection failures as withConnection does: refused for a rejected or unreadable token', async () => {
    const verify = async (id: string) => {
      if (id === 'a') throw new AdoError('unauthorized', '/x', 'no', 401);
      if (id === 'b') throw new TokenUnavailableError('no keychain');
      if (id === 'c') throw new AdoError('unreachable', '/x', 'ENOTFOUND');
      if (id === 'e') throw Object.assign(new Error('no'), { status: 401 });
      if (id === 'f') throw new TrackerError('unauthorized', 'no', 401);
    };
    const { svc } = setup({
      verify,
      connections: () =>
        ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({
          id,
          name: id,
          project: 'P',
        })),
    });
    const r = await svc.check();
    expect(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((i) => state(r, `ado:${i}`)),
    ).toEqual([
      'refused',
      'refused',
      'unreachable',
      'ok',
      'unreachable',
      'refused',
    ]);
  });

  it('gives a single sign-on or missing-scope refusal its words and link, not "token refused"', async () => {
    const verify = async (id: string) => {
      if (id === 's')
        throw new TrackerError(
          'unauthorized',
          'Authorise this token for acme: https://github.com/orgs/acme/sso',
          403,
          'sso',
        );
      throw new TrackerError(
        'unauthorized',
        'The token is missing these scopes: read:project. Make a token with them, then update it.',
        undefined,
        'scopes',
      );
    };
    const { svc } = setup({
      verify,
      connections: () =>
        ['s', 'm'].map((id) => ({
          id,
          name: id,
          project: 'P',
          provider: 'github' as const,
        })),
    });
    const r = await svc.check();
    expect(r.checks.find((c) => c.id === 'ado:s')).toMatchObject({
      state: 'refused',
      hint: {
        kind: 'sso',
        text: 'Authorise this token for acme.',
        url: 'https://github.com/orgs/acme/sso',
      },
    });
    expect(r.checks.find((c) => c.id === 'ado:m')).toMatchObject({
      state: 'refused',
      hint: {
        kind: 'scopes',
        text: 'The token is missing these scopes: read:project. Make a token with them, then update it.',
        url: null,
      },
    });
  });

  it('shows an agent whose detection timed out as unknown, not missing', async () => {
    const { svc } = setup({
      detect: async () => {
        const d = detected({ copilot: '1.0' });
        d.agents.claude = { ...d.agents.claude, timedOut: true };
        return d;
      },
      readFile: async () => '{"last_logged_in_user":"me"}',
    });
    const r = await svc.check();
    expect(r.checks.find((c) => c.id === 'claude')).toMatchObject({
      state: 'unknown',
      detail: null,
    });
    expect(state(r, 'opencode')).toBe('missing');
  });

  it('keeps a failed detection (null detail) apart from an installed agent whose sign-in is unknown', async () => {
    const failed = setup({
      detect: async () => {
        throw new Error('x');
      },
    });
    expect(
      (await failed.svc.check()).checks.find((c) => c.id === 'claude'),
    ).toMatchObject({ state: 'unknown', detail: null });
    for (const [version, detail] of [
      ['2.1.0', '2.1.0'],
      [null, 'installed'],
    ] as const) {
      const installed = setup(
        {
          detect: async () => {
            const d = detected({ claude: 'v' });
            d.agents.claude.version = version;
            return d;
          },
        },
        { 'tool claude auth status': 'not json' },
      );
      expect(
        (await installed.svc.check()).checks.find((c) => c.id === 'claude'),
      ).toMatchObject({ state: 'unknown', detail });
    }
  });

  it('leaves git-identity out when git is missing', async () => {
    const { svc, calls } = setup({ findGit: () => null });
    const r = await svc.check();
    expect(state(r, 'git')).toBe('missing');
    expect(ids(r)).not.toContain('git-identity');
    expect(calls.some((c) => c.includes('config'))).toBe(false);
  });

  it('marks needed through withNeeded', async () => {
    const { svc } = setup({ findGit: () => null });
    const r = await svc.check();
    expect(r.checks.find((c) => c.id === 'git')?.needed).toBe(true);
  });

  it('recheck replaces only that line and fires onChanged', async () => {
    let gitFound: string | null = null;
    const { svc, changed } = setup({ findGit: () => gitFound });
    const first = await svc.check();
    expect(state(first, 'git')).toBe('missing');
    gitFound = '/usr/bin/git';
    const r = await svc.recheck('git');
    expect(state(r, 'git')).toBe('ok');
    expect(state(r, 'node')).toBe('ok');
    expect(changed).toEqual([first, r]);
    expect(await svc.check()).toBe(r);
  });

  it('assume sets a line without probing and fires onChanged', async () => {
    const { svc, changed, calls } = setup({ findGit: () => null });
    const first = await svc.check();
    const probes = calls.length;
    const r = svc.assume('git', 'ok');
    expect(state(r, 'git')).toBe('ok');
    expect(r.checkedAt).toBe(first.checkedAt);
    expect(calls.length).toBe(probes);
    expect(changed.at(-1)).toBe(r);
    expect(svc.cached()).toBe(r);
  });

  it('a forced check that completes during a recheck is not overwritten', async () => {
    let gitFound: string | null = null;
    const { svc, d } = setup({ findGit: () => gitFound });
    const base = d.detect;
    await svc.check();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let first = true;
    d.detect = async (force) => {
      if (first) {
        first = false;
        await gate;
      }
      return base(force);
    };
    const re = svc.recheck('claude');
    await new Promise((r) => setTimeout(r, 0));
    gitFound = '/usr/bin/git';
    await svc.check(true);
    release();
    await re;
    const now = await svc.check();
    expect(state(now, 'git')).toBe('ok');
  });

  it('two concurrent rechecks both keep their line', async () => {
    let gitFound: string | null = null;
    let nodeOut = '';
    const { svc, d } = setup({ findGit: () => gitFound });
    const run = d.run;
    d.run = async (cmd, ms) =>
      cmd.args.includes('node') && cmd.args.includes('--version')
        ? { code: nodeOut ? 0 : 127, stdout: nodeOut }
        : run(cmd, ms);
    const first = await svc.check();
    expect(state(first, 'git')).toBe('missing');
    expect(state(first, 'node')).toBe('missing');
    gitFound = '/usr/bin/git';
    nodeOut = 'v22.0.0';
    await Promise.all([svc.recheck('git'), svc.recheck('node')]);
    const r = await svc.check();
    expect(state(r, 'git')).toBe('ok');
    expect(state(r, 'node')).toBe('ok');
    expect(state(r, 'git-identity')).toBe('ok');
  });

  it('recheck of git-identity and an ado line', async () => {
    const { svc } = setup({
      connections: () => [{ id: 'c1', name: 'Org', project: 'P' }],
    });
    await svc.check();
    const r = await svc.recheck('ado:c1');
    expect(state(r, 'ado:c1')).toBe('ok');
    expect(state(await svc.recheck('git-identity'), 'git-identity')).toBe('ok');
  });

  it('sends telemetry without any string', async () => {
    const { svc, events } = setup({
      detect: async () => detected({}),
      verify: async () => {
        throw new AdoError('unauthorized', '/x', 'x', 401);
      },
      connections: () => [{ id: 'c1', name: 'Org', project: 'P' }],
    });
    await svc.check();
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      git: true,
      gitIdentity: true,
      claude: false,
      opencode: false,
      codex: false,
      copilot: false,
      node: true,
      needed: 1,
      optional: 1,
      connections: 1,
      connectionsRefused: 1,
    });
    for (const v of Object.values(events[0]))
      expect(typeof v).not.toBe('string');
  });

  const everyAgent = () =>
    detected({
      claude: '2.1.0',
      copilot: '1.0.0',
      opencode: '0.5.0',
      codex: '0.9.0',
    });

  it('runs at most two probe processes at once, with the same report as all at once', async () => {
    const all = await setup({ detect: async () => everyAgent() }).svc.check();
    let running = 0;
    let peak = 0;
    const { d } = setup({ detect: async () => everyAgent() });
    const svc = createSetupCheck({
      ...d,
      run: async (cmd, timeoutMs) => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setImmediate(r));
        try {
          return await d.run(cmd, timeoutMs);
        } finally {
          running--;
        }
      },
    });
    const r = await svc.check();
    expect(peak).toBe(2);
    expect(r).toEqual(all);
  });

  it('starts an agent sign-in limit when its program starts, not while it waits for a place', async () => {
    const { d } = setup({
      detect: async () => everyAgent(),
      signInLimitMs: 100,
    });
    const svc = createSetupCheck({
      ...d,
      run: async (cmd, timeoutMs) => {
        await new Promise((r) => setTimeout(r, 60));
        return d.run(cmd, timeoutMs);
      },
    });
    const r = await svc.check();
    expect(state(r, 'claude')).toBe('ok');
  });

  it('runs the detection programs in the same probe places', async () => {
    let running = 0;
    let peak = 0;
    const { d } = setup({ detect: async () => everyAgent() });
    const svc = createSetupCheck({
      ...d,
      run: async (cmd, timeoutMs) => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setImmediate(r));
        try {
          return await d.run(cmd, timeoutMs);
        } finally {
          running--;
        }
      },
      // Like the real detection: one program per agent, all started together, through the runner it is given.
      detect: async (_force, run) => {
        await Promise.all(
          AGENT_PICK_ORDER.map((id) =>
            run?.({ command: 'tool', args: ['detect', id] }, 5000),
          ),
        );
        return everyAgent();
      },
    });
    await svc.check();
    expect(peak).toBe(2);
  });

  it('frees a probe place once its process outlives its time limit', async () => {
    vi.useFakeTimers();
    try {
      const { svc } = setup(
        { detect: async () => everyAgent() },
        {
          'tool claude auth status': 'hang',
          'tool opencode auth list': 'hang',
        },
      );
      const first = svc.check();
      await vi.advanceTimersByTimeAsync(11_000);
      expect(state(await first, 'claude')).toBe('unknown');
      // Both hung sign-ins have long passed their 5 s: a probe after them runs.
      let node: string | undefined;
      void svc.recheck('node').then((r) => (node = state(r, 'node')));
      await vi.advanceTimersByTimeAsync(10);
      expect(node).toBe('ok');
    } finally {
      vi.useRealTimers();
    }
  });

  it('times each probe that ran a program, with only its check id', async () => {
    const { svc, timings } = setup({ detect: async () => everyAgent() });
    await svc.check();
    // Copilot's sign-in is read from a file: no program, no timing.
    expect(timings.map((t) => t.props.probe).sort()).toEqual(
      ['claude', 'codex', 'git', 'git-identity', 'node', 'opencode'].sort(),
    );
    for (const t of timings) {
      expect(Object.keys(t.props)).toEqual(['probe']);
      expect(typeof t.ms).toBe('number');
    }
  });
});
