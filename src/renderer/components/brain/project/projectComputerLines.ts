/**
 * The pure part of "This computer": the report's summary in one line, its lines in groups, and each line's mark and
 * state word. No React; the section (`ProjectComputer.tsx`) and its fixes (`ProjectComputerFix.tsx`) draw them.
 */
import {
  isProblemLine,
  type ProjectReport,
  type ReportLine,
} from '../../../../shared/projectReport';
import { plural } from '../../../../shared/text';

/** What Shellie checks, said once under the lines. */
export const COMPUTER_INFO =
  'Shellie checks sign-ins, repositories and the tools it knows. It runs nothing a page names.';

/** Where the section would be when there is no report: no project page in the brain yet. */
export const NO_REPORT =
  'Once the project page is in the brain, Shellie checks what this computer needs for it.';

/** The report could not be read at all. */
export const NOT_CHECKED = 'This computer could not be checked.';

/** A Check again that failed: the lines shown are the last ones main gave. */
export const AGAIN_FAILED =
  'The check could not be finished. These are the last answers.';

const notChecked = (l: ReportLine) =>
  l.state === 'unknown' || l.state === 'unreachable';

/**
 * The report in one line, and whether the section opens by itself. One rule for every problem line ("needs you"); a
 * repository being fetched is counted apart, never as missing or not checked; "Check this yourself" and a bots line
 * with a fix are the person's to look at and never counted. Folded only when nothing is said but "Ready".
 */
export function computerSummary(report: ProjectReport): {
  text: string;
  open: boolean;
} {
  const need = report.lines.filter(isProblemLine).length;
  const fetching = report.lines.filter((l) => l.state === 'fetching').length;
  const unsure = report.lines.filter(notChecked).length;
  const parts = [
    need > 0 && `${plural(need, 'thing needs', 'things need')} you.`,
    fetching > 0 &&
      `${plural(fetching, 'repository is', 'repositories are')} being fetched.`,
    unsure > 0 && `${plural(unsure, 'thing', 'things')} could not be checked.`,
  ].filter((p): p is string => typeof p === 'string');
  return parts.length
    ? { text: parts.join(' '), open: true }
    : { text: 'Ready to work on this project.', open: false };
}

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
      return 'Needs you';
    case 'fetching':
      return 'Being fetched';
    case 'self-check':
      return 'Check this yourself';
    case 'unknown':
    case 'unreachable':
      return 'Not checked';
  }
}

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
  // A need goes under its repository's line: the same identity.
  for (const l of lines) {
    if (l.about !== 'need') continue;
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
 * lines of that repository (its own line and its needs, by the registered folder) and of the project's sign-in, in the
 * report's own sentences. Not other repositories, the agent, the bots, "Check this yourself", lines that could not be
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
        ((l.about === 'repository' || l.about === 'need') &&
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
