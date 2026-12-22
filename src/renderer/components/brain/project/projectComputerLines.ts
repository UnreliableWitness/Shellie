/**
 * The pure part of "This computer": the sentences the section says when there is no report or it could not be read,
 * and what New task says about this computer (the summary is the report's own, `reportSummary` in
 * `src/shared/projectReport.ts`). No React; `ComputerTodos.tsx` and `NewTaskComputerLine.tsx` draw them.
 */
import {
  isProblemLine,
  type ProjectReport,
} from '../../../../shared/projectReport';

/** Where the section would be when there is no report: no project page in the brain yet. */
export const NO_REPORT =
  'Once the project page is in the brain, Shellie checks what this computer needs for it.';

/** The report could not be read at all. */
export const NOT_CHECKED = 'This computer could not be checked.';

/** A Check again that failed: the lines shown are the last ones main gave. */
export const AGAIN_FAILED =
  'The check could not be finished. These are the last answers.';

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
