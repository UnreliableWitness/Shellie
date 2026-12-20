/**
 * The project report (`src/shared/projectReport.ts`): what this computer still lacks to work on a project, built
 * in the background from the brain's project and repository pages, the registered repositories and their remotes
 * (the shared remote cache), the left-out list, the fetch queue, the setup check's last report (never probed again
 * here), this computer's bot settings, and the versions of the tools the pages need (Task 1's table and its
 * ten-minute keep). Each part has its own time limit: a part that fails or runs out of time is a line that "could not
 * be checked", and the rest still arrives. Building never throws.
 */
import { mapLimit, withTimeout } from '../async';
import { AGENT_LABELS, isAgentKind, type AgentId } from '../../shared/agents';
import type { BotsSettings } from '../../shared/bots';
import type { Events } from '../../shared/ipc';
import type { FetchState } from '../../shared/projectFetch';
import {
  knownTool,
  parseRange,
  rangeWords,
  satisfies,
  type KnownTool,
} from '../../shared/projectNeeds';
import {
  readProjectPage,
  readRepositoryPage,
  repositoryDisplayName,
  type Need,
  type ProjectFacts,
} from '../../shared/projectPages';
import {
  reportSummary,
  type ProjectReport,
  type ReportLine,
  type ReportState,
} from '../../shared/projectReport';
import { remoteIdentity } from '../../shared/remoteIdentity';
import {
  isProblem,
  type SetupCheck,
  type SetupReport,
} from '../../shared/setup';
import type { Repo } from '../../shared/types';
import { readShelliePages, type ShelliePages } from '../brain/project/pages';
import { trackerSentence } from './projectTracker';
import {
  REMOTE_LATE,
  REMOTE_UNREAD,
  remotesOf,
  type RemoteRead,
  type RemoteReader,
} from './remotes';
import {
  readToolVersion,
  type ToolVersion,
  type ToolVersionDeps,
} from './toolVersions';

export type ProjectReportDeps = {
  /** The connection's brain (the one its tasks use), null when it has none here. */
  brainOf: (connectionId: string) => { id: string; path: string } | null;
  /** Shellie's pages in a brain folder; tests pass their own. */
  pages?: (dir: string) => Promise<ShelliePages>;
  /** The registered repositories, of every project. */
  repos: () => readonly Repo[];
  /** The remote cache made once in main (`RemoteCache.remoteUrl`). */
  remotes: RemoteReader;
  /** The identities left out of the brain's project on this computer (`LeftOutStore.get`). */
  leftOut: (brainId: string) => Promise<readonly string[]>;
  /** The fetch queue's states of the connection's repositories, by identity. */
  fetchStates: (connectionId: string) => Record<string, FetchState>;
  /** The setup check's last report, or null when it has not run; never a new check. */
  setup: () => Promise<SetupReport | null>;
  /** This computer's bot settings for the connection's project. */
  bots: (connectionId: string) => BotsSettings;
  /** How tool versions are read: pass a stable `run`, so the ten-minute keep holds. */
  tools: ToolVersionDeps;
  now: () => number;
  /** A report was built (or built again): the window asks for it. */
  changed: (connectionId: string) => void;
  event: (name: 'project.report', props: Record<string, number>) => void;
  /** Each part's time limit: reading the pages, and every other part (the remotes, the left-out list, the tools). */
  limits?: { pagesMs?: number; partMs?: number };
};

/** How many tools are read at once: each is a process, and Windows starts them one at a time. */
export const TOOL_READS_AT_ONCE = 3;
const PAGES_MS = 10_000;
/** Longer than one tool's own limit (the Azure CLI's 15 s and its grace) so a slow read still answers. */
const PART_MS = 30_000;

const TIMED_OUT = Symbol('timed out');

/** `p`, or null when it fails or does not settle within `ms`. */
async function timed<T>(p: () => Promise<T>, ms: number): Promise<T | null> {
  try {
    const v = await withTimeout<T | typeof TIMED_OUT>(p(), ms, () => TIMED_OUT);
    return v === TIMED_OUT ? null : v;
  } catch {
    return null;
  }
}

/** `f()`, or null when it throws. */
function tried<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

/** One repository page that fits its form. */
type PageRepo = { identity: string; name: string; needs: Need[] };

/** A line of the setup check's last report, by id; null without one. */
const lineOf = (setup: SetupReport | null, id: string): SetupCheck | null =>
  setup?.checks.find((c) => c.id === id) ?? null;

// --- Pages ----------------------------------------------------------------------------------------------------

function pagesLine(
  projectFits: boolean,
  brokenRepos: number,
  fitting: number,
): ReportLine {
  const base = { id: 'pages', about: 'pages' as const };
  if (projectFits && brokenRepos === 0)
    return {
      ...base,
      state: 'ok',
      text:
        fitting === 0
          ? 'The project page fits its form.'
          : `The project page and its ${fitting === 1 ? 'repository page' : `${fitting} repository pages`} fit their form.`,
      fix: null,
    };
  const repos =
    brokenRepos === 0
      ? null
      : brokenRepos === 1
        ? 'a repository page'
        : `${brokenRepos} repository pages`;
  const text = !projectFits
    ? repos
      ? `The project page and ${repos} do not fit their form.`
      : 'The project page does not fit its form.'
    : brokenRepos === 1
      ? 'A repository page does not fit its form.'
      : `${brokenRepos} repository pages do not fit their form.`;
  return {
    ...base,
    state: 'refused',
    text,
    fix: { kind: 'open-project-view' },
  };
}

// --- Sign-in --------------------------------------------------------------------------------------------------

function signInLine(
  connectionId: string,
  setup: SetupReport | null,
  facts: ProjectFacts | null,
): ReportLine {
  const tracker = facts
    ? trackerSentence(facts.tracker)
    : 'the project’s tracker';
  const base = { id: 'sign-in', about: 'sign-in' as const };
  const c = lineOf(setup, `ado:${connectionId}`);
  if (c?.state === 'ok')
    return {
      ...base,
      state: 'ok',
      text: `Signed in to ${tracker}.`,
      fix: null,
    };
  if (c && isProblem(c.state))
    return {
      ...base,
      state: c.state,
      text:
        c.hint?.text ?? `Shellie cannot sign in to ${tracker}. Sign in again.`,
      // Single sign-on wants the token authorised where its link goes; else a new sign-in.
      fix: c.hint?.url
        ? { kind: 'link', url: c.hint.url }
        : { kind: 'sign-in', connectionId },
    };
  if (c?.state === 'unreachable')
    return {
      ...base,
      state: 'unreachable',
      text: `${facts ? tracker : 'The project’s tracker'} did not answer.`,
      fix: null,
    };
  return {
    ...base,
    state: 'unknown',
    text: `The sign-in to ${tracker} could not be checked.`,
    fix: null,
  };
}

// --- Repositories ---------------------------------------------------------------------------------------------

/** What this computer has of the pages' repositories. */
type Here = {
  /** By identity: a registered folder with that remote (the connection's own first). */
  byIdentity: Map<string, Repo>;
  /** The connection's own folders (not Shellie's copies) with another remote than any page's. */
  others: { repo: Repo; identity: string }[];
  /** A folder of the connection whose remote could not be read: a page not found may be that folder. */
  unsure: boolean;
};

function hereOf(
  connectionId: string,
  read: { repo: Repo; remote: RemoteRead | null }[],
  paged: ReadonlySet<string>,
): Here {
  const byIdentity = new Map<string, Repo>();
  const others: Here['others'] = [];
  let unsure = false;
  for (const { repo, remote } of read) {
    if (!remote) continue;
    if (!remote.ok) {
      if (
        repo.connectionId === connectionId &&
        (remote.reason === REMOTE_UNREAD || remote.reason === REMOTE_LATE)
      )
        unsure = true;
      continue;
    }
    if (!byIdentity.has(remote.identity)) byIdentity.set(remote.identity, repo);
    if (
      !paged.has(remote.identity) &&
      repo.connectionId === connectionId &&
      !repo.managed
    )
      others.push({ repo, identity: remote.identity });
  }
  return { byIdentity, others, unsure };
}

/** The same name, as a person would see it: a fork or a moved repository keeps its name. */
const sameName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/** A repository line, and whether its needs are checked (it is here). */
function repositoryLine(
  p: PageRepo,
  o: {
    leftOut: ReadonlySet<string> | null;
    here: Here | null;
    fetch: FetchState | undefined;
    taken: Set<string>;
  },
): { line: ReportLine; here: boolean } {
  const base = {
    id: `repo:${p.identity}`,
    about: 'repository' as const,
    repository: p.name,
  };
  const make = (
    state: ReportState,
    text: string,
    fix: ReportLine['fix'] = null,
  ) => ({
    ...base,
    state,
    text,
    fix,
  });
  if (!o.leftOut || !o.here)
    return {
      line: make('unknown', `Whether ${p.name} is here could not be checked.`),
      here: false,
    };
  if (o.leftOut.has(p.identity))
    return {
      line: make('ok', `${p.name} is left out on this computer.`),
      here: false,
    };
  if (o.here.byIdentity.has(p.identity))
    return { line: make('ok', `${p.name} is here.`), here: true };
  // An own folder of the project by the same name, at another address: a fork, or the repository moved.
  const other = o.here.others.find(
    (x) =>
      !o.taken.has(x.repo.id) &&
      (sameName(repositoryDisplayName(x.identity), p.name) ||
        sameName(x.repo.name, p.name)),
  );
  if (other) {
    o.taken.add(other.repo.id);
    if (other.repo.acceptedRemote === other.identity)
      return {
        line: make(
          'ok',
          `${p.name} is in your own folder, at ${other.identity}. You confirmed it is right.`,
        ),
        here: true,
      };
    return {
      line: make(
        'refused',
        `${p.name} is in your own folder, but its address is ${other.identity}, not ${p.identity}.`,
        { kind: 'confirm-fork', repoId: other.repo.id },
      ),
      here: true,
    };
  }
  if (o.fetch?.state === 'waiting')
    return {
      line: make('unknown', `${p.name} waits to be fetched.`),
      here: false,
    };
  if (o.fetch?.state === 'fetching')
    return {
      line: make('unknown', `${p.name} is being fetched.`),
      here: false,
    };
  if (o.here.unsure)
    return {
      line: make('unknown', `Whether ${p.name} is here could not be checked.`),
      here: false,
    };
  const fetch = { kind: 'fetch' as const, identity: p.identity };
  if (o.fetch?.state === 'failed')
    return {
      line: make(
        'missing',
        `${p.name} is not on this computer. Its last fetch failed.`,
        fetch,
      ),
      here: false,
    };
  return {
    line: make('missing', `${p.name} is not on this computer.`, fetch),
    here: false,
  };
}

// --- Needs ----------------------------------------------------------------------------------------------------

/** A need as Shellie can check it: a table tool and a range it can read; null: the person checks it. */
const checkable = (n: Need): { tool: KnownTool; range: string } | null => {
  const tool = knownTool(n.tool);
  return tool && parseRange(n.range) ? { tool, range: n.range } : null;
};

/** The versions of the table's tools the repositories that are here need, each read once, a few at a time. */
async function readTools(
  d: ProjectReportDeps,
  repos: PageRepo[],
  fresh: boolean,
): Promise<Map<string, ToolVersion> | null> {
  const ids = [
    ...new Set(
      repos.flatMap((r) => r.needs.flatMap((n) => checkable(n)?.tool.id ?? [])),
    ),
  ].sort();
  if (!ids.length) return new Map();
  return timed(
    async () =>
      new Map(
        await mapLimit(
          ids,
          TOOL_READS_AT_ONCE,
          async (id) =>
            [
              id,
              await readToolVersion(d.tools, id, { fresh }).catch(
                (): ToolVersion => ({ state: 'unreadable' }),
              ),
            ] as const,
        ),
      ),
    d.limits?.partMs ?? PART_MS,
  );
}

function needLines(
  p: PageRepo,
  versions: Map<string, ToolVersion> | null,
  setup: SetupReport | null,
): ReportLine[] {
  const seen = new Map<string, number>();
  return p.needs.map((n) => {
    const can = checkable(n);
    const key = can?.tool.id ?? n.tool.trim().toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    const base = {
      id: `need:${p.identity}:${key}${count > 1 ? `:${count}` : ''}`,
      about: 'need' as const,
      repository: p.name,
    };
    if (!can) {
      const tool = knownTool(n.tool)?.name ?? n.tool.trim();
      return {
        ...base,
        state: 'self-check' as const,
        text: `Check this yourself: ${tool} ${n.range.trim()}.`,
        fix: null,
      };
    }
    const { tool, range } = can;
    const words = rangeWords(range);
    const needs = `${p.name} needs ${tool.name}${words === 'any version' ? '' : ` ${words}`}.`;
    const v = versions?.get(tool.id);
    const link = { kind: 'link' as const, url: tool.installUrl };
    if (v?.state === 'ok') {
      const holds = satisfies(v.version, parseRange(range)!);
      return {
        ...base,
        state: holds ? ('ok' as const) : ('missing' as const),
        text: `${needs} This computer has ${v.version}.`,
        fix: holds ? null : link,
      };
    }
    if (v?.state === 'missing') {
      // Git, Node and the Azure CLI: the setup check's own install, when its line says it is missing too.
      const installs = lineOf(setup, tool.id);
      return {
        ...base,
        state: 'missing' as const,
        text: `${needs} ${tool.name} is not on this computer.`,
        fix:
          installs && isProblem(installs.state)
            ? { kind: 'setup-fix' as const, checkId: installs.id }
            : link,
      };
    }
    return {
      ...base,
      state: 'unknown' as const,
      text: `${needs} Its version here could not be checked.`,
      fix: null,
    };
  });
}

// --- Agent and bots -------------------------------------------------------------------------------------------

function agentLine(setup: SetupReport | null): ReportLine {
  const base = { id: 'agent', about: 'agent' as const };
  const agents = (setup?.checks ?? []).filter((c) => isAgentKind(c.id));
  const label = (c: SetupCheck) => AGENT_LABELS[c.id as AgentId];
  const fix = (c: SetupCheck) => ({
    kind: 'setup-fix' as const,
    checkId: c.id,
  });
  if (!agents.length)
    return {
      ...base,
      state: 'unknown',
      text: 'Whether an agent is installed and signed in could not be checked.',
      fix: null,
    };
  const ok = agents.find((c) => c.state === 'ok');
  if (ok)
    return {
      ...base,
      state: 'ok',
      text: `${label(ok)} is installed and signed in.`,
      fix: null,
    };
  const unsure = agents.find((c) => c.state === 'unknown');
  if (unsure)
    return {
      ...base,
      state: 'unknown',
      text:
        unsure.detail !== null
          ? `${label(unsure)} is installed. Whether it is signed in could not be checked.`
          : `Whether ${label(unsure)} is installed could not be checked.`,
      fix: unsure.detail !== null ? fix(unsure) : null,
    };
  const signedOut = agents.find((c) => c.state === 'signed-out');
  if (signedOut)
    return {
      ...base,
      state: 'signed-out',
      text: `${label(signedOut)} is installed but not signed in.`,
      fix: fix(signedOut),
    };
  const installed = agents.find((c) => c.state !== 'missing');
  if (installed)
    return {
      ...base,
      state: installed.state,
      text: `${label(installed)} cannot be used now.`,
      fix: isProblem(installed.state) ? fix(installed) : null,
    };
  return {
    ...base,
    state: 'missing',
    text: `No agent is installed. Install ${agents
      .map(label)
      .join(', ')
      .replace(/, ([^,]*)$/, ' or $1')}.`,
    fix: fix(agents.find((c) => c.id === 'claude') ?? agents[0]),
  };
}

/** Whether a bot runs on this computer: bots are switched on for the project, it is accepted and not switched off. */
const setUpHere = (s: BotsSettings, id: string) =>
  s.enabled && Object.hasOwn(s.accepted, id) && !s.off.includes(id);

function botsLine(expected: string[], s: BotsSettings | null): ReportLine {
  const base = { id: 'bots', about: 'bots' as const };
  if (!s)
    return {
      ...base,
      state: 'unknown',
      text: 'Whether the project’s bots are set up here could not be checked.',
      fix: null,
    };
  const n = expected.length;
  const here = expected.filter((id) => setUpHere(s, id)).length;
  const bots = n === 1 ? 'The bot' : n === 2 ? 'Both bots' : `All ${n} bots`;
  const text =
    here === n
      ? `${bots} the project expects ${n === 1 ? 'is' : 'are'} set up here.`
      : n === 1
        ? 'The bot the project expects is not set up here.'
        : here === 0
          ? `None of the ${n} bots the project expects are set up here.`
          : `${here} of the ${n} bots the project expects ${here === 1 ? 'is' : 'are'} set up here.`;
  // Bots run on the computers the team chose: one not set up here is said, never a problem to fix.
  return {
    ...base,
    state: 'ok',
    text,
    fix: here === n ? null : { kind: 'bots' },
  };
}

// --- The report -----------------------------------------------------------------------------------------------

/**
 * The connection's project report, built now; null when the connection has no brain here or its brain has no project
 * page. Never throws.
 */
export async function buildProjectReport(
  d: ProjectReportDeps,
  connectionId: string,
  o: { fresh?: boolean } = {},
): Promise<ProjectReport | null> {
  const brain = tried(() => d.brainOf(connectionId));
  if (!brain) return null;
  const setupRead = d
    .setup()
    .then((s) => s ?? null)
    .catch(() => null);
  const pages = await timed(
    () => (d.pages ?? readShelliePages)(brain.path),
    d.limits?.pagesMs ?? PAGES_MS,
  );
  const finish = (lines: ReportLine[]): ProjectReport => {
    const report: ProjectReport = {
      connectionId,
      at: new Date(d.now()).toISOString(),
      lines,
      summary: reportSummary(lines),
    };
    sendEvent(d, lines);
    return report;
  };
  if (!pages)
    return finish([
      {
        id: 'pages',
        about: 'pages',
        state: 'unknown',
        text: 'The project’s pages could not be checked.',
        fix: null,
      },
      signInLine(connectionId, await setupRead, null),
    ]);
  if (pages.project === null) return null;

  const project = readProjectPage(pages.project);
  const facts = project.ok ? project.facts : null;
  const repos: PageRepo[] = [];
  const identities = new Set<string>();
  let broken = 0;
  for (const text of pages.repositories.values()) {
    const read = readRepositoryPage(text);
    const identity = read.ok ? remoteIdentity(read.facts.address) : null;
    if (!read.ok || !identity) {
      broken++;
      continue;
    }
    // Two pages for one repository: the first counts (the Project view asks the person to keep one).
    if (identities.has(identity)) continue;
    identities.add(identity);
    repos.push({
      identity,
      name: repositoryDisplayName(identity),
      needs: read.facts.needs,
    });
  }
  const pagesFit = pagesLine(project.ok, broken, repos.length);
  // A page that does not fit: nothing that depends on the pages is said.
  if (pagesFit.state !== 'ok' || !facts)
    return finish([pagesFit, signInLine(connectionId, await setupRead, facts)]);

  const partMs = d.limits?.partMs ?? PART_MS;
  const all = tried(() => d.repos()) ?? [];
  // The connection's own folders first: one of them stands for an identity two folders share.
  const ordered = [...all].sort(
    (a, b) =>
      Number(b.connectionId === connectionId) -
      Number(a.connectionId === connectionId),
  );
  const [leftOut, remotes] = await Promise.all([
    timed(() => d.leftOut(brain.id), partMs),
    repos.length ? timed(() => remotesOf(ordered, d.remotes), partMs) : [],
  ]);
  const here = remotes && hereOf(connectionId, remotes, identities);
  const fetches = tried(() => d.fetchStates(connectionId)) ?? {};
  const taken = new Set<string>();
  const repoLines = repos.map((p) => ({
    p,
    ...repositoryLine(p, {
      leftOut: leftOut && new Set(leftOut),
      here,
      fetch: fetches[p.identity],
      taken,
    }),
  }));
  const present = repoLines.filter((r) => r.here).map((r) => r.p);
  const [versions, setup] = await Promise.all([
    readTools(d, present, !!o.fresh),
    setupRead,
  ]);
  const lines: ReportLine[] = [
    pagesFit,
    signInLine(connectionId, setup, facts),
    ...repoLines.map((r) => r.line),
    ...present.flatMap((p) => needLines(p, versions, setup)),
    agentLine(setup),
  ];
  if (facts.bots.length)
    lines.push(
      botsLine(
        facts.bots,
        tried(() => d.bots(connectionId)),
      ),
    );
  return finish(lines);
}

function sendEvent(d: ProjectReportDeps, lines: ReportLine[]): void {
  const count = (s: ReportState) => lines.filter((l) => l.state === s).length;
  tried(() =>
    d.event('project.report', {
      lines: lines.length,
      ok: count('ok'),
      missing: count('missing'),
      signedOut: count('signed-out'),
      refused: count('refused'),
      unreachable: count('unreachable'),
      unknown: count('unknown'),
      selfCheck: count('self-check'),
    }),
  );
}

// --- The keep -------------------------------------------------------------------------------------------------

type Kept = {
  /** Built at least once (the report may be null: no brain or no project page). */
  built: boolean;
  report: ProjectReport | null;
  /** Something changed since it was built. */
  stale: boolean;
  building: Promise<ProjectReport | null> | null;
  /** A change arrived while building: built once more after. */
  again: boolean;
};

export type ProjectReports = ReturnType<typeof createProjectReports>;

/**
 * The reports, kept per connection. A report is built when first asked for, and built again in the background when
 * something it reads changes (`changed`, `brainChanged`, `fetchesChanged`) once it was asked for; each build ends
 * with `d.changed`. Asks while one builds share it; `fresh` (the person asks again) builds anew and reads the tools'
 * versions again.
 */
export function createProjectReports(d: ProjectReportDeps) {
  const kept = new Map<string, Kept>();
  /** The fetch states last seen per connection, without their progress: only a change of state rebuilds. */
  const fetchesSeen = new Map<string, string>();

  const build = (
    connectionId: string,
    k: Kept,
    fresh: boolean,
  ): Promise<ProjectReport | null> => {
    k.stale = false;
    const run = buildProjectReport(d, connectionId, { fresh })
      .catch((e: unknown) => {
        console.warn('[projects] the project report was not built', e);
        return k.report;
      })
      .then((report) => {
        k.report = report;
        k.built = true;
        tried(() => d.changed(connectionId));
        return report;
      })
      .finally(() => {
        if (k.building === run) k.building = null;
        if (k.again) {
          k.again = false;
          void build(connectionId, k, false);
        }
      });
    k.building = run;
    return run;
  };

  const entry = (connectionId: string): Kept => {
    let k = kept.get(connectionId);
    if (!k) {
      k = {
        built: false,
        report: null,
        stale: false,
        building: null,
        again: false,
      };
      kept.set(connectionId, k);
    }
    return k;
  };

  const changed = (connectionId: string): void => {
    const k = kept.get(connectionId);
    // Never asked for: built when it is.
    if (!k) return;
    k.stale = true;
    if (k.building) k.again = true;
    else void build(connectionId, k, false);
  };

  return {
    /** The connection's report: the kept one while nothing changed, else built now. */
    report(
      connectionId: string,
      o: { fresh?: boolean } = {},
    ): Promise<ProjectReport | null> {
      const k = entry(connectionId);
      if (o.fresh)
        return k.building
          ? k.building.then(() => build(connectionId, k, true))
          : build(connectionId, k, true);
      if (k.building) return k.building;
      if (k.built && !k.stale) return Promise.resolve(k.report);
      return build(connectionId, k, false);
    },
    /** The last report built, or null; never starts a build. */
    kept: (connectionId: string): ProjectReport | null =>
      kept.get(connectionId)?.report ?? null,
    changed,
    /** Something every report reads changed: a sign-in, the setup check, the registered repositories, the bots. */
    changedAll(): void {
      for (const id of kept.keys()) changed(id);
    },
    /** A brain's files changed: the reports of the connections whose brain it is. */
    brainChanged(brainId: string): void {
      for (const id of kept.keys())
        if (tried(() => d.brainOf(id))?.id === brainId) changed(id);
    },
    /** The fetch queue moved: rebuilt when a repository's state changed, not for its progress. */
    fetchesChanged(
      connectionId: string,
      states: Record<string, FetchState>,
    ): void {
      const seen = Object.entries(states)
        .map(([id, s]) => `${id}:${s.state}`)
        .sort()
        .join('\n');
      if (fetchesSeen.get(connectionId) === seen) return;
      fetchesSeen.set(connectionId, seen);
      changed(connectionId);
    },
  };
}

/**
 * What a broadcast event means for the kept reports: a brain's files, a fetch's state, or something every report reads
 * (the setup check's lines, the connections, the registered repositories and their remotes, the bots).
 */
export function reportsHear<K extends keyof Events>(
  reports: Pick<
    ProjectReports,
    'brainChanged' | 'fetchesChanged' | 'changedAll'
  >,
  event: K,
  payload: Events[K],
): void {
  if (event === 'brain:changed')
    reports.brainChanged((payload as Events['brain:changed']).brainId);
  else if (event === 'project:fetchChanged') {
    const p = payload as Events['project:fetchChanged'];
    reports.fetchesChanged(p.connectionId, p.states);
  } else if (
    event === 'setup:changed' ||
    event === 'connections:changed' ||
    event === 'repos:changed' ||
    event === 'bot:changed'
  )
    reports.changedAll();
}
