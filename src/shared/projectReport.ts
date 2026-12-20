/**
 * The project report: for one project, what this computer still lacks to work on it (its pages, the tracker's
 * sign-in, the repositories, their tools and versions, an agent, the bots), one plain line each. Built in main
 * (`src/main/projects/projectReport.ts`), shown by the window. Not the brain's Health check of the project pages.
 */
import { isProblem, type SetupCheckId, type SetupState } from './setup';

/** What a line is about. */
export type ReportAbout =
  | 'pages'
  | 'sign-in'
  | 'repository'
  | 'need'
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
  | { kind: 'bots' };

/**
 * The setup check's states, plus "check this yourself" for what Shellie cannot read and "fetching" for a repository
 * the fetch queue holds (waiting or under way): neither a problem nor a thing that could not be checked.
 */
export type ReportState = SetupState | 'self-check' | 'fetching';

export type ReportLine = {
  /** Stable per line: `pages`, `sign-in`, `repo:<identity>`, `need:<identity>:<tool>`, `agent`, `bots`. */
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
  /** One plain sentence. */
  text: string;
  fix: ReportFix | null;
};

export type ProjectReport = {
  connectionId: string;
  /** When it was built (ISO). */
  at: string;
  lines: ReportLine[];
  /** `fix`: a line is a problem; `unsure`: none is, but one could not be checked or is the person's to check. */
  summary: 'ok' | 'fix' | 'unsure';
};

/** A line that needs the person: missing, signed out or refused (never "check this yourself" or "fetching"). */
export const isProblemLine = (l: ReportLine): boolean =>
  l.state !== 'self-check' && l.state !== 'fetching' && isProblem(l.state);

/** The report's summary from its lines. */
export function reportSummary(
  lines: readonly ReportLine[],
): ProjectReport['summary'] {
  if (lines.some(isProblemLine)) return 'fix';
  if (
    lines.some(
      (l) =>
        l.state === 'unknown' ||
        l.state === 'unreachable' ||
        l.state === 'self-check',
    )
  )
    return 'unsure';
  return 'ok';
}
