/**
 * The project report (`src/shared/projectReport.ts`): what this computer still lacks to work on a project, built
 * in the background from the brain's project and repository pages, the registered repositories and their remotes
 * (the shared remote cache), the left-out list, the fetch queue, the setup check's last report (never probed again
 * here), this computer's bot settings, and the versions of the tools the pages need (Task 1's table and its
 * ten-minute keep). Each part has its own time limit: a part that fails or runs out of time is a line that "could not
 * be checked", and the rest still arrives. Building never throws.
 */
import { mapLimit, TIMED_OUT, withTimeout } from '../async';
import { AGENT_LABELS, isAgentKind, type AgentId } from '../../shared/agents';
import type { BotCardState } from '../../shared/botView';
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
  trackerSignIn,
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
import { sameName, trackerSentence } from './projectTracker';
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

/** A brain a report is built for: its folder and its connection. */
export type ReportBrain = { id: string; path: string; connectionId: string };

/** How long a kept report is fresh: a view that asks for an older one gets it at once, and a rebuild starts. */
export const REPORT_KEEP_MS = 10 * 60_000;

export type ProjectReportDeps = {
  /** A brain by id; null when it is gone, archived, or its connection is gone (its report is then dropped). */
  brain: (brainId: string) => ReportBrain | null;
  /** The connection as the sign-in line names it ("contoso/Shop on Azure DevOps"); absent or null: the page's tracker. */
  signInName?: (connectionId: string) => string | null;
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
  /** How each of the brain's bots stands on this computer (`botHere`), by id; a bot with no page is absent. */
  bots: (brain: ReportBrain) => Promise<Record<string, BotHere>>;
  /**
   * "Check again": the setup check probes the connection's sign-in line again (`recheck('ado:<id>')`) and gives its
   * report. Absent: the cached line is used.
   */
  recheckSignIn?: (connectionId: string) => Promise<SetupReport>;
  /** How tool versions are read: pass a stable `run`, so the ten-minute keep holds. */
  tools: ToolVersionDeps;
  now: () => number;
  /** A brain's report was built (or built again, or dropped): the window asks for it. */
  changed: (connectionId: string, brainId: string) => void;
  event: (name: 'project.report', props: Record<string, number>) => void;
  /** Each part's time limit: reading the pages, and every other part (the remotes, the left-out list, the tools). */
  limits?: { pagesMs?: number; partMs?: number };
};

/** How many tools are read at once: each is a process, and Windows starts them one at a time. */
export const TOOL_READS_AT_ONCE = 3;
const PAGES_MS = 10_000;
/** Longer than one tool's own limit (the Azure CLI's 15 s and its grace) so a slow read still answers. */
const PART_MS = 30_000;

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
  name: string | null,
): ReportLine {
  // The connection whose sign-in is checked, as the connection says it; the page's tracker without one.
  const tracker =
    name ?? (facts ? trackerSentence(facts.tracker) : "the project's tracker");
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
      text: `${name || facts ? tracker : "The project's tracker"} did not answer.`,
      fix: null,
    };
  return {
    ...base,
    state: 'unknown',
    text: `The sign-in to ${tracker} could not be checked.`,
    fix: null,
  };
}

/**
 * The sign-ins the project page names beyond the tracker's: Shellie cannot check them, so each is "Check this
 * yourself" with its name as written (once, case ignored).
 */
function otherSignInLines(facts: ProjectFacts): ReportLine[] {
  const tracker = trackerSignIn(facts.tracker);
  const seen: string[] = [];
  const out: ReportLine[] = [];
  for (const raw of facts.signIns) {
    const name = raw.trim();
    if (!name || sameName(name, tracker) || seen.some((s) => sameName(s, name)))
      continue;
    seen.push(name);
    out.push({
      id: `sign-in:${name.toLowerCase()}`,
      about: 'sign-in',
      state: 'self-check',
      text: `Check this yourself: ${name}.`,
      fix: null,
    });
  }
  return out;
}

// --- Repositories ---------------------------------------------------------------------------------------------

/** What this computer has of the pages' repositories. */
type Here = {
  /** By identity: a registered folder with that remote (the connection's own first). */
  byIdentity: Map<string, Repo>;
  /** By identity: the ids of every registered folder with that remote, the connection's own first. */
  foldersOf: Map<string, string[]>;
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
  const foldersOf = new Map<string, string[]>();
  const others: Here['others'] = [];
  let unsure = false;
  // `read` has the connection's own folders first (`ownFirst`).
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
    foldersOf.set(remote.identity, [
      ...(foldersOf.get(remote.identity) ?? []),
      repo.id,
    ]);
    if (
      !paged.has(remote.identity) &&
      repo.connectionId === connectionId &&
      !repo.managed
    )
      others.push({ repo, identity: remote.identity });
  }
  return { byIdentity, foldersOf, others, unsure };
}

/** The connection's own folders first (a stable sort keeps the order otherwise). */
const ownFirst = (repos: readonly Repo[], connectionId: string): Repo[] =>
  [...repos].sort(
    (a, b) =>
      Number(b.connectionId === connectionId) -
      Number(a.connectionId === connectionId),
  );

/** A repository line, and whether its needs are checked (it is here). */
function repositoryLine(
  p: PageRepo,
  o: {
    leftOut: ReadonlySet<string> | null;
    here: Here | null;
    fetch: FetchState | undefined;
    taken: Set<string>;
  },
): { line: ReportLine; here: boolean; repoIds?: string[] } {
  const base = {
    id: `repo:${p.identity}`,
    about: 'repository' as const,
    repository: p.name,
    identity: p.identity,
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
    return {
      line: make('ok', `${p.name} is here.`),
      here: true,
      repoIds: o.here.foldersOf.get(p.identity),
    };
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
        repoIds: [other.repo.id],
      };
    return {
      line: make(
        'refused',
        `${p.name} is in your own folder, but its address is ${other.identity}, not ${p.identity}.`,
        {
          kind: 'confirm-fork',
          repoId: other.repo.id,
          identity: other.identity,
        },
      ),
      here: true,
      repoIds: [other.repo.id],
    };
  }
  // The fetch queue holds it: its own state, so the window shows the fetch's progress and Cancel, never "could not
  // be checked".
  if (o.fetch?.state === 'waiting')
    return {
      line: make('fetching', `${p.name} waits to be fetched.`),
      here: false,
    };
  if (o.fetch?.state === 'fetching')
    return {
      line: make('fetching', `${p.name} is being fetched.`),
      here: false,
    };
  if (o.here.unsure)
    return {
      line: make('unknown', `Whether ${p.name} is here could not be checked.`),
      here: false,
    };
  const fetch = { kind: 'fetch' as const, identity: p.identity };
  // The failure's own sentence, with the fetch fix (Try again).
  if (o.fetch?.state === 'failed')
    return {
      line: make(
        'missing',
        `${p.name} is not on this computer. ${o.fetch.message}`,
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
      identity: p.identity,
    };
    if (!can) {
      const tool = knownTool(n.tool)?.name ?? n.tool.trim();
      // Any version ("*" or nothing) says only the tool.
      const range = n.range.trim();
      const any = range === '' || range === '*';
      return {
        ...base,
        state: 'self-check' as const,
        text: `Check this yourself: ${tool}${any ? '' : ` ${range}`}.`,
        fix: null,
      };
    }
    const { tool, range } = can;
    const words = rangeWords(range);
    const needs = `${p.name} needs ${tool.name}${words === 'any version' ? '' : ` ${words}`}.`;
    const v = versions?.get(tool.id);
    const link = { kind: 'get-tool' as const, toolId: tool.id };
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

/** How a bot the project expects stands on this computer. */
export type BotHere =
  /** It runs here: switched on, ticked, and the bots' model was tested. */
  | 'on'
  /** It would run here once the person looks: its tick is out of date, or the model was not tested. */
  | 'waits'
  /** Bots are off here, or this one is switched off or has no page. */
  | 'not-on';

/**
 * A bot's state here from its card's state (`stateOf` in the bot handlers) and whether the bots' model was tested:
 * without one, no bot of the project runs (the scheduler's `model-missing`).
 */
export function botHere(card: BotCardState, modelTested: boolean): BotHere {
  if (card === 'needs-tick') return 'waits';
  if (card !== 'on') return 'not-on';
  return modelTested ? 'on' : 'waits';
}

/** The bots line: how many of the bots the page expects run here, and how many wait for the person. */
export function botsLine(
  expected: string[],
  states: Record<string, BotHere> | null,
): ReportLine {
  const base = { id: 'bots', about: 'bots' as const };
  if (!states)
    return {
      ...base,
      state: 'unknown',
      text: "Whether the project's bots are set up here could not be checked.",
      fix: null,
    };
  const n = expected.length;
  const of = (h: BotHere) =>
    expected.filter((id) => (states[id] ?? 'not-on') === h).length;
  const on = of('on');
  const waits = of('waits');
  const be = (k: number) => (k === 1 ? 'is' : 'are');
  const text =
    on === n
      ? `${n === 1 ? 'The bot' : n === 2 ? 'Both bots' : `All ${n} bots`} the project expects ${be(n)} set up here.`
      : n === 1
        ? waits
          ? 'The bot the project expects waits for you to look at it.'
          : 'The bot the project expects is not set up here.'
        : on === 0 && waits === 0
          ? `None of the ${n} bots the project expects are set up here.`
          : `Of the ${n} bots the project expects, ${on === 0 ? 'none' : on} ${be(on === 0 ? 1 : on)} set up here${
              waits
                ? ` and ${waits} ${waits === 1 ? 'waits' : 'wait'} for you to look at ${waits === 1 ? 'it' : 'them'}`
                : ''
            }.`;
  // Bots run on the computers the team chose: one not set up here is said, never a problem to fix.
  return {
    ...base,
    state: 'ok',
    text,
    fix: on === n ? null : { kind: 'bots' },
  };
}

/** This computer's bots of the project: each bot's state here, by id; ids with no page are absent. */
const botStates = async (
  d: ProjectReportDeps,
  brain: ReportBrain,
): Promise<Record<string, BotHere> | null> =>
  timed(() => d.bots(brain), d.limits?.partMs ?? PART_MS);

// --- The report -----------------------------------------------------------------------------------------------

/** A report as built, with the bot ids its project page expects (the bots line is refreshed alone from them). */
type Built = {
  report: ProjectReport | null;
  bots: string[];
  /** The brain is gone, archived or without its connection: its kept report is dropped. */
  gone?: boolean;
};

/**
 * A brain's project report, built now; null when the brain is gone (or archived, or its connection is) or has no
 * project page. Never throws. `fresh`: the person asks again, so the tracker's sign-in is checked again and the
 * tools are read again. `asked`: a build a person asked for, which sends the telemetry event (a rebuild from an event
 * does not).
 */
export async function buildProjectReport(
  d: ProjectReportDeps,
  brainId: string,
  o: { fresh?: boolean; asked?: boolean } = {},
): Promise<ProjectReport | null> {
  return (await build(d, brainId, o)).report;
}

async function build(
  d: ProjectReportDeps,
  brainId: string,
  o: { fresh?: boolean; asked?: boolean },
): Promise<Built> {
  const brain = tried(() => d.brain(brainId));
  if (!brain) return { report: null, bots: [], gone: true };
  const { connectionId } = brain;
  const partMs = d.limits?.partMs ?? PART_MS;
  const signInName = tried(() => d.signInName?.(connectionId) ?? null) ?? null;
  const cached = () =>
    d
      .setup()
      .then((s) => s ?? null)
      .catch(() => null);
  // "Check again": the sign-in is checked anew first (its own time limit); one that cannot be is "could not be checked".
  const recheck = o.fresh ? d.recheckSignIn : undefined;
  const setupRead: Promise<{
    setup: SetupReport | null;
    signIn: SetupReport | null;
  }> = recheck
    ? timed(() => recheck(connectionId), partMs).then(async (r) =>
        r ? { setup: r, signIn: r } : { setup: await cached(), signIn: null },
      )
    : cached().then((s) => ({ setup: s, signIn: s }));
  const pages = await timed(
    () => (d.pages ?? readShelliePages)(brain.path),
    d.limits?.pagesMs ?? PAGES_MS,
  );
  const finish = (lines: ReportLine[], bots: string[] = []): Built => {
    const report: ProjectReport = {
      connectionId,
      brainId: brain.id,
      at: new Date(d.now()).toISOString(),
      lines,
      summary: reportSummary(lines),
    };
    if (o.asked) sendEvent(d, lines);
    return { report, bots };
  };
  if (!pages)
    return finish([
      {
        id: 'pages',
        about: 'pages',
        state: 'unknown',
        text: "The project's pages could not be checked.",
        fix: null,
      },
      signInLine(connectionId, (await setupRead).signIn, null, signInName),
    ]);
  if (pages.project === null) return { report: null, bots: [] };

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
    return finish([
      pagesFit,
      signInLine(connectionId, (await setupRead).signIn, facts, signInName),
    ]);

  // The connection's own folders first: one of them stands for an identity two folders share.
  const ordered = ownFirst(tried(() => d.repos()) ?? [], connectionId);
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
  const withRepo = (l: ReportLine, repoIds: string[] | undefined): ReportLine =>
    repoIds?.length ? { ...l, repoIds } : l;
  const [versions, { setup, signIn }, bots] = await Promise.all([
    readTools(d, present, !!o.fresh),
    setupRead,
    facts.bots.length ? botStates(d, brain) : null,
  ]);
  const lines: ReportLine[] = [
    pagesFit,
    signInLine(connectionId, signIn, facts, signInName),
    ...otherSignInLines(facts),
    ...repoLines.map((r) => withRepo(r.line, r.repoIds)),
    ...repoLines
      .filter((r) => r.here)
      .flatMap((r) =>
        needLines(r.p, versions, setup).map((l) => withRepo(l, r.repoIds)),
      ),
    agentLine(setup),
  ];
  if (facts.bots.length) lines.push(botsLine(facts.bots, bots));
  return finish(lines, facts.bots);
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
      fetching: count('fetching'),
    }),
  );
}

// --- The keep -------------------------------------------------------------------------------------------------

/** A build asked for while another runs: it runs once, after it. */
type Next = {
  fresh: boolean;
  asked: boolean;
  done: Promise<ProjectReport | null>;
  resolve: (r: ProjectReport | null | Promise<ProjectReport | null>) => void;
};

type Kept = {
  /** Built at least once (the report may be null: no project page). */
  built: boolean;
  report: ProjectReport | null;
  /** When the kept report was built (`d.now()`). */
  builtAt: number;
  /** The brain's connection at the last build: fetches and sign-ins are the connection's. */
  connectionId: string | null;
  /** The bot ids the project page expected at the last build. */
  bots: string[];
  /** Something changed since it was built. */
  stale: boolean;
  building: Promise<ProjectReport | null> | null;
  next: Next | null;
  /** Counts builds and bots refreshes: a result older than the kept one is dropped. */
  seq: number;
  applied: number;
  /** The bots changed while a build ran: their line is refreshed after it. */
  botsAgain: boolean;
  /** The connection's fetch states last seen, without their progress: only a change of state rebuilds. */
  fetchesSeen: string | null;
};

export type ProjectReports = ReturnType<typeof createProjectReports>;

/**
 * The reports, kept per brain. A report is built when first asked for, and built again in the background when
 * something it reads changes (`changed`, `brainChanged`, `fetchesChanged`) once it was asked for; each build ends
 * with `d.changed`. One build runs at a time per brain: asks while one runs share it, and what is asked during it
 * (a change, a fresh ask) runs once after it. `fresh` (the person asks again) checks the sign-in and reads the tools
 * again. `botsChanged` refreshes only the bots line, and tells only when it changed. A kept report older than
 * `REPORT_KEEP_MS` is given at once and built again behind it. A brain that is gone loses its report.
 */
export function createProjectReports(d: ProjectReportDeps) {
  const kept = new Map<string, Kept>();

  const tell = (k: Kept, brainId: string) => {
    if (k.connectionId !== null)
      tried(() => d.changed(k.connectionId!, brainId));
  };

  const apply = (brainId: string, k: Kept, seq: number, b: Built) => {
    if (seq < k.applied) return;
    k.applied = seq;
    k.report = b.report;
    k.bots = b.bots;
    k.built = true;
    k.builtAt = d.now();
    if (b.report) k.connectionId = b.report.connectionId;
    tell(k, brainId);
    // Gone: nothing is kept of it (the window has been told, and reads null).
    if (b.gone && kept.get(brainId) === k && !k.next) kept.delete(brainId);
  };

  const start = (
    brainId: string,
    k: Kept,
    o: { fresh: boolean; asked: boolean },
  ): Promise<ProjectReport | null> => {
    k.stale = false;
    const seq = ++k.seq;
    const run = build(d, brainId, o)
      .then((b) => apply(brainId, k, seq, b))
      .catch((e: unknown) =>
        console.warn('[projects] the project report was not built', e),
      )
      .then(() => k.report)
      .finally(() => {
        k.building = null;
        const next = k.next;
        k.next = null;
        if (next) next.resolve(start(brainId, k, next));
        else if (k.botsAgain) refreshBots(brainId, k);
      });
    k.building = run;
    return run;
  };

  /** Runs once after the build under way; a fresh or asked one makes the queued build so. */
  const queue = (k: Kept, fresh: boolean, asked: boolean) => {
    if (!k.next) {
      let resolve: Next['resolve'] = () => {};
      const done = new Promise<ProjectReport | null>((r) => (resolve = r));
      k.next = { fresh, asked, done, resolve };
    } else {
      k.next.fresh ||= fresh;
      k.next.asked ||= asked;
    }
    return k.next.done;
  };

  const entry = (brainId: string): Kept => {
    let k = kept.get(brainId);
    if (!k) {
      k = {
        built: false,
        report: null,
        builtAt: 0,
        connectionId: tried(() => d.brain(brainId))?.connectionId ?? null,
        bots: [],
        stale: false,
        building: null,
        next: null,
        seq: 0,
        applied: 0,
        botsAgain: false,
        fetchesSeen: null,
      };
      kept.set(brainId, k);
    }
    return k;
  };

  /** Built longer ago than the keep: still given, and built again behind it. */
  const old = (k: Kept) => k.built && d.now() - k.builtAt > REPORT_KEEP_MS;

  const changed = (brainId: string): void => {
    const k = kept.get(brainId);
    // Never asked for: built when it is.
    if (!k) return;
    k.stale = true;
    if (k.building) void queue(k, false, false);
    else void start(brainId, k, { fresh: false, asked: false });
  };

  /** The bots line alone, from the bots' states now: the report is told only when the line changed. */
  function refreshBots(brainId: string, k: Kept): void {
    k.botsAgain = false;
    const report = k.report;
    if (!report || !k.bots.length) return;
    const brain = tried(() => d.brain(brainId));
    if (!brain) return changed(brainId);
    const seq = ++k.seq;
    const expected = k.bots;
    void botStates(d, brain).then((states) => {
      // A build began or ended meanwhile: it has the bots as they are.
      if (k.building || seq < k.applied || k.report !== report) return;
      const line = botsLine(expected, states);
      const was = report.lines.find((l) => l.id === 'bots');
      if (was && JSON.stringify(was) === JSON.stringify(line)) return;
      const lines = report.lines.map((l) => (l.id === 'bots' ? line : l));
      k.applied = seq;
      k.report = { ...report, lines, summary: reportSummary(lines) };
      tell(k, brainId);
    });
  }

  return {
    /**
     * The brain's report: the kept one while nothing changed, else built now. One older than the keep is given at
     * once while a plain rebuild starts behind it.
     */
    report(
      brainId: string,
      o: { fresh?: boolean } = {},
    ): Promise<ProjectReport | null> {
      const k = entry(brainId);
      const fresh = !!o.fresh;
      if (k.building)
        return fresh || k.stale ? queue(k, fresh, fresh) : k.building;
      if (k.built && !k.stale && !fresh) {
        const report = k.report;
        if (old(k)) void start(brainId, k, { fresh: false, asked: false });
        return Promise.resolve(report);
      }
      // The first build of a view and "Check again" are a person's asks; a stale one rebuilt on an ask is not.
      return start(brainId, k, { fresh, asked: fresh || !k.built });
    },
    /**
     * Starts one plain build in the background when none was built, or the kept one is older than the keep, and none
     * is under way (nothing waits for it; the report tells `d.changed` when done). Not a person's ask: no event, no
     * sign-in re-probe, the tool keep is used.
     */
    warm(brainId: string): void {
      const k = entry(brainId);
      if (k.building || (k.built && !old(k))) return;
      void start(brainId, k, { fresh: false, asked: false });
    },
    /** The last report built, or null; never starts a build. */
    kept: (brainId: string): ProjectReport | null =>
      kept.get(brainId)?.report ?? null,
    changed,
    /** Something every report reads changed: a sign-in, the setup check, the registered repositories. */
    changedAll(): void {
      for (const id of kept.keys()) changed(id);
    },
    /** The bots changed (or a bot pass ran): only the bots lines, never the tools. */
    botsChanged(): void {
      for (const [id, k] of kept) {
        if (!k.built || !k.bots.length) continue;
        if (k.building) k.botsAgain = true;
        else refreshBots(id, k);
      }
    },
    /** A brain's files, its left-out list or its record changed (deleted, archived): its report. */
    brainChanged(brainId: string): void {
      changed(brainId);
    },
    /** The fetch queue moved: the connection's reports are rebuilt when a repository's state changed, not its progress. */
    fetchesChanged(
      connectionId: string,
      states: Record<string, FetchState>,
    ): void {
      const seen = Object.entries(states)
        .map(([id, s]) => `${id}:${s.state}`)
        .sort()
        .join('\n');
      for (const [id, k] of kept) {
        if (k.connectionId !== connectionId || k.fetchesSeen === seen) continue;
        k.fetchesSeen = seen;
        changed(id);
      }
    },
  };
}

/**
 * What a broadcast event means for the kept reports: a brain's files, a fetch's state, or something every report reads
 * (the setup check's lines, the connections, the registered repositories and their remotes), or the bots alone.
 */
export function reportsHear<K extends keyof Events>(
  reports: Pick<
    ProjectReports,
    'brainChanged' | 'fetchesChanged' | 'changedAll' | 'botsChanged'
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
    event === 'repos:changed'
  )
    reports.changedAll();
  // Sent at the end of every bot pass and when a run starts or ends: the bots line alone.
  else if (event === 'bot:changed') reports.botsChanged();
}
