/** Lessons as the brain has them (`wiki/lesson-<day>-<topic>.md`): what is there, and one more that a person let in. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { stringify } from 'yaml';
import { cleanLesson, type LessonWords } from '../../../shared/lessons';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import { slugify } from '../../../shared/text';
import { writeLogLine } from '../context';
import { readPages } from '../pages';
import { absPath } from '../paths';
import { pageIdentities, pagesOf, readShelliePages } from '../project/pages';
import { findSecrets } from '../../secrets/findSecrets';
import { withBrainLock } from '../state';

export const LESSON_BUSY =
  'The brain is busy with a job. Try again in a moment.';
export const LESSON_EMPTY = 'It needs a title and what to remember.';

const isLesson = (rel: string) => /^wiki\/lesson-[^/]+\.md$/.test(rel);

/** What a read of this work's sessions is told of the brain: its lessons' titles, and the pages of the repositories. */
export async function lessonsAsk(
  dir: string,
  repos: readonly { name: string; remoteUrl: string | null }[],
): Promise<{
  known: string[];
  repositories: { name: string; page: string }[];
}> {
  const [pages, own] = await Promise.all([
    readPages(dir),
    readShelliePages(dir),
  ]);
  const taken = pageIdentities(own.repositories);
  return {
    known: pages.flatMap((p) => (isLesson(p.path) && p.title ? [p.title] : [])),
    repositories: repos.flatMap(({ name, remoteUrl }) => {
      const identity = remoteUrl ? remoteIdentity(remoteUrl) : null;
      return identity
        ? pagesOf(identity, taken).map((page) => ({ name, page }))
        : [];
    }),
  };
}

/** The head of a page a person let in. Written by YAML: nothing in a title or a summary can add a key to it. */
export function frontMatter(o: {
  title: string;
  summary: string;
  today: string;
  confidence: 'high' | 'medium';
  repository?: string | null;
}): string {
  const front = {
    title: o.title,
    summary: o.summary,
    sources: [],
    last_updated: o.today,
    confidence: o.confidence,
    ...(o.repository ? { livesInRepository: [o.repository] } : {}),
  };
  return `---\n${stringify(front, { lineWidth: 0 })}---`;
}

/** Throws when a text seems to hold a secret: a brain is read by everyone who has it. */
export function refuseSecret(text: string): void {
  const secret = findSecrets(text)[0];
  if (secret)
    throw new Error(
      `This seems to hold a secret (${secret.kind}). Take it out first.`,
    );
}

/** A lesson's page. */
export function lessonPageText(
  w: LessonWords,
  o: { today: string; repository: string | null; from: string },
): string {
  const part = (name: string, text: string) =>
    text ? ['', `## ${name}`, '', text] : [];
  return [
    frontMatter({
      title: w.title,
      summary: w.rule,
      today: o.today,
      confidence: 'medium',
      repository: o.repository,
    }),
    '',
    `# ${w.title}`,
    '',
    w.rule,
    ...part('What happened', w.happened),
    ...part('Cause', w.cause),
    ...part('Fix', w.fix),
    '',
    `Found out while working on: ${o.from}`,
    '',
  ].join('\n');
}

/**
 * The first of `<name>-<topic>`, `…-2`, … that is not there; `name` is such as `lesson-<day>`. With `text` also one
 * that holds exactly that.
 */
export async function freePage(
  dir: string,
  name: string,
  title: string,
  text?: string,
): Promise<string> {
  const topic = slugify(title).slice(0, 60).replace(/-+$/, '') || 'work';
  for (let n = 1; ; n++) {
    const rel = `wiki/${name}-${topic}${n > 1 ? `-${n}` : ''}.md`;
    const there = await fs.access(absPath(dir, rel)).then(
      () => true,
      () => false,
    );
    if (!there) return rel;
    if (text !== undefined) {
      const now = await fs
        .readFile(absPath(dir, rel), 'utf8')
        .catch(() => null);
      if (now === text) return rel;
    }
  }
}

/**
 * Puts a lesson a person said yes to in the brain, in a commit of its own, and returns its page. `commit` commits what
 * changed in the folder, and with `outside` what was changed by hand before. A failure leaves no page.
 */
export function keepLesson(
  dir: string,
  words: LessonWords,
  o: {
    today: string;
    at: string;
    from: string;
    repository: string | null;
    commit: (what: 'outside' | 'lesson') => Promise<void>;
  },
): Promise<string> {
  return withBrainLock(
    dir,
    async () => {
      const w = cleanLesson(words);
      if (!w) throw new Error(LESSON_EMPTY);
      const text = lessonPageText(w, o);
      refuseSecret(text);
      await o.commit('outside');
      const page = await freePage(dir, `lesson-${o.today}`, w.title);
      const file = absPath(dir, page);
      const log = path.join(dir, 'log.md');
      const logWas = await fs.readFile(log).catch(() => null);
      try {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, text, { encoding: 'utf8', flag: 'wx' });
        await writeLogLine(dir, `- ${o.at} dream → pages: ${page}`);
        await o.commit('lesson');
      } catch (e) {
        await fs.rm(file, { force: true });
        if (logWas) await fs.writeFile(log, logWas);
        throw e;
      }
      return page;
    },
    {
      busy: () => {
        throw new Error(LESSON_BUSY);
      },
    },
  );
}
