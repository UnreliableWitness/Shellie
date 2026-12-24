/**
 * The ways of working a brain keeps: a page per way (`wiki/way-<slug>.md`) and Shellie's record of where each was seen
 * (`sources/ways/`, one file per piece of work and computer). How often a way was seen is counted when read, so two
 * computers never write the same file. What writes here commits its own files alone; run it with the brain's git held
 * (`withBrainGit`), which nothing here takes itself.
 */
import fs from 'node:fs/promises';
import { isMap, parseDocument, stringify, type Document } from 'yaml';
import { split } from '../../../shared/projectPages';
import { compareNames } from '../../../shared/text';
import {
  installPart,
  isWayPage,
  isWayPath,
  sightingFile,
  SightingSchema,
  readsAsSteps,
  saysWhen,
  stepsOf,
  stepsText,
  WAY_LIMITS,
  wayLine,
  WAYS_DIR,
  waySlug,
  wayState,
  wayTitle,
  WAY_TYPE,
  type Sighting,
  type WayRow,
  type WayStep,
  type WayWords,
} from '../../../shared/ways';
import type { GitClient } from '../../services/GitClient';
import {
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
  WAY_SET_MESSAGE,
  WAYS_LEARNED_MESSAGE,
} from '../brainCommits';
import { mapAtOnce } from '../fileCache';
import { commitPaths, putBytes, readOrNull } from '../ontology/hooks';
import { splitFrontmatter, str } from '../pages';
import { absPath, relUnder } from '../paths';

export { wayEditOf } from '../projectGuard';

type Git = Pick<GitClient, 'run'>;

const NO_WAY = 'This way of working is no longer in the brain.';
/** Why words cannot be a way's. */
export const TOO_LITTLE =
  'A way of working says when it applies and what to do.';

const setOf = (data: Record<string, unknown>): 'pinned' | 'removed' | null =>
  data.set === 'pinned' || data.set === 'removed' ? data.set : null;

/** Whether the page with this front matter is a way: a brain's own page can have the name of one. */
const isWay = (page: string, data: Record<string, unknown>): boolean =>
  isWayPage({ path: page, type: str(data.type) });

/** `page` as a path a way's page can have; null for any other path (it may come from a window or an agent's answer). */
const wayPath = (page: string): string | null => {
  const rel = relUnder(page, 'wiki');
  return rel !== null && isWayPath(rel) ? rel : null;
};

const readText = async (dir: string, rel: string): Promise<string | null> =>
  (await readOrNull(absPath(dir, rel)))?.toString('utf8') ?? null;

/** The names in a folder of the brain, none when there is no such folder; throws when it cannot be read. */
const namesIn = (dir: string, rel: string): Promise<string[]> =>
  fs.readdir(absPath(dir, rel)).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });

/** The paths named as ways' pages are. */
const wayPaths = async (dir: string): Promise<string[]> =>
  (await namesIn(dir, 'wiki')).map((n) => `wiki/${n}`).filter(isWayPath);

/** The sighting in a file's text; null when it is none this Shellie can read. */
function sightingOf(text: string | null): Sighting | null {
  if (text === null) return null;
  try {
    return SightingSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

/** Where ways were seen, by file name; a file that cannot be read is skipped. */
export async function readSightings(dir: string): Promise<Sighting[]> {
  const names = (await namesIn(dir, WAYS_DIR).catch(() => []))
    .filter((n) => n.endsWith('.json'))
    .sort();
  const read = await mapAtOnce(names, async (n) =>
    sightingOf(await readText(dir, `${WAYS_DIR}${n}`).catch(() => null)),
  );
  return read.filter((s) => s !== null);
}

/** The brain's ways, by path, each with the pieces of work it was seen in; a page that cannot be read is left out. */
export async function readWays(dir: string): Promise<WayRow[]> {
  const [pages, sightings] = await Promise.all([
    wayPaths(dir).catch(() => []),
    readSightings(dir),
  ]);
  // page -> work -> its title: one piece of work on two computers counts once.
  const seen = new Map<string, Map<string, string>>();
  for (const s of sightings)
    for (const page of s.ways) {
      const works = seen.get(page) ?? new Map<string, string>();
      works.set(s.work, s.title);
      seen.set(page, works);
    }
  const rows = await mapAtOnce(pages, async (page): Promise<WayRow | null> => {
    const text = await readText(dir, page).catch(() => null);
    if (text === null) return null;
    const { data, body } = splitFrontmatter(text);
    if (data === null || !isWay(page, data)) return null;
    const works = seen.get(page) ?? new Map<string, string>();
    return {
      page,
      title: str(data.title) ?? page.slice('wiki/'.length, -'.md'.length),
      when: str(data.when) ?? '',
      steps: stepsOf(body),
      ends: wayLine(str(data.ends) ?? '', WAY_LIMITS.ends),
      state: wayState(setOf(data)),
      setByPerson: data.setBy === 'person',
      seenIn: [...works].map(([work, title]) => ({ work, title })),
      loose: !readsAsSteps(body),
    };
  });
  return rows
    .filter((r) => r !== null)
    .sort((a, b) => compareNames(a.page, b.page));
}

/**
 * How a way's page is now, by its path. `gone`: no such page, or no way any more; `unreadable`: it is there, but its file
 * or its top cannot be read now.
 */
export async function wayPageState(
  dir: string,
  page: string,
): Promise<'live' | 'removed' | 'gone' | 'unreadable'> {
  const rel = wayPath(page);
  if (rel === null) return 'gone';
  let text: string | null;
  try {
    text = await readText(dir, rel);
  } catch {
    return 'unreadable';
  }
  if (text === null) return 'gone';
  const { data } = splitFrontmatter(text);
  if (data === null) return 'unreadable';
  if (!isWay(rel, data)) return 'gone';
  return setOf(data) === 'removed' ? 'removed' : 'live';
}

/** The text of a way's page, its title made from its `when`. `setBy: person` says its words are a person's. */
export function wayPageText(w: {
  when: string;
  steps: WayStep[];
  ends: string;
  today: string;
  set?: 'pinned' | 'removed';
  setBy?: 'person';
}): string {
  const when = wayLine(w.when, WAY_LIMITS.when);
  const ends = wayLine(w.ends, WAY_LIMITS.ends);
  const front = {
    title: wayTitle(when),
    summary: when,
    sources: [],
    last_updated: w.today,
    confidence: 'medium',
    type: WAY_TYPE,
    when,
    ...(ends ? { ends } : {}),
    ...(w.set ? { set: w.set } : {}),
    ...(w.setBy ? { setBy: w.setBy } : {}),
  };
  return `---\n${stringify(front, { lineWidth: 0 })}---\n\n${stepsText(w.steps)}\n`;
}

/** Writes the files and commits them alone; when that fails they are put back as they were. */
async function writeAndCommit(
  git: Git,
  dir: string,
  files: ReadonlyMap<string, string>,
  message: string,
): Promise<void> {
  const was = new Map<string, Buffer | null>();
  for (const rel of files.keys())
    was.set(rel, await readOrNull(absPath(dir, rel)));
  try {
    for (const [rel, text] of files)
      await putBytes(absPath(dir, rel), Buffer.from(text, 'utf8'));
    await commitPaths(git, dir, [...files.keys()], message);
  } catch (e) {
    for (const [rel, bytes] of was) await putBytes(absPath(dir, rel), bytes);
    // Nothing of it stays staged either (best effort: the error that is told is the first one).
    await git
      .run(dir, ['--literal-pathspecs', 'reset', '-q', '--', ...files.keys()])
      .catch(() => undefined);
    throw e;
  }
}

/** What one piece of work showed. */
export type LearnedWork = {
  work: string;
  title: string;
  from: Sighting['from'];
  ways: {
    /** The page that says the same, or the `key` of an earlier way of the same call. */
    known: string | null;
    when: string;
    steps: WayStep[];
    ends: string;
    key?: string;
    /** A new way's words are a person's. */
    setBy?: 'person';
  }[];
};
type LearnedHow = {
  install: string;
  today: string;
  at: string;
};

/**
 * Keeps what pieces of work showed: a page for each new way, and per work one sighting naming them and the known ones,
 * all in one commit: WAYS_LEARNED_MESSAGE, or WAY_ADDED_MESSAGE with a new page, which a person let in: a clash with a
 * colleague's page must not lose it. A page that is there is never rewritten. A known way whose page is gone is
 * new when it has steps; one a person removed, or whose page cannot be read, is dropped. An earlier sighting of the same work on this
 * computer is replaced, its ways joined. Per work: the pages its sighting names, and the page of each way (null: it
 * was dropped). Run with the brain's git held.
 */
export async function keepLearnedMany(
  git: Git,
  dir: string,
  o: LearnedHow & { works: LearnedWork[] },
): Promise<{ ways: string[]; pages: (string | null)[] }[]> {
  const written = new Map<string, string>();
  const sightings = new Map<string, Sighting>();
  // Every file name there, a brain's own `Way-of-working.md` included: none is written over.
  const taken = new Set(
    (await namesIn(dir, 'wiki')).map((n) =>
      n.toLowerCase().replace(/\.md$/, ''),
    ),
  );
  const byKey = new Map<string, string | null>();
  const pageOf = async (w: LearnedWork['ways'][number]) => {
    const earlier = w.known === null ? undefined : byKey.get(w.known);
    if (earlier !== undefined) return earlier;
    const known = w.known === null ? null : wayPath(w.known);
    const text = known === null ? null : await readText(dir, known);
    if (known !== null && text !== null) {
      const { data } = splitFrontmatter(text);
      if (data === null) return null;
      // The brain's own page has the name now: the way's is gone.
      if (isWay(known, data)) return setOf(data) !== 'removed' ? known : null;
    }
    // Only seen again, and there is nothing left to have seen.
    if (!w.steps.length) return null;
    const slug = waySlug(wayTitle(w.when), taken);
    taken.add(slug);
    const page = `wiki/${slug}.md`;
    written.set(page, wayPageText({ ...w, today: o.today }));
    return page;
  };
  const out: { ways: string[]; pages: (string | null)[] }[] = [];
  for (const { work, title, from, ways: learned } of o.works) {
    const pages: (string | null)[] = [];
    for (const w of learned) {
      const page = await pageOf(w);
      if (w.key !== undefined) byKey.set(w.key, page);
      pages.push(page);
    }
    const file = sightingFile(work, o.install);
    const before =
      (sightings.get(file) ?? sightingOf(await readText(dir, file)))?.ways ??
      [];
    const kept = pages.filter((p) => p !== null);
    const ways = kept.length ? [...new Set([...before, ...kept])] : before;
    if (kept.length)
      sightings.set(file, {
        format: 1,
        work,
        title,
        at: o.at,
        install: installPart(o.install),
        from,
        ways,
      });
    out.push({ ways, pages });
  }
  if (!sightings.size) return out;
  // The sightings first: when Shellie is closed halfway, they tell which new pages were its own (`putBackWays`).
  const files = new Map([
    ...[...sightings].map(
      ([file, s]) => [file, `${JSON.stringify(s, null, 2)}\n`] as const,
    ),
    ...written,
  ]);
  await writeAndCommit(
    git,
    dir,
    files,
    written.size ? WAY_ADDED_MESSAGE : WAYS_LEARNED_MESSAGE,
  );
  return out;
}

/** `keepLearnedMany` for one piece of work; returns the pages its sighting names (none: nothing was kept). */
export async function keepLearned(
  git: Git,
  dir: string,
  { work, title, from, ways, ...how }: LearnedHow & LearnedWork,
): Promise<string[]> {
  const [kept] = await keepLearnedMany(git, dir, {
    ...how,
    works: [{ work, title, from, ways }],
  });
  return kept.ways;
}

/** Changes a way's page (its front matter, and its text when `change` returns one) and commits it alone. */
async function changeWay(
  git: Git,
  dir: string,
  page: string,
  message: string,
  change: (front: Document) => string | void,
): Promise<void> {
  const rel = wayPath(page);
  const text = rel === null ? null : await readText(dir, rel);
  const data = text === null ? null : splitFrontmatter(text).data;
  // One whose top cannot be read is told apart below.
  if (rel === null || text === null || (data && !isWay(rel, data)))
    throw new Error(NO_WAY);
  const parts = split(text);
  const front = parts && parseDocument(parts.front);
  if (!front || front.errors.length || !isMap(front.contents))
    throw new Error(`The top of ${rel} cannot be read; correct it by hand.`);
  const body = change(front) ?? parts.body;
  await writeAndCommit(
    git,
    dir,
    new Map([
      [rel, `---\n${front.toString({ lineWidth: 0 })}---\n\n${body.trim()}\n`],
    ]),
    message,
  );
}

/** A person pins or removes a way, or takes that back (null). Run with the brain's git held. */
export const setWay = (
  git: Git,
  dir: string,
  page: string,
  set: 'pinned' | 'removed' | null,
): Promise<void> =>
  changeWay(git, dir, page, WAY_SET_MESSAGE, (front) => {
    if (set === null) front.delete('set');
    else front.set('set', set);
  });

/** A person changes a way's words, which Shellie never rewrites after. Run with the brain's git held. */
export async function saveWay(
  git: Git,
  dir: string,
  page: string,
  w: WayWords,
  today: string,
): Promise<void> {
  const when = wayLine(w.when, WAY_LIMITS.when);
  const ends = wayLine(w.ends, WAY_LIMITS.ends);
  const steps = stepsText(w.steps);
  if (!saysWhen(when) || !steps) throw new Error(TOO_LITTLE);
  await changeWay(git, dir, page, WAY_CHANGED_MESSAGE, (front) => {
    front.set('title', wayTitle(when));
    front.set('when', when);
    front.set('summary', when);
    if (ends) front.set('ends', ends);
    else front.delete('ends');
    front.set('last_updated', today);
    front.set('setBy', 'person');
    return steps;
  });
}
