import type { AgentId, AgentsDetected } from '../../shared/agents';
import {
  isProblem,
  withNeeded,
  type SetupCheck,
  type SetupCheckId,
  type SetupReport,
  type SetupState,
} from '../../shared/setup';
import {
  probeAgentSignIn,
  probeGit,
  probeGitIdentity,
  probeNode,
  type ProbeDeps,
} from './probes';

export type SetupCheckDeps = ProbeDeps & {
  detect: () => Promise<AgentsDetected>;
  connections: () => { id: string; name: string; project: string }[];
  /** Resolves ok, or rejects; an error with `status` 401/403 is refused, anything else unreachable. */
  verify: (connectionId: string) => Promise<void>;
  now: () => number;
  onChanged: (r: SetupReport) => void;
  event: (
    name: 'setup.checked',
    props: Record<string, boolean | number>,
  ) => void;
};

type Line = Omit<SetupCheck, 'needed'>;

const DAY_MS = 24 * 3600_000;
const AGENTS: AgentId[] = ['claude', 'opencode', 'copilot'];
const FIXED: SetupCheckId[] = ['git', 'git-identity', ...AGENTS, 'node'];

export function createSetupCheck(d: SetupCheckDeps) {
  let cached: { report: SetupReport; at: number } | null = null;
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

  const agentLine = async (id: AgentId, a: AgentsDetected | null) => {
    const found = a?.agents[id];
    if (!found) return unknown(id);
    if (!found.found) return { id, state: 'missing', detail: null } as Line;
    const s = await probeAgentSignIn(d, id);
    return { id, state: s.state, detail: s.detail ?? found.version } as Line;
  };

  const adoLine = async (c: {
    id: string;
    name: string;
    project: string;
  }): Promise<Line> => {
    const id: SetupCheckId = `ado:${c.id}`;
    const detail = `${c.name}/${c.project}`;
    let state: SetupState = 'ok';
    try {
      await d.verify(c.id);
    } catch (e) {
      const status = (e as { status?: unknown } | null)?.status;
      state = status === 401 || status === 403 ? 'refused' : 'unreachable';
    }
    return { id, state, detail };
  };

  const gitIdentityLine = (git: Line): Promise<Line | null> => {
    const path = git.state === 'ok' ? d.findGit() : null;
    if (!path) return Promise.resolve(null);
    return safe('git-identity', () => probeGitIdentity(d, path));
  };

  const finish = (lines: Line[]): SetupReport => ({
    checkedAt: new Date(d.now()).toISOString(),
    checks: withNeeded(lines),
  });

  async function run(): Promise<SetupReport> {
    const detected = d.detect().catch(() => null);
    const git = safe('git', () => probeGit(d));
    const identity = git.then(gitIdentityLine);
    const agents = AGENTS.map((id) =>
      safe(id, async () => agentLine(id, await detected)),
    );
    const node = safe('node', () => probeNode(d));
    const connections = (() => {
      try {
        return d.connections();
      } catch {
        return [];
      }
    })().map((c) => safe(`ado:${c.id}`, () => adoLine(c)));
    const [g, i, a, n, c] = await Promise.all([
      git,
      identity,
      Promise.all(agents),
      node,
      Promise.all(connections),
    ]);
    const report = finish([g, ...(i ? [i] : []), ...a, n, ...c]);
    cached = { report, at: d.now() };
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

  const check = (force = false): Promise<SetupReport> => {
    if (running) return running;
    if (!force && cached) return Promise.resolve(cached.report);
    const r = run().finally(() => {
      running = null;
    });
    running = r;
    return r;
  };

  const background = async (): Promise<void> => {
    try {
      if (cached && d.now() - cached.at < DAY_MS) return;
      await check(true);
    } catch (e) {
      console.error('[setup] the background check failed', e);
    }
  };

  const recheck = async (id: SetupCheckId): Promise<SetupReport> => {
    const before = await check();
    const lines: Line[] = before.checks.map(({ needed: _n, ...l }) => l);
    const replace = (line: Line | null, at: SetupCheckId) => {
      const k = lines.findIndex((l) => l.id === at);
      if (line && k >= 0) lines[k] = line;
      else if (line) lines.push(line);
      else if (k >= 0) lines.splice(k, 1);
    };
    if (id === 'git') {
      const git = await safe('git', () => probeGit(d));
      replace(git, 'git');
      replace(await gitIdentityLine(git), 'git-identity');
    } else if (id === 'git-identity') {
      const git = lines.find((l) => l.id === 'git');
      replace(git ? await gitIdentityLine(git) : null, 'git-identity');
    } else if (id === 'node') {
      replace(await safe('node', () => probeNode(d)), 'node');
    } else if (id.startsWith('ado:')) {
      const c = d.connections().find((x) => `ado:${x.id}` === id);
      replace(c ? await safe(id, () => adoLine(c)) : null, id);
    } else {
      const a = await d.detect().catch(() => null);
      replace(await safe(id, () => agentLine(id as AgentId, a)), id);
    }
    const order = (l: Line) => {
      const k = FIXED.indexOf(l.id);
      return k < 0 ? FIXED.length : k;
    };
    lines.sort((a, b) => order(a) - order(b));
    const report = { ...finish(lines), checkedAt: before.checkedAt };
    cached = { report, at: cached?.at ?? d.now() };
    d.onChanged(report);
    return report;
  };

  return { check, background, recheck };
}
