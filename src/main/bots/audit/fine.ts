import { DECISION_KEPT_MESSAGE } from '../../brain/brainCommits';
import {
  frontMatter,
  freePage,
  refuseSecret,
} from '../../brain/lessons/lessonPages';
import { GitError } from '../../services/GitClient';
import { commitMade, type BrainWriter } from '../pages';

const NOT_WRITTEN =
  'The page could not be written in the brain, so the finding is still open. Try again.';

/**
 * Logs that an answer to a finding could not be kept, with the code of the cause (`EACCES`, `git 128`) and no more of
 * it: a message or a path can name the finding, and what the app logs as an error is reported.
 */
export function logNotKept(what: string, e: unknown): void {
  const codeOf = (x: unknown) => (x as NodeJS.ErrnoException | null)?.code;
  // Git that did not start at all, and an audit that cannot be read, have the code in their cause.
  const code =
    e instanceof GitError && e.code !== null
      ? `git ${e.code}`
      : (codeOf(e) ?? codeOf((e as Error | null)?.cause));
  console.error(`[bots] ${what}: ${code ?? 'no code'}`);
}

/**
 * Writes what a person said of a finding as a decision in the brain, in a commit of its own, and returns its page. It
 * holds the title and the text they pressed on and nothing else. A page that says exactly this already is that page:
 * an answer that could not be saved is given again. A text with a secret is refused.
 */
export async function keepDecision(
  d: BrainWriter,
  brainDir: string,
  o: { title: string; text: string; today: string },
): Promise<string> {
  const head = frontMatter({
    title: o.title,
    summary: o.title,
    today: o.today,
    confidence: 'high',
  });
  const text = [head, '', `# ${o.title}`, '', o.text.trim(), ''].join('\n');
  refuseSecret(text);
  try {
    return await commitMade(d, brainDir, async () => {
      const name = `decision-${o.today}`;
      const rel = await freePage(brainDir, name, o.title, text);
      return {
        change: { files: [{ rel, text }], message: DECISION_KEPT_MESSAGE },
        result: rel,
      };
    });
  } catch (e) {
    logNotKept('a decision was not written in the brain', e);
    // Without the cause: git and the disk name the page, and that names the finding.
    throw new Error(NOT_WRITTEN);
  }
}
