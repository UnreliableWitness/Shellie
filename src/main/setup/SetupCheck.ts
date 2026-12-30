import {
  AGENT_PICK_ORDER,
  type AgentId,
  type AgentsDetected,
} from '../../shared/agents';
import {
  isProblem,
  withNeeded,
  type SetupCheck,
  type SetupCheckId,
  type SetupReport,
  type SetupState,
} from '../../shared/setup';
import type { TrackerProvider } from '../../shared/trackers';
import { limiter, withTimeout } from '../async';
import { TrackerError } from '../trackers/TrackerError';
import { TokenUnavailableError } from '../services/ConnectionStore';
import type { ProbeRunner } from '../services/agentDetector';
import {
  probeAgentSignIn,
  probeAz,
  probeGit,
  probeGitIdentity,
  probeNode,
  type ProbeDeps,
} from './probes';

export type SetupCheckDeps = ProbeDeps & {
  /**
   * Agent detection, shared with `agents:detect`: `force` detects again instead of reusing the last result. A detection
   * that starts runs its programs through `run` (the check's probe places, #744).
   */
  detect: (force: boolean, run?: ProbeRunner) => Promise<AgentsDetected>;
  connections: () => {
    id: string;
    name: string;
    project: string;
    provider?: TrackerProvider;
  }[];
  /**
   * A read-only call with the connection's token that writes nothing: resolves ok, or rejects. A rejected token
   * (`TrackerError` unauthorized, or `TokenUnavailableError`, as `withConnection` reads them) is refused, anything else
   * unreachable.
   */
  verify: (connectionId: string) => Promise<void>;
  /** Whether a live brain has Azure environments: only then is the Azure CLI listed. Absent: never listed. */
  azure?: () => Promise<boolean>;
  now: () => number;
  onChanged: (r: SetupReport) => void;
  /** `setup.checked` once per run; `setup.probe.timing` per probe that ran a program, with only its check id (#744). */
  event: (
    name: 'setup.checked' | 'setup.probe.timing',
    props: Record<string, boolean | number | string>,
    measurements?: Record<string, number>,
  ) => void;
};

type Line = Omit<SetupCheck, 'needed'>;

const AGENTS = AGENT_PICK_ORDER;
/** The detail of an installed agent whose version and sign-in are both unknown. */
const INSTALLED_UNKNOWN = 'installed';
const FIXED: SetupCheckId[] = ['git', 'git-identity', ...AGENTS, 'node'];
/** At most this many probe programs at once: on Windows a launch that started them all together stalled main for about 5 s (#744). */
const PROBE_LIMIT = 2;

export function createSetupCheck(d: SetupCheckDeps) {
  let cached: SetupReport | null = null;
  let running: Promise<SetupReport> | null = null;

  const unknown = (id: SetupCheckId): Line => ({
    id,
    state: 'unknown',
    detail: null,
  });
  /** A probe that rejects is `unknown` for its own id only. */
  const safe = async (id: SetupCheckId, f: () => Promise<Line>) => {
    try {
      return await f();
    } catch {
      return unknown(id);
    }
  };

  const places = limiter(PROBE_LIMIT);
  /**
   * `d.run` in one of the probe places. The place is free again once the program ends or its time is up, so one that
   * keeps its output open after the kill does not hold it; its caller still waits for it, as before.
   */
  const placedRun =
    (onStart: () => void): ProbeRunner =>
    (cmd, timeoutMs, opts) => {
      let result!: ReturnType<ProbeRunner>;
      const ran = places(async () => {
        onStart();
        result = d.run(cmd, timeoutMs, opts);
        await withTimeout(
          result.then(
            () => undefined,
            () => undefined,
          ),
          timeoutMs,
          () => undefined,
        );
      });
      return ran.then(() => result);
    };
  /**
   * `safe` for a probe that runs programs: they run in the probe places, and `setup.probe.timing` says how long it
   * took from its first program's start to its result.
   */
  const probe = async (
    id: SetupCheckId,
    f: (p: ProbeDeps) => Promise<Line>,
  ): Promise<Line> => {
    let start: number | null = null;
    let began!: () => void;
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    const run = placedRun(() => {
      start ??= performance.now();
      began();
    });
    try {
      return await f({ ...d, run, started });
    } catch {
      return unknown(id);
    } finally {
      if (start !== null)
        d.event(
          'setup.probe.timing',
          { probe: id },
          { ms: Math.round(performance.now() - start) },
        );
    }
  };

  const agentLine = async (
    id: AgentId,
    a: AgentsDetected | null,
    p: ProbeDeps,
  ) => {
    const found = a?.agents[id];
    // Detection failed or timed out: unknown with no detail ("Could not check").
    if (!found || found.timedOut) return unknown(id);
    if (!found.found) return { id, state: 'missing', detail: null } as Line;
    const s = await probeAgentSignIn(p, id);
    // An installed agent's unknown line always has a detail, so the words can tell it from a failed detection.
    const detail =
      s.detail ??
      found.version ??
      (s.state === 'unknown' ? INSTALLED_UNKNOWN : null);
    return { id, state: s.state, detail } as Line;
  };

  const adoLine = async (
    c: ReturnType<SetupCheckDeps['connections']>[number],
  ): Promise<Line> => {
    const id: SetupCheckId = `ado:${c.id}`;
    const detail = `${c.name}/${c.project}`;
    let state: SetupState = 'ok';
    let hint: SetupCheck['hint'];
    try {
      await d.verify(c.id);
    } catch (e) {
      if (e instanceof TrackerError && e.hint) {
        // "Authorise this token for acme: https://..." becomes the words and the link.
        const url = /https:\/\/\S+/.exec(e.message)?.[0] ?? null;
        const text = url
          ? `${e.message.slice(0, e.message.indexOf(url)).replace(/[:\s]+$/, '')}.`
          : e.message;
        hint = { kind: e.hint, text, url };
      }
      state =
        (e instanceof TrackerError && e.kind === 'unauthorized') ||
        e instanceof TokenUnavailableError
          ? 'refused'
          : 'unreachable';
    }
    return {
      id,
      state,
      detail,
      ...(c.provider === 'github' && { provider: 'github' as const }),
      ...(hint && { hint }),
    };
  };

  const gitIdentityLine = (git: Line): Promise<Line | null> => {
    const path = git.state === 'ok' ? d.findGit() : null;
    if (!path) return Promise.resolve(null);
    return probe('git-identity', (p) => probeGitIdentity(p, path));
  };

  /** The Azure CLI's line, or null for someone with no brain that reads Azure (it is never a problem for them). */
  const azLine = async (): Promise<Line | null> => {
    const wanted = await (d.azure?.() ?? Promise.resolve(false)).catch(
      () => false,
    );
    return wanted ? probe('az', probeAz) : null;
  };

  const finish = (lines: Line[]): SetupReport => ({
    checkedAt: new Date(d.now()).toISOString(),
    checks: withNeeded(lines),
  });

  async function run(force: boolean): Promise<SetupReport> {
    const detected = d
      .detect(
        force,
        placedRun(() => undefined),
      )
      .catch(() => null);
    const git = probe('git', probeGit);
    const identity = git.then(gitIdentityLine);
    const agents = AGENTS.map((id) =>
      probe(id, async (p) => agentLine(id, await detected, p)),
    );
    const node = probe('node', probeNode);
    const connections = (() => {
      try {
        return d.connections();
      } catch {
        return [];
      }
    })().map((c) => safe(`ado:${c.id}`, () => adoLine(c)));
    const [g, i, a, n, c, az] = await Promise.all([
      git,
      identity,
      Promise.all(agents),
      node,
      Promise.all(connections),
      azLine(),
    ]);
    const report = finish([
      g,
      ...(i ? [i] : []),
      ...a,
      n,
      ...c,
      ...(az ? [az] : []),
    ]);
    cached = report;
    d.onChanged(report);
    sendEvent(report);
    return report;
  }

  function sendEvent(r: SetupReport) {
    const present = (id: SetupCheckId) => {
      const s = r.checks.find((c) => c.id === id)?.state;
      return s === 'ok' || s === 'unknown';
    };
    const connections = r.checks.filter((c) => c.id.startsWith('ado:'));
    const problems = r.checks.filter((c) => isProblem(c.state));
    d.event('setup.checked', {
      git: present('git'),
      gitIdentity: present('git-identity'),
      claude: present('claude'),
      opencode: present('opencode'),
      copilot: present('copilot'),
      codex: present('codex'),
      node: present('node'),
      needed: problems.filter((c) => c.needed).length,
      optional: problems.filter(
        (c) => !c.needed && !AGENTS.includes(c.id as AgentId),
      ).length,
      connections: connections.length,
      connectionsRefused: connections.filter((c) => c.state === 'refused')
        .length,
    });
  }

  /** The cached report, or a fresh run; the launch check in main.ts is the once-per-launch run. */
  const check = (force = false): Promise<SetupReport> => {
    if (running) return running;
    if (!force && cached) return Promise.resolve(cached);
    const r = run(force).finally(() => {
      running = null;
    });
    running = r;
    return r;
  };

  const recheck = async (id: SetupCheckId): Promise<SetupReport> => {
    const start = await check();
    // Probe first, then apply to whatever the cache holds by then (no await in between), so a run or another
    // recheck that finished meanwhile is kept.
    const changes: [SetupCheckId, Line | null][] = [];
    if (id === 'git') {
      const git = await probe('git', probeGit);
      changes.push(['git', git], ['git-identity', await gitIdentityLine(git)]);
    } else if (id === 'git-identity') {
      const git = start.checks.find((l) => l.id === 'git');
      changes.push([id, git ? await gitIdentityLine(git) : null]);
    } else if (id === 'node') {
      changes.push([id, await probe(id, probeNode)]);
    } else if (id === 'az') {
      changes.push([id, await azLine()]);
    } else if (id.startsWith('ado:')) {
      let list: ReturnType<typeof d.connections> = [];
      try {
        list = d.connections();
      } catch {
        // No connection list: the line is dropped.
      }
      const c = list.find((x) => `ado:${x.id}` === id);
      changes.push([id, c ? await safe(id, () => adoLine(c)) : null]);
    } else {
      // Always detected again, so an agent a setup fix just installed is seen by every reader of the detection.
      const a = await d
        .detect(
          true,
          placedRun(() => undefined),
        )
        .catch(() => null);
      changes.push([
        id,
        await probe(id, (p) => agentLine(id as AgentId, a, p)),
      ]);
    }
    const current = cached ?? start;
    const lines: Line[] = current.checks.map(({ needed: _n, ...l }) => l);
    for (const [at, line] of changes) {
      const k = lines.findIndex((l) => l.id === at);
      if (line && k >= 0) lines[k] = line;
      else if (line) lines.push(line);
      else if (k >= 0) lines.splice(k, 1);
    }
    const order = (l: Line) => {
      const k = FIXED.indexOf(l.id);
      return k < 0 ? FIXED.length : k;
    };
    lines.sort((a, b) => order(a) - order(b));
    const report = { ...finish(lines), checkedAt: current.checkedAt };
    cached = report;
    d.onChanged(report);
    return report;
  };

  /** Dev stand-in fixes only (`fake.ts`): sets a line's state without probing, as if it had been fixed. */
  const assume = (id: SetupCheckId, state: SetupState): SetupReport => {
    const current = cached ?? finish([]);
    const lines: Line[] = current.checks.map(({ needed: _n, ...l }) =>
      l.id === id ? { ...l, state } : l,
    );
    const report = { ...finish(lines), checkedAt: current.checkedAt };
    cached = report;
    d.onChanged(report);
    return report;
  };

  return {
    check,
    recheck,
    assume,
    /** The last report, or null; never starts a check. */
    cached: (): SetupReport | null => cached,
  };
}
