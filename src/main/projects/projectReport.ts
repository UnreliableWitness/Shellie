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
import {
  commandsWaitSentence,
  type CommandsReview,
} from '../../shared/commandsReview';
import type { BotCardState } from '../../shared/botView';
import type { Events } from '../../shared/ipc';
import type { FetchState } from '../../shared/projectFetch';
import {
  compareVersions,
  knownTool,
  parseRange,
  rangeWords,
  satisfies,
  type KnownTool,
} from '../../shared/projectNeeds';
import {
  readProjectPage,
  readRepositoryPage,
  isPageNameOf,
  repositoryDisplayName,
  repositoryPageStem,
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
import {
  looksLikeToken,
  remoteIdentity,
  TOKEN_LIKE_NAME,
} from '../../shared/remoteIdentity';
import {
  isProblem,
  type SetupCheck,
  type SetupCheckId,
  type SetupReport,
} from '../../shared/setup';
import type { Repo } from '../../shared/types';
import { visibleText } from '../../shared/visibleText';
import {
  fieldOf,
  identityOfPageText,
  readShelliePages,
  type ShelliePages,
} from '../brain/project/pages';
import { andList } from '../../shared/text';
import { nodeVersion } from '../setup/probes';
import type { LocalFileNeed } from './localFiles';
import { sameName, trackerSentence } from './projectTracker';
import {
  checkedSignInLine,
  signInKind,
  type SignInConnection,
} from './signIns';
import {
  REMOTE_LATE,
  REMOTE_READS_AT_ONCE,
  REMOTE_UNREAD,
  remotesOf,
  type RemoteRead,
  type RemoteReader,
} from './remotes';
import {
  forgetToolVersion,
  readToolVersion,
  type ToolVersion,
  type ToolVersionDeps,
} from './toolVersions';

/** A brain a report is built for: its folder and its connection. */
export type ReportBrain = { id: string; path: string; connectionId: string };

/** How long a kept report is fresh: a view that asks for an older one gets it at once, and a rebuild starts. */
export const REPORT_KEEP_MS = 10 * 60_000;

/** What `repoSettings` says of one repository. */
export type RepoSettingsHere = {
  wait: CommandsReview['state'] | null;
  localFiles: LocalFileNeed[] | null;
};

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
   * "Check again": the setup check probes one of its lines again (`recheck`) and gives its report: the connection's
   * sign-in (`ado:<id>`), and Git and Node when a repository here needs them. Absent: the cached lines are used.
   */
  recheckSetup?: (id: SetupCheckId) => Promise<SetupReport>;
  /**
   * A registered repository's settings as they stand here, from one config load, when the brain is the one its
   * settings are read from. `wait`: whether its commands from the project wait for a yes (the commands gate), null
   * when nothing waits. `localFiles`: the local files a repository Shellie keeps still needs (`neededLocalFiles`), none
   * for an own folder, null when its settings could not be read. `pages`: the brain's pages as this report read them.
   * Absent: never said.
   */
  repoSettings?: (
    repo: Repo,
    brainId: string,
    pages: ShelliePages,
  ) => Promise<RepoSettingsHere>;
  /** The connections on this computer, by their tracker: the sign-ins "GitHub" and "Azure DevOps" read them. */
  connections?: () => readonly SignInConnection[];
  /** How tool versions are read: pass a stable `run`, so the ten-minute keep holds. */
  tools: ToolVersionDeps;
  now: () => number;
  /** A brain's report was built (or built again, or dropped): the window asks for it. */
  changed: (connectionId: string, brainId: string) => void;
  event: (name: 'project.report', props: Record<string, number>) => void;
  /**
   * Each part's time limit: reading the pages, and every other part (the remotes, the left-out list, the tools).
   * `settleMs`: how long a rebuild from an event waits for the next event (a fetch's steps, a sync's changes) before
   * it starts. `warmMs`: how long the New task screen's background build waits before it starts.
   */
  limits?: {
    pagesMs?: number;
    partMs?: number;
    settleMs?: number;
    warmMs?: number;
  };
};

/** How many tools are read at once: each is a process, and Windows starts them one at a time. */
export const TOOL_READS_AT_ONCE = 3;
/** A rebuild from events starts once they have been quiet this long, and never later than `SETTLE_MOST_MS`. */
const SETTLE_MS = 1000;
const SETTLE_MOST_MS = 5000;
/** The New task screen's background build waits this long: a person about to start a task gets the processes first. */
const WARM_MS = 2000;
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

/**
 * One repository page that fits its form. `name` is what the lines say (its page's title, else the repository's
 * name); `repoName` is the repository's name from its address, which an own folder at another address is matched by.
 */
type PageRepo = {
  identity: string;
  name: string;
  repoName: string;
  needs: Need[];
};

/** A line of the setup check's last report, by id; null without one. */
const lineOf = (setup: SetupReport | null, id: string): SetupCheck | null =>
  setup?.checks.find((c) => c.id === id) ?? null;

// --- Pages ----------------------------------------------------------------------------------------------------

function pagesLine(
  projectFits: boolean,
  /** The names of the repository pages that do not fit their form. */
  broken: string[],
  fitting: number,
): ReportLine {
  const base = { id: 'pages', about: 'pages' as const };
  if (projectFits && broken.length === 0)
    return {
      ...base,
      state: 'ok',
      text:
        fitting === 0
          ? 'The project page fits its form.'
          : `The project page and its ${fitting === 1 ? 'part page' : `${fitting} part pages`} fit their form.`,
      fix: null,
    };
  const repos =
    broken.length === 0
      ? null
      : broken.length === 1
        ? `${broken[0]}'s page`
        : `the pages of ${andList(broken)}`;
  const text = !projectFits
    ? repos
      ? `The project page and ${repos} do not fit their form.`
      : 'The project page does not fit its form.'
    : broken.length === 1
      ? `${broken[0]}'s page does not fit its form.`
      : `The pages of ${andList(broken)} do not fit their form.`;
  return {
    ...base,
    state: 'refused',
    text,
    fix: { kind: 'open-project-view' },
  };
}

/**
 * The broken repository pages by the name of their repository on this computer (matched by the page's address, or by
 * its file name when the address cannot be read); else by the address, else by the page's own name. Each once, sorted.
 */
function brokenNames(
  pages: { rel: string; identity: string | null }[],
  read: { repo: Repo; remote: RemoteRead | null }[],
): string[] {
  const names = pages.map(({ rel, identity }) => {
    const mine = read.find(
      (x) =>
        x.remote?.ok &&
        (identity
          ? x.remote.identity === identity
          : isPageNameOf(x.remote.identity, rel)),
    );
    return visibleText(
      mine
        ? mine.repo.name
        : identity
          ? repositoryDisplayName(identity)
          : repositoryPageStem(rel),
    );
  });
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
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
 * The sign-ins the project page names beyond the tracker's, once each (case ignored): GitHub, Azure DevOps and the
 * Azure CLI are checked (`signIns.ts`, a fixed table); every other name is "Check this yourself", as written.
 */
async function otherSignInLines(
  d: ProjectReportDeps,
  facts: ProjectFacts,
  o: {
    fresh: boolean;
    setup: Promise<{ setup: SetupReport | null; notYet: boolean }>;
    partMs: number;
  },
): Promise<ReportLine[]> {
  const tracker = trackerSignIn(facts.tracker);
  const seen: string[] = [];
  const names: string[] = [];
  for (const raw of facts.signIns) {
    const name = raw.trim();
    if (!name || sameName(name, tracker) || seen.some((s) => sameName(s, name)))
      continue;
    seen.push(name);
    names.push(name);
  }
  const connections = tried(() => d.connections?.() ?? []) ?? [];
  let tokens = 0;
  // Two names for one sign-in (Azure, Azure CLI) share one fresh read.
  const asked = new Set<string>();
  return Promise.all(
    names.map(async (name): Promise<ReportLine> => {
      const kind = signInKind(name);
      if (kind) {
        const fresh = o.fresh && !asked.has(kind);
        asked.add(kind);
        const line = await timed(
          async () =>
            checkedSignInLine(kind, name, {
              tools: d.tools,
              fresh,
              ...(await o.setup),
              connections,
              tracker: facts.tracker,
            }),
          o.partMs,
        );
        if (line) return line;
        return {
          id: `sign-in:${name.toLowerCase()}`,
          about: 'sign-in',
          state: 'unknown',
          text: `The sign-in to ${name} could not be checked.`,
          fix: null,
        };
      }
      // A name that looks like a token is never put in a sentence.
      const token = looksLikeToken(name);
      return {
        id: token
          ? `sign-in:token-${++tokens}`
          : `sign-in:${name.toLowerCase()}`,
        about: 'sign-in',
        state: 'self-check',
        text: `Check this yourself: ${token ? TOKEN_LIKE_NAME : name}.`,
        fix: token ? { kind: 'open-project-view' } : null,
      };
    }),
  );
}

/**
 * A line the setup check gives (the sign-in, the agent) while it has not finished its first run since launch: not
 * known yet, so "Checking…", never "could not be checked".
 */
const checkingFor = (notYet: boolean, l: ReportLine): ReportLine =>
  notYet ? { ...l, state: 'checking', text: 'Checking…', fix: null } : l;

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
      (sameName(repositoryDisplayName(x.identity), p.repoName) ||
        sameName(x.repo.name, p.repoName)),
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
      line: make('fetching', `${p.name} waits to be downloaded.`),
      here: false,
    };
  if (o.fetch?.state === 'fetching')
    return {
      line: make('fetching', `${p.name} is being downloaded.`),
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
        // Its reason is the fetch row's, under the line: said once.
        `${p.name} is not on this computer.`,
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

/** The table's tools the repositories need, by id, each once. */
const toolIds = (repos: PageRepo[]): string[] =>
  [
    ...new Set(
      repos.flatMap((r) => r.needs.flatMap((n) => checkable(n)?.tool.id ?? [])),
    ),
  ].sort();

/**
 * Git and Node: the setup check reads them (`probeGit`, `probeNode`), so their versions come from its lines, by how
 * each line says its version. They are never read a second time beside it.
 */
const FROM_SETUP: Record<string, (detail: string | null) => string | null> = {
  git: (detail) => detail,
  node: nodeVersion,
};

/** A tool's version as the setup check's line says it; no line, or one without a version, could not be checked. */
function setupVersion(setup: SetupReport | null, id: string): ToolVersion {
  const c = lineOf(setup, id);
  const version = c?.state === 'ok' ? FROM_SETUP[id](c.detail) : null;
  if (version) return { state: 'ok', version };
  return c?.state === 'missing'
    ? { state: 'missing' }
    : { state: 'unreadable' };
}

/**
 * The versions of the table's tools the repositories that are here need, each read once, `atOnce` at a time, apart
 * from Git and Node (`FROM_SETUP`). When the part runs out of time, the tools already read keep their answer; the
 * others are not in the map.
 */
async function readTools(
  d: ProjectReportDeps,
  repos: PageRepo[],
  o: { fresh: boolean; atOnce: number },
): Promise<Map<string, ToolVersion>> {
  const ids = toolIds(repos).filter((id) => !Object.hasOwn(FROM_SETUP, id));
  const got = new Map<string, ToolVersion>();
  if (!ids.length) return got;
  await timed(
    () =>
      mapLimit(ids, o.atOnce, async (id) => {
        got.set(
          id,
          await readToolVersion(d.tools, id, { fresh: o.fresh }).catch(
            (): ToolVersion => ({ state: 'unreadable' }),
          ),
        );
      }),
    d.limits?.partMs ?? PART_MS,
  );
  return got;
}

function needLines(
  p: PageRepo,
  versions: Map<string, ToolVersion>,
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
        need: {
          tool,
          toolId: knownTool(n.tool)?.id ?? null,
          range: n.range,
          found: null,
        },
        state: 'self-check' as const,
        // In words when the range can be read ("1.5 or newer"); as written only when it cannot.
        text: `Check this yourself: ${tool}${any ? '' : ` ${rangeWords(range)}`}.`,
        fix: null,
      };
    }
    const { tool, range } = can;
    const words = rangeWords(range);
    const needs = `${p.name} needs ${tool.name}${words === 'any version' ? '' : ` ${words}`}.`;
    const v = Object.hasOwn(FROM_SETUP, tool.id)
      ? setupVersion(setup, tool.id)
      : versions.get(tool.id);
    const link = { kind: 'get-tool' as const, toolId: tool.id };
    const needOf = (found: string | null) => ({
      tool: tool.name,
      toolId: tool.id,
      range: n.range,
      found,
    });
    if (v?.state === 'ok') {
      // Several side by side (the .NET SDKs): it holds when any does, and names the newest that does; else the newest.
      const holding = (v.versions ?? [v.version])
        .filter((x) => satisfies(x, parseRange(range)!))
        .sort(compareVersions);
      const holds = holding.length > 0;
      return {
        ...base,
        need: needOf(holds ? holding.at(-1)! : v.version),
        state: holds ? ('ok' as const) : ('missing' as const),
        text: `${needs} This computer has ${holds ? holding.at(-1) : v.version}.`,
        fix: holds ? null : link,
      };
    }
    if (v?.state === 'missing') {
      // Git, Node and the Azure CLI: the setup check's own install, when its line says it is missing too.
      const installs = lineOf(setup, tool.id);
      return {
        ...base,
        need: needOf(null),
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
      need: needOf(null),
      state: 'unknown' as const,
      text: `${needs} Its version here could not be checked.`,
      fix: null,
    };
  });
}

/** The connection's own folders of the repositories in `rows`, each with its page. */
const foldersOf = (
  brain: ReportBrain,
  rows: { p: PageRepo; repoIds?: string[] }[],
  repos: readonly Repo[],
): { p: PageRepo; repo: Repo }[] =>
  rows.flatMap(({ p, repoIds }) =>
    repos
      .filter(
        (r) => repoIds?.includes(r.id) && r.connectionId === brain.connectionId,
      )
      .map((repo) => ({ p, repo })),
  );

type RepoOfLine = { repository: string; identity: string; repoIds: string[] };

/** A line per local file a repository's tasks copy and this computer does not have; one when that is not known. */
function localFileLines(
  repo: Repo,
  of: RepoOfLine,
  needs: LocalFileNeed[] | null,
): ReportLine[] {
  const base = { ...of, about: 'local-file' as const };
  if (!needs)
    return [
      {
        ...base,
        id: `local-file:${repo.id}`,
        state: 'unknown',
        text: `Which local files ${repo.name} needs could not be checked.`,
        fix: null,
      },
    ];
  return needs.map(({ entry, state, folder }) => {
    // The name comes from the project's page: what cannot be seen in it is shown.
    const shown = visibleText(entry);
    const line = { ...base, id: `local-file:${repo.id}:${entry}` };
    if (state === 'missing')
      return {
        ...line,
        state: 'missing' as const,
        text: `${repo.name} needs ${shown}: choose the ${folder ? 'folder' : 'file'}`,
        fix: {
          kind: 'choose-file' as const,
          repoId: repo.id,
          entry,
          folder,
        },
      };
    return {
      ...line,
      state: 'refused' as const,
      text:
        state === 'outside'
          ? `${repo.name} needs ${shown}, which is not inside the repository, so Shellie cannot keep it. Change it in the settings of ${repo.name}.`
          : `${repo.name} needs ${shown}, but a link is in its place and Shellie does not follow it. Remove the link.`,
      fix: null,
    };
  });
}

/** The line of a repository whose commands wait for a yes; none when nothing waits. `unknown`: it was not read. */
function commandLine(
  repo: Repo,
  of: RepoOfLine,
  wait: CommandsReview['state'] | null | 'unknown',
): ReportLine | null {
  const base = {
    ...of,
    id: `commands:${repo.id}`,
    about: 'commands' as const,
  };
  if (wait === 'unknown')
    return {
      ...base,
      state: 'unknown',
      text: `Whether ${repo.name}'s commands wait for you could not be checked.`,
      fix: null,
    };
  return (
    wait && {
      ...base,
      state: 'refused',
      text: commandsWaitSentence(repo.name, wait),
      fix: { kind: 'review-commands', repoId: repo.id },
    }
  );
}

/**
 * Per folder of the connection, from one read of its repository's settings: a line when its commands wait for a
 * yes, and a line per local file it still needs.
 */
async function repoSettingLines(
  d: ProjectReportDeps,
  brain: ReportBrain,
  folders: { p: PageRepo; repo: Repo }[],
  pages: ShelliePages,
  partMs: number,
): Promise<{ commands: ReportLine[]; localFiles: ReportLine[] }> {
  const ask = d.repoSettings;
  if (!ask) return { commands: [], localFiles: [] };
  // Each may read its folder's remote again.
  const read = await mapLimit(
    folders,
    REMOTE_READS_AT_ONCE,
    async ({ p, repo }) => {
      const of = {
        repository: p.name,
        identity: p.identity,
        repoIds: [repo.id],
      };
      const here = await timed(() => ask(repo, brain.id, pages), partMs);
      return {
        command: commandLine(repo, of, here ? here.wait : 'unknown'),
        localFiles: localFileLines(repo, of, here ? here.localFiles : null),
      };
    },
  );
  return {
    commands: read.flatMap((r) => (r.command ? [r.command] : [])),
    localFiles: read.flatMap((r) => r.localFiles),
  };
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
  // One the person can fix is named before one Shellie could not check.
  const signedOut = agents.find((c) => c.state === 'signed-out');
  if (signedOut)
    return {
      ...base,
      state: 'signed-out',
      text: `${label(signedOut)} is installed but not signed in.`,
      fix: fix(signedOut),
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
  /** It runs here: switched on, ticked, and with a tested model. */
  | 'on'
  /** It would run here once the person looks: its tick is out of date, or it has no tested model. */
  | 'waits'
  /** Set up here, but the project's bots are paused on this computer: it does not run now. */
  | 'paused'
  /** Bots are off here, or this one is switched off or has no page. */
  | 'not-on';

/**
 * A bot's state here from its card's state (`stateOf` in the bot handlers) and whether it needs the person before it
 * runs: an agent it can run with, or turning bots on again after Shellie switched them off.
 */
export function botHere(card: BotCardState, needsPerson: boolean): BotHere {
  if (card === 'needs-tick') return 'waits';
  if (card !== 'on') return 'not-on';
  return needsPerson ? 'waits' : 'on';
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
  const paused = of('paused');
  const be = (k: number) => (k === 1 ? 'is' : 'are');
  const wait = (k: number) =>
    `${k} ${k === 1 ? 'waits' : 'wait'} for you to look at ${k === 1 ? 'it' : 'them'}`;
  const pausedText =
    paused === 0
      ? ''
      : n === 1
        ? 'The bot the project expects is paused on this computer.'
        : paused === n
          ? `The ${n} bots the project expects are paused on this computer.`
          : `${paused} ${be(paused)} paused on this computer.`;
  const rest = n - paused;
  const text =
    paused === n
      ? pausedText
      : on === rest && paused > 0
        ? `Of the ${n} bots the project expects, ${on} ${be(on)} set up here. ${pausedText}`
        : `${baseText()}${paused > 0 ? ` ${pausedText}` : ''}`;
  function baseText(): string {
    return on === n
      ? `${n === 1 ? 'The bot' : n === 2 ? 'Both bots' : `All ${n} bots`} the project expects ${be(n)} set up here.`
      : n === 1
        ? waits
          ? 'The bot the project expects waits for you to look at it.'
          : 'The bot the project expects is not set up here.'
        : on === 0 && waits === 0
          ? `None of the ${n} bots the project expects are set up here.`
          : on === 0 && waits === n
            ? `The ${n} bots the project expects wait for you to look at them.`
            : on === 0
              ? `None of the ${n} bots the project expects is set up here; ${wait(waits)}.`
              : `Of the ${n} bots the project expects, ${on} ${be(on)} set up here${waits ? ` and ${wait(waits)}` : ''}.`;
  }
  // Bots run on the computers the team chose: one not set up here is said, never a problem to fix.
  return {
    ...base,
    state: 'ok',
    text,
    fix:
      on === n
        ? null
        : {
            kind: 'bots',
            expected: n,
            ...(n === 1 && Object.hasOwn(states, expected[0])
              ? { botId: expected[0] }
              : {}),
          },
  };
}

/** This computer's bots of the project: each bot's state here, by id; ids with no page are absent. */
const botStates = async (
  d: ProjectReportDeps,
  brain: ReportBrain,
): Promise<Record<string, BotHere> | null> =>
  timed(() => d.bots(brain), d.limits?.partMs ?? PART_MS);

// --- The report -----------------------------------------------------------------------------------------------

/** What a report reads of the setup check: the connection's sign-in line, the agents, and Git, Node and the Azure CLI. */
function setupPrint(setup: SetupReport | null, connectionId: string): string {
  const read = (setup?.checks ?? []).filter(
    (c) =>
      c.id === `ado:${connectionId}` ||
      isAgentKind(c.id) ||
      SETUP_TOOLS.includes(c.id),
  );
  return JSON.stringify(
    read.map((c) => [c.id, c.state, c.detail, c.hint ?? null]),
  );
}

/** The table's tools the setup check also reads (and installs). */
const SETUP_TOOLS: readonly string[] = ['git', 'node', 'az'];

/** A report as built, with the bot ids its project page expects (the bots line is refreshed alone from them). */
type Built = {
  report: ProjectReport | null;
  bots: string[];
  /** The setup check's report it read (`setupPrint`), so a change of other lines rebuilds nothing. */
  setupSeen?: string;
  /** The brain is gone, archived or without its connection: its kept report is dropped. */
  gone?: boolean;
};

/**
 * A brain's project report, built now; null when the brain is gone (or archived, or its connection is) or has no
 * project page. Never throws. `fresh`: the person asks again, so the setup check probes the tracker's sign-in (and
 * Git and Node, when needed) again and the other tools are read again. `asked`: a build a person asked for, which
 * sends the telemetry event (a rebuild from an event does not).
 */
export async function buildProjectReport(
  d: ProjectReportDeps,
  brainId: string,
  o: BuildOptions = {},
): Promise<ProjectReport | null> {
  return (await build(d, brainId, o)).report;
}

/** `oneAtATime`: the tools are read one after another (the New task screen's background build). */
type BuildOptions = { fresh?: boolean; asked?: boolean; oneAtATime?: boolean };

async function build(
  d: ProjectReportDeps,
  brainId: string,
  o: BuildOptions,
): Promise<Built> {
  const brain = tried(() => d.brain(brainId));
  if (!brain) return { report: null, bots: [], gone: true };
  const { connectionId } = brain;
  const partMs = d.limits?.partMs ?? PART_MS;
  const signInName = tried(() => d.signInName?.(connectionId) ?? null) ?? null;
  // `notYet`: the setup check has not run since launch (not a read that failed).
  const cached = () =>
    d
      .setup()
      .then((s) => ({ s: s ?? null, notYet: s == null }))
      .catch(() => ({ s: null, notYet: false }));
  // "Check again": the sign-in is checked anew first (its own time limit); one that cannot be is "could not be checked".
  const rechecked: { last: SetupReport | null } = { last: null };
  const recheckSetup = d.recheckSetup;
  const recheck =
    o.fresh && recheckSetup
      ? (id: SetupCheckId) =>
          timed(() => recheckSetup(id), partMs).then((r) => {
            // Each applies its line to the setup check's newest report: the last one back holds them all.
            if (r) rechecked.last = r;
            return r;
          })
      : undefined;
  const setupRead: Promise<{
    setup: SetupReport | null;
    signIn: SetupReport | null;
    notYet: boolean;
  }> = recheck
    ? recheck(`ado:${connectionId}`).then(async (r) => {
        if (r) return { setup: r, signIn: r, notYet: false };
        const c = await cached();
        return { setup: c.s, signIn: null, notYet: c.notYet };
      })
    : cached().then((c) => ({ setup: c.s, signIn: c.s, notYet: c.notYet }));
  const pages = await timed(
    () => (d.pages ?? readShelliePages)(brain.path),
    d.limits?.pagesMs ?? PAGES_MS,
  );
  const finish = (
    lines: ReportLine[],
    setup: SetupReport | null,
    bots: string[] = [],
  ): Built => {
    const report: ProjectReport = {
      connectionId,
      brainId: brain.id,
      at: new Date(d.now()).toISOString(),
      lines,
      summary: reportSummary(lines),
    };
    if (o.asked) sendEvent(d, lines);
    return { report, bots, setupSeen: setupPrint(setup, connectionId) };
  };
  if (!pages) {
    const read = await setupRead;
    return finish(
      [
        {
          id: 'pages',
          about: 'pages',
          state: 'unknown',
          text: "The project's pages could not be checked.",
          fix: null,
        },
        checkingFor(
          read.notYet,
          signInLine(connectionId, read.signIn, null, signInName),
        ),
      ],
      read.setup,
    );
  }
  if (pages.project === null) return { report: null, bots: [] };

  const project = readProjectPage(pages.project);
  const facts = project.ok ? project.facts : null;
  const repos: PageRepo[] = [];
  const identities = new Set<string>();
  /** The repository pages that do not fit their form: where they are, and their address when it can be read. */
  const brokenPages: { rel: string; identity: string | null }[] = [];
  for (const [rel, text] of pages.repositories) {
    const read = readRepositoryPage(text);
    const identity = read.ok ? remoteIdentity(read.facts.address) : null;
    if (!read.ok || !identity) {
      brokenPages.push({ rel, identity: identityOfPageText(text) });
      continue;
    }
    // Two pages for one repository: the first counts (the Project view asks the person to keep one).
    if (identities.has(identity)) continue;
    identities.add(identity);
    const repoName = repositoryDisplayName(identity);
    repos.push({
      identity,
      name: visibleText(fieldOf(text, 'title').trim()) || repoName,
      repoName,
      needs: read.facts.needs,
    });
  }
  // The connection's own folders first: one of them stands for an identity two folders share.
  const ordered = ownFirst(tried(() => d.repos()) ?? [], connectionId);
  const remotesRead =
    repos.length || brokenPages.length
      ? timed(() => remotesOf(ordered, d.remotes), partMs)
      : Promise.resolve([]);
  // Only a page that does not fit waits for the remotes here: otherwise they are read beside the rest below.
  const broken = brokenPages.length
    ? brokenNames(brokenPages, (await remotesRead) ?? [])
    : [];
  const pagesFit = pagesLine(project.ok, broken, repos.length);
  // The project page does not fit: nothing that depends on it is said. A repository page that does not fit is named
  // there; the other repositories' lines stay.
  if (!facts) {
    const read = await setupRead;
    return finish(
      [
        pagesFit,
        checkingFor(
          read.notYet,
          signInLine(connectionId, read.signIn, facts, signInName),
        ),
      ],
      read.setup,
    );
  }

  const [leftOut, remotes] = await Promise.all([
    timed(() => d.leftOut(brain.id), partMs),
    remotesRead,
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
  // Check again: the setup check probes Git and Node again too when a repository here needs them, beside the sign-in.
  const fromSetup = toolIds(present).filter((id) =>
    Object.hasOwn(FROM_SETUP, id),
  );
  // The sign-in checks start with the rest: a cold Azure CLI does not add to the report's wait.
  const otherSignsRead = otherSignInLines(d, facts, {
    fresh: !!o.fresh,
    setup: setupRead.then((r) => ({ setup: r.setup, notYet: r.notYet })),
    partMs,
  });
  const folders = foldersOf(
    brain,
    repoLines.filter((r) => r.here),
    ordered,
  );
  const [versions, read, bots, otherSigns, { commands, localFiles }] =
    await Promise.all([
      readTools(d, present, {
        fresh: !!o.fresh,
        atOnce: o.oneAtATime ? 1 : TOOL_READS_AT_ONCE,
      }),
      setupRead,
      facts.bots.length ? botStates(d, brain) : null,
      otherSignsRead,
      repoSettingLines(d, brain, folders, pages, partMs),
      recheck &&
        Promise.all(fromSetup.map((id) => recheck(id as SetupCheckId))),
    ]);
  const { signIn, notYet } = read;
  const setup = rechecked.last ?? read.setup;
  const lines: ReportLine[] = [
    pagesFit,
    checkingFor(notYet, signInLine(connectionId, signIn, facts, signInName)),
    ...otherSigns,
    ...repoLines.map((r) => withRepo(r.line, r.repoIds)),
    ...commands,
    ...localFiles,
    ...repoLines
      .filter((r) => r.here)
      .flatMap((r) =>
        needLines(r.p, versions, setup).map((l) => withRepo(l, r.repoIds)),
      ),
    checkingFor(notYet, agentLine(setup)),
  ];
  if (facts.bots.length) lines.push(botsLine(facts.bots, bots));
  return finish(lines, setup, facts.bots);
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
      checking: count('checking'),
    }),
  );
}

// --- The keep -------------------------------------------------------------------------------------------------

/** A build asked for while another runs: it runs once, after it. */
type Next = {
  fresh: boolean;
  asked: boolean;
  oneAtATime?: boolean;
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
  /** The setup check's lines the last build read (`setupPrint`). */
  setupSeen: string | null;
  /** The build under way is a fresh one: it re-probes the sign-in and reads the newest setup report itself. */
  freshRun: boolean;
  /** The setup check changed while that fresh build ran: compared with what it read once it ends. */
  setupDuring: SetupReport | null;
  /** A rebuild from events, waiting for them to be quiet: when the first came, and its timer. */
  settle: { since: number; timer: ReturnType<typeof setTimeout> } | null;
  /** The New task screen's background build, waiting to start. */
  warm: ReturnType<typeof setTimeout> | null;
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

  /** Set at quit: no timer starts a build any more. */
  let disposed = false;
  /** The setup check's report last heard: whether its Azure CLI line changed. */
  let setupHeard: SetupReport | null = null;

  const apply = (brainId: string, k: Kept, seq: number, b: Built) => {
    if (seq < k.applied) return;
    k.applied = seq;
    k.report = b.report;
    k.bots = b.bots;
    if (b.setupSeen !== undefined) k.setupSeen = b.setupSeen;
    k.built = true;
    k.builtAt = d.now();
    if (b.report) k.connectionId = b.report.connectionId;
    tell(k, brainId);
    // Gone: nothing is kept of it (the window has been told, and reads null).
    if (b.gone && kept.get(brainId) === k && !k.next) kept.delete(brainId);
  };

  /** No rebuild waits any more: one starts now. */
  const unwait = (k: Kept) => {
    if (k.settle) clearTimeout(k.settle.timer);
    if (k.warm) clearTimeout(k.warm);
    k.settle = null;
    k.warm = null;
  };

  const start = (
    brainId: string,
    k: Kept,
    o: { fresh: boolean; asked: boolean; oneAtATime?: boolean },
  ): Promise<ProjectReport | null> => {
    unwait(k);
    k.stale = false;
    k.freshRun = o.fresh;
    const seq = ++k.seq;
    const run = build(d, brainId, o)
      .then((b) => apply(brainId, k, seq, b))
      .catch((e: unknown) =>
        console.warn('[projects] the project report was not built', e),
      )
      .then(() => k.report)
      .finally(() => {
        k.building = null;
        k.freshRun = false;
        // A setup change during a fresh build: one plain rebuild after it, only when the build read something else.
        const during = k.setupDuring;
        k.setupDuring = null;
        if (
          during &&
          k.connectionId !== null &&
          k.setupSeen !== setupPrint(during, k.connectionId)
        )
          void queue(k, false, false);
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
        setupSeen: null,
        freshRun: false,
        setupDuring: null,
        settle: null,
        warm: null,
      };
      kept.set(brainId, k);
    }
    return k;
  };

  /** Built longer ago than the keep: still given, and built again behind it. */
  const old = (k: Kept) => k.built && d.now() - k.builtAt > REPORT_KEEP_MS;

  /**
   * Something the report reads changed: rebuilt once the events have been quiet for `settleMs` (a fetch's steps and
   * a sync's changes come in bursts), and never later than `SETTLE_MOST_MS` after the first; after the build under
   * way when one runs. A view that asks meanwhile gets it built at once.
   */
  const changed = (brainId: string): void => {
    const k = kept.get(brainId);
    // Never asked for: built when it is.
    if (!k) return;
    k.stale = true;
    if (disposed) return;
    if (k.building) return void queue(k, false, false);
    const now = d.now();
    const since = k.settle?.since ?? now;
    if (k.settle) clearTimeout(k.settle.timer);
    const wait = Math.max(
      0,
      Math.min(d.limits?.settleMs ?? SETTLE_MS, since + SETTLE_MOST_MS - now),
    );
    k.settle = {
      since,
      timer: setTimeout(() => {
        k.settle = null;
        if (disposed) return;
        if (k.building) void queue(k, false, false);
        else void start(brainId, k, { fresh: false, asked: false });
      }, wait),
    };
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
      if (k.building || k.warm || (k.built && !old(k))) return;
      // After a short wait, reading one tool at a time: the person is about to start a task.
      k.warm = setTimeout(() => {
        k.warm = null;
        if (disposed || k.building || (k.built && !old(k))) return;
        void start(brainId, k, {
          fresh: false,
          asked: false,
          oneAtATime: true,
        });
      }, d.limits?.warmMs ?? WARM_MS);
    },
    /** Quit: every waiting rebuild and background build is dropped; nothing starts after this. */
    dispose(): void {
      disposed = true;
      for (const k of kept.values()) unwait(k);
    },
    /** The last report built, or null; never starts a build. */
    kept: (brainId: string): ProjectReport | null =>
      kept.get(brainId)?.report ?? null,
    changed,
    /** Something every report reads changed: the connections, the registered repositories. */
    changedAll(): void {
      for (const id of kept.keys()) changed(id);
    },
    /**
     * The setup check's report changed: a tool it reads that changed is read again, and only the reports whose lines
     * of it changed are rebuilt. One a fresh build is making is compared when that build ends (once, plain).
     */
    setupChanged(setup: SetupReport): void {
      // The Azure CLI's line says its account, not its version, which the tool reader keeps: forgotten when the line
      // changed. Git and Node are read from the lines themselves (`setupPrint` rebuilds for them).
      const was = lineOf(setupHeard, 'az');
      const now = lineOf(setup, 'az');
      if (
        setupHeard &&
        JSON.stringify([was?.state, was?.detail]) !==
          JSON.stringify([now?.state, now?.detail])
      )
        tried(() => forgetToolVersion(d.tools, 'az'));
      setupHeard = setup;
      for (const [id, k] of kept) {
        if (k.connectionId === null) continue;
        // A fresh build reads the newest itself: compared when it ends, never a second build beside it.
        if (k.freshRun) {
          k.setupDuring = setup;
          continue;
        }
        if (k.setupSeen === setupPrint(setup, k.connectionId)) continue;
        changed(id);
      }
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
    | 'brainChanged'
    | 'fetchesChanged'
    | 'changedAll'
    | 'botsChanged'
    | 'setupChanged'
  >,
  event: K,
  payload: Events[K],
): void {
  if (event === 'brain:changed')
    reports.brainChanged((payload as Events['brain:changed']).brainId);
  else if (event === 'project:fetchChanged') {
    const p = payload as Events['project:fetchChanged'];
    reports.fetchesChanged(p.connectionId, p.states);
  } else if (event === 'setup:changed')
    reports.setupChanged(payload as Events['setup:changed']);
  else if (event === 'connections:changed' || event === 'repos:changed')
    reports.changedAll();
  // Sent at the end of every bot pass and when a run starts or ends: the bots line alone.
  else if (event === 'bot:changed') reports.botsChanged();
}
