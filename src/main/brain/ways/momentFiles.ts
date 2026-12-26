/**
 * The files beside a task's brief that hold the ways of each moment of the work. The brief names them in a line each, so
 * it stays short however many ways a brain has.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { plural } from '../../../shared/text';
import {
  momentOf,
  WAY_MOMENTS,
  type GivenSteps,
  type WayMoment,
} from '../../../shared/ways';
import type { WorkTurn } from '../../sessions/workDigest';
import { momentText, type MomentWays } from './offer';

/** The folder of the files, beside `task.md`. */
const FOLDER = 'ways';
const fileOf = (moment: WayMoment): string => `${moment}.md`;

/** The files as a path from a worktree has them, with forward slashes. */
export const MOMENT_FILES: readonly string[] = WAY_MOMENTS.map(
  (m) => `.shellie/${FOLDER}/${fileOf(m)}`,
);

const COME_TO: Record<WayMoment, string> = {
  cause: 'Before you look for the cause',
  call: 'Before you call another system',
  code: 'Before you write code',
  tests: 'Before you write tests',
  review: 'Before you ask for a review',
};

const HOW =
  'How this team does it, one file per moment of the work. Open a file when you come to its moment, before you begin on it; leave out a moment this work does not have. What a file calls a rule binds you; the rest are ideas you may beat.';

/** What a file holds, as `1 rule, 2 ideas`. */
const holds = (ways: MomentWays['ways']): string => {
  const rules = ways.filter((w) => w.as === 'rule').length;
  const ideas = ways.length - rules;
  return [
    ...(rules ? [plural(rules, 'rule')] : []),
    ...(ideas ? [plural(ideas, 'idea')] : []),
  ].join(', ');
};

/**
 * Writes the files beside `taskMdPath`, in place of those of an earlier setup, and gives what the brief says of them; ''
 * when there are none. `prefix`: before the pages of the ways that are only named. One that cannot be written is not
 * named, and `written` leaves its ways out.
 */
export async function placeMoments(
  taskMdPath: string,
  moments: readonly MomentWays[],
  prefix: string,
): Promise<{ text: string; written: MomentWays[] }> {
  const dir = path.join(path.dirname(taskMdPath), FOLDER);
  // Only Shellie's own: anything else in there is not its to take away.
  await Promise.all(
    WAY_MOMENTS.map((m) =>
      fs.rm(path.join(dir, fileOf(m)), { force: true }).catch(() => undefined),
    ),
  );
  if (!moments.length) return { text: '', written: [] };
  const written: MomentWays[] = [];
  for (const m of moments) {
    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        path.join(dir, fileOf(m.moment)),
        `# ${COME_TO[m.moment]}\n\n${momentText(m.ways, prefix)}`,
        'utf8',
      );
      written.push(m);
    } catch (e) {
      console.error('[brain] the ways of a moment were not written', e);
    }
  }
  if (!written.length) return { text: '', written };
  const lines = written.map(
    (m) =>
      `- ${COME_TO[m.moment]}: \`${path.join(dir, fileOf(m.moment))}\` (${holds(m.ways)})`,
  );
  return {
    text: `### Ways of working by moment\n\n${HOW}\n\n${lines.join('\n')}\n`,
    written,
  };
}

const NAMED = new RegExp(
  `\\.shellie[\\\\/]+${FOLDER}(?:[\\\\/]+(${WAY_MOMENTS.join('|')})\\.md\\b|[\\\\/]+\\*)`,
  'g',
);

/** The moments whose file a line of what ran names; all of them for a command on the whole folder. */
export const momentsNamed = (text: string): WayMoment[] =>
  [...text.matchAll(NAMED)].flatMap(([, name]) =>
    name === undefined ? WAY_MOMENTS : (momentOf(name) ?? []),
  );

/** The given ways that the sessions saw: those of the brief, and those of a moment only when its file was opened. */
export function givenSeen(
  given: readonly GivenSteps[],
  turns: readonly (readonly WorkTurn[])[],
): GivenSteps[] {
  if (!given.some((w) => w.moment)) return [...given];
  const opened = new Set<string>(
    turns.flat().flatMap((t) => (t.who === 'Ran' ? momentsNamed(t.text) : [])),
  );
  return given.filter((w) => !w.moment || opened.has(w.moment));
}
