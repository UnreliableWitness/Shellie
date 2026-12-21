/**
 * The pure part of "This computer": its lines in groups, and each line's mark and state word (the summary is the
 * report's own, `reportSummary` in `src/shared/projectReport.ts`). No React; the section (`ProjectComputer.tsx`) and its fixes (`ProjectComputerFix.tsx`) draw them.
 */
import {
  isProblemLine,
  type ProjectReport,
  type ReportLine,
} from '../../../../shared/projectReport';

/** What Shellie checks, said once under the lines. */
export const COMPUTER_INFO =
  "Shellie checks the tracker's sign-in, repositories and the tools it knows. It runs nothing a page names.";

/** Where the section would be when there is no report: no project page in the brain yet. */
export const NO_REPORT =
  'Once the project page is in the brain, Shellie checks what this computer needs for it.';

/** The report could not be read at all. */
export const NOT_CHECKED = 'This computer could not be checked.';

/** A Check again that failed: the lines shown are the last ones main gave. */
export const AGAIN_FAILED =
  'The check could not be finished. These are the last answers.';

/** How a line is marked, with the setup check's marks. */
export type MarkKind = 'ok' | 'problem' | 'ring' | 'self' | 'quiet';

/**
 * A tick only for an ok line with nothing to do; a line that is ok but carries a fix (bots that wait for the person or
 * are not set up here) gets the quiet mark "Check this yourself" has.
 */
export function markOf(l: ReportLine): MarkKind {
  if (l.state === 'ok') return l.fix ? 'quiet' : 'ok';
  if (l.state === 'self-check') return 'self';
  if (isProblemLine(l)) return 'problem';
  return 'ring';
}

/** The line's state in words, for a screen reader beside its mark (the setup list shows its state word too). */
export function stateWord(l: ReportLine): string {
  switch (l.state) {
    case 'ok':
      return l.fix ? 'Yours to look at' : 'Ready';
    case 'missing':
      return 'Missing';
    case 'signed-out':
      return 'Signed out';
    case 'refused':
      // The tracker refused the token: for a person, signed out.
      return l.about === 'sign-in' ? 'Signed out' : 'Needs you';
    case 'fetching':
      return 'Being fetched';
    case 'self-check':
      return 'To check yourself';
    case 'checking':
      return 'Checking';
    case 'unknown':
    case 'unreachable':
      return 'Not checked';
  }
}

const SELF_PREFIX = 'Check this yourself: ';

/**
 * The line as a screen reader hears it after its state word: a "Check this yourself" line without that prefix, since
 * its state word ("To check yourself") already says it.
 */
export const spokenText = (l: ReportLine): string =>
  l.state === 'self-check' && l.text.startsWith(SELF_PREFIX)
    ? l.text.slice(SELF_PREFIX.length)
    : l.text;

/** The lines in their groups: Project, Repositories (each repository with its needs under it), Agent, Bots. */
export type Groups = {
  project: ReportLine[];
  repositories: { line: ReportLine | null; needs: ReportLine[]; key: string }[];
  agent: ReportLine[];
  bots: ReportLine[];
};

export function groupLines(lines: readonly ReportLine[]): Groups {
  const g: Groups = { project: [], repositories: [], agent: [], bots: [] };
  for (const l of lines) {
    if (l.about === 'pages' || l.about === 'sign-in') g.project.push(l);
    else if (l.about === 'agent') g.agent.push(l);
    else if (l.about === 'bots') g.bots.push(l);
    else if (l.about === 'repository')
      g.repositories.push({ line: l, needs: [], key: l.id });
  }
  // The commands that wait, the local files and the needs go under their repository's line: the same identity.
  for (const l of lines) {
    if (!['need', 'commands', 'local-file'].includes(l.about)) continue;
    const of = g.repositories.find(
      (r) => r.line?.identity !== undefined && r.line.identity === l.identity,
    );
    if (of) of.needs.push(l);
    else g.repositories.push({ line: null, needs: [l], key: `alone:${l.id}` });
  }
  return g;
}

/**
 * What the New task screen says when this computer lacks something for the repository a task starts in: the problem
 * lines of that repository (its own line, its needs and its local files, by the registered folder) and of the project's sign-in, in the
 * report's own sentences. Not the commands that wait (`CommandsWaitLine` says them, with their Review), other
 * repositories, the agent, the bots, "Check this yourself", lines that could not be
 * checked, or a repository being fetched. Null when there is nothing to say.
 */
export function newTaskComputerNote(
  report: ProjectReport | null | undefined,
  repoId: string,
): { text: string; count: number } | null {
  if (!report) return null;
  const problems = report.lines.filter(
    (l) =>
      isProblemLine(l) &&
      (l.about === 'sign-in' ||
        (['repository', 'need', 'local-file'].includes(l.about) &&
          l.repoIds?.includes(repoId))),
  );
  if (problems.length === 0) return null;
  if (problems.length === 1) return { text: problems[0].text, count: 1 };
  const name = problems.find((l) => l.repository)?.repository;
  return {
    text: `This computer lacks ${problems.length} things${name ? ` for ${name}` : ''}.`,
    count: problems.length,
  };
}
