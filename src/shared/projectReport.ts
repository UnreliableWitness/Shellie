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
  | { kind: 'choose-folder'; repoId: string }
  /** The own folder's remote differs from the page: "this is right" remembers the remote it has now. */
  | { kind: 'confirm-fork'; repoId: string }
  | { kind: 'setup-fix'; checkId: SetupCheckId }
  | { kind: 'link'; url: string }
  | { kind: 'bots' };

/** The setup check's states, plus "check this yourself" for what Shellie cannot read. */
export type ReportState = SetupState | 'self-check';

export type ReportLine = {
  /** Stable per line: `pages`, `sign-in`, `repo:<identity>`, `need:<identity>:<tool>`, `agent`, `bots`. */
  id: string;
  about: ReportAbout;
  /** The repository's own name, for lines about one. */
  repository?: string;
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

/** The report's summary from its lines. */
export function reportSummary(
  lines: readonly ReportLine[],
): ProjectReport['summary'] {
  if (lines.some((l) => l.state !== 'self-check' && isProblem(l.state)))
    return 'fix';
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
