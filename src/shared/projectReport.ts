/**
 * The project report: for one project, what this computer still lacks to work on it (its pages, the tracker's
 * sign-in, the repositories, their tools and versions, an agent, the bots), one plain line each. Built in main
 * (`src/main/projects/projectReport.ts`), shown by the window. Not the brain's Health check of the project pages.
 */
import { isProblem, type SetupCheckId, type SetupState } from './setup';
import { plural } from './text';

/** What a line is about. */
export type ReportAbout =
  | 'pages'
  | 'sign-in'
  | 'repository'
  | 'need'
  /** A repository's commands from the project that wait for a yes on this computer. */
  | 'commands'
  /** A file its tasks copy that is not in git and not on this computer yet. */
  | 'local-file'
  | 'agent'
  | 'bots';

/** What the person can do about a line. */
export type ReportFix =
  | { kind: 'open-project-view' }
  | { kind: 'sign-in'; connectionId: string }
  | { kind: 'fetch'; identity: string }
  /**
   * The own folder's remote differs from the page: "this is right" remembers the remote it has now (`identity`, the
   * address the line names).
   */
  | { kind: 'confirm-fork'; repoId: string; identity: string }
  | { kind: 'setup-fix'; checkId: SetupCheckId }
  /** A page main was given for the line (the setup check's single sign-on link), never one from a brain's page. */
  | { kind: 'link'; url: string }
  /** The tool's install page, by its id in `KNOWN_TOOLS`: the window takes the address from that table. */
  | { kind: 'get-tool'; toolId: string }
  /** The repository's commands changed in the project: the old and the new side by side, with Accept. */
  | { kind: 'review-commands'; repoId: string }
  /** A file or folder (`folder`: Shellie's guess) to choose, which Shellie keeps for the repository's tasks. */
  | { kind: 'choose-file'; repoId: string; entry: string; folder: boolean }
  /**
   * `expected`: how many bots the project expects ("Look at it" for one, "Look at them" for more). `botId`: the one
   * bot, when it is one and its page is in the brain: its own page opens.
   */
  | { kind: 'bots'; expected: number; botId?: string };

/**
 * The setup check's states, plus "check this yourself" for what Shellie cannot read and "fetching" for a repository
 * the fetch queue holds (waiting or under way): neither a problem nor a thing that could not be checked. "checking":
 * the setup check has not finished its first run since launch, so its lines (the sign-in, the agent) are not known yet.
 */
export type ReportState = SetupState | 'self-check' | 'fetching' | 'checking';

/** What a need line is about, so the window can group the lines of one tool. */
export type ReportNeed = {
  /** The tool's display name (the table's, else as the page wrote it). */
  tool: string;
  /** Its id in `KNOWN_TOOLS`; null for a tool Shellie does not know. */
  toolId: string | null;
  /** The range as the page wrote it. */
  range: string;
  /** The version found on this computer (the newest that holds, else the newest), when one was read. */
  found: string | null;
};

export type ReportLine = {
  /** Stable per line: `pages`, `sign-in`, `repo:<identity>`, `need:<identity>:<tool>`,
   * `commands:<repository id>`, `local-file:<repository id>:<entry>`, `agent`, `bots`. */
  id: string;
  about: ReportAbout;
  /** The repository's own name, for lines about one. */
  repository?: string;
  /** The repository's identity (as the fetch queue knows it), for lines about one. */
  identity?: string;
  /**
   * The registered folders of this computer the line is about (a repository that is here: every folder with its
   * remote, the connection's own first), so a task started in any of them can find it.
   */
  repoIds?: string[];
  state: ReportState;
  /** For a need line: the tool and range it is about, and the version found here (null: none or not read). */
  need?: ReportNeed;
  /** One plain sentence. */
  text: string;
  fix: ReportFix | null;
};

export type ProjectReport = {
  connectionId: string;
  /** The brain whose project pages it was built from: one report per brain. */
  brainId: string;
  /** When it was built (ISO). */
  at: string;
  lines: ReportLine[];
  /** The report in one line (`reportSummary`). */
  summary: ReportSummary;
};

/** A line that needs the person: missing, signed out or refused (never "check this yourself" or "fetching"). */
export const isProblemLine = (l: ReportLine): boolean =>
  l.state !== 'self-check' &&
  l.state !== 'fetching' &&
  l.state !== 'checking' &&
  isProblem(l.state);

/** A line Shellie could not check. */
export const isNotChecked = (l: ReportLine): boolean =>
  l.state === 'unknown' || l.state === 'unreachable';

/** A `copy` entry Shellie keeps the file or folder of on this computer. */
export type KeptEntry = { entry: string; folder: boolean };

export type ReportSummary = {
  text: string;
  /** Whether the lines open by themselves: anything but "Ready". */
  open: boolean;
  /** Something for the person besides a fetch under way: "See what is missing" leads somewhere. */
  toLookAt: boolean;
};

export const READY = 'Ready to work on this project.';
/** Right after launch, while the setup check has not finished its first run. */
export const CHECKING = 'Checking this computer…';

/**
 * The report in one line, from its parts in this order, only the parts that apply: the problems ("1 thing needs
 * you."), the repositories being fetched, what could not be checked, and what is the person's to check ("1 thing to
 * check yourself."). A bots line with something to look at is never counted. While the setup check has not finished
 * its first run, "Checking this computer…" ends it (or stands alone, folded). "Ready to work on this project." only
 * when no part applies; then the lines are folded. The one rule: main fills `ProjectReport.summary` with it.
 */
export function reportSummary(lines: readonly ReportLine[]): ReportSummary {
  const count = (f: (l: ReportLine) => boolean) => lines.filter(f).length;
  const need = count(isProblemLine);
  const fetching = count((l) => l.state === 'fetching');
  const unsure = count(isNotChecked);
  const yours = count((l) => l.state === 'self-check');
  const checking = count((l) => l.state === 'checking');
  const parts = [
    need > 0 && `${plural(need, 'thing needs', 'things need')} you.`,
    fetching > 0 &&
      `${plural(fetching, 'repository is', 'repositories are')} being fetched.`,
    unsure > 0 && `${plural(unsure, 'thing', 'things')} could not be checked.`,
    yours > 0 && `${plural(yours, 'thing', 'things')} to check yourself.`,
  ].filter((p): p is string => typeof p === 'string');
  const open = parts.length > 0;
  if (checking > 0) parts.push(CHECKING);
  return parts.length
    ? { text: parts.join(' '), open, toLookAt: need + unsure + yours > 0 }
    : { text: READY, open: false, toLookAt: false };
}
