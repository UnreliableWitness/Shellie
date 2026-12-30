/**
 * The ways of working a brain keeps: a page per way (`wiki/way-<slug>.md`) and Shellie's record of where each was seen
 * (`sources/ways/`) and of the work each was followed in (`sources/way-uses/`), one file per piece of work and computer.
 * How often a way was seen and how its work ended is counted when read, so two computers never write the same file. What writes here commits its own files alone; run it with the brain's git held
 * (`withBrainGit`), which nothing here takes itself.
 */
import fs from 'node:fs/promises';
import { isMap, parseDocument, stringify, type Document } from 'yaml';
import type { ZodType } from 'zod';
import { split } from '../../../shared/projectPages';
import { compareNames } from '../../../shared/text';
import {
  exampleOf,
  canFold,
  installPart,
  isWayPage,
  isWayPath,
  joinUsed,
  momentOf,
  onePerWork,
  prepareUses,
  sightingFile,
  SightingSchema,
  readsAsSteps,
  saysWhen,
  stepsOf,
  stepsText,
  useFile,
  WAY_LIMITS,
  WAY_USES_DIR,
  wayFigures,
  wayLine,
  WAYS_DIR,
  wayRecord,
  waySlug,
  wayState,
  wayTitle,
  WAY_TYPE,
  WayUseSchema,
  type Sighting,
  type WayEnd,
  type WayPageRow,
  type WayRow,
  type WayStep,
  type WayUse,
  type WayMoment,
  type WayWords,
  type WorkFigures,
} from '../../../shared/ways';
import { errorMessage } from '../../../shared/errors';
import type { GitClient } from '../../services/GitClient';
import {
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
  WAY_SET_MESSAGE,
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
} from '../brainCommits';
import { fileCache, mapAtOnce } from '../fileCache';
import { commitPaths, putBytes, readOrNull } from '../ontology/hooks';
import { splitFrontmatter, str } from '../pages';
import { absPath, relUnder } from '../paths';
import { keepCosts, readCosts, type WorkCost } from './costs';

export { wayEditOf } from '../projectGuard';

type Git = Pick<GitClient, 'run'>;

const NO_WAY = 'This way of working is no longer in the brain.';
const NO_FILE =
  'An example is a file of the repository, by its path in it, such as src/orders.test.ts.';
/** Why words cannot be a way's. */
export const TOO_LITTLE =
  'A way of working says when it applies and what to do.';

const setOf = (data: Record<string, unknown>): 'pinned' | 'removed' | null =>
  data.set === 'pinned' || data.set === 'removed' ? data.set : null;

/** Whether the page with this front matter is a way: a brain's own page can have the name of one. */
const isWay = (page: string, data: Record<string, unknown>): boolean =>
  isWayPage({ path: page, type: str(data.type) });

/** The page a removed way was merged into, as its front matter says; on any other page an `into` is a leftover. */
const intoOf = (data: Record<string, unknown>): string | null =>
  setOf(data) === 'removed' ? wayPath(str(data.into) ?? '') : null;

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

/** Reads a record from a file's text; null when it is none this Shellie can read. */
const recordOf =
  <T>(schema: ZodType<T>) =>
  (text: string | null): T | null => {
    if (text === null) return null;
    try {
      return schema.safeParse(JSON.parse(text)).data ?? null;
    } catch {
      return null;
    }
  };
const sightingOf = recordOf(SightingSchema);
/** The use in a file's text; null when it is none this Shellie can read. */
export const useOf = recordOf(WayUseSchema);

type Front = Record<string, unknown>;

/** What was last read of each way's page and record, by its file. Shared by all who read them: never changed. */
const keptPages = fileCache<{ data: Front; body: string } | null>();
const keptSightings = fileCache<Sighting | null>();
const keptUses = fileCache<WayUse | null>();

/** The records in a folder with their paths, by file name; a file that cannot be read is skipped. */
async function readRecords<T>(
  dir: string,
  folder: string,
  kept: ReturnType<typeof fileCache<T | null>>,
  of: (text: string) => T | null,
): Promise<[file: string, record: T][]> {
  const names = (await namesIn(dir, folder).catch(() => []))
    .filter((n) => n.endsWith('.json'))
    .sort();
  const read = await mapAtOnce(names, async (n): Promise<[string, T][]> => {
    const file = `${folder}${n}`;
    const record = await kept.read(absPath(dir, file), of).catch(() => null);
    return record === null ? [] : [[file, record]];
  });
  return read.flat();
}

/** Where ways were seen, by file name; a file that cannot be read is skipped. */
export const readSightings = async (dir: string): Promise<Sighting[]> =>
  (await readRecords(dir, WAYS_DIR, keptSightings, sightingOf)).map(
    ([, s]) => s,
  );

/** The use with what the work cost, when this computer knows; else as its file says, from before that was kept apart. */
const withCost = (use: WayUse, cost: WorkCost | undefined): WayUse =>
  cost ? { ...use, cost } : use;

/** The uses as each computer kept them, with their files, and with what this computer knows of their cost. */
async function readUseFiles(
  dir: string,
): Promise<[file: string, use: WayUse][]> {
  const [uses, costs] = await Promise.all([
    readRecords(dir, WAY_USES_DIR, keptUses, useOf),
    readCosts(dir),
  ]);
  return uses.map(([file, u]) => [file, withCost(u, costs.get(file))]);
}

/** The work ways were followed in, each piece once (`onePerWork`); a file that cannot be read is skipped. */
export const readUses = async (dir: string): Promise<readonly WayUse[]> =>
  onePerWork((await readUseFiles(dir)).map(([, u]) => u));

/** The use one computer kept of a piece of work; null when there is none, or none this Shellie can read. */
export const readUse = async (
  dir: string,
  work: string,
  install: string,
): Promise<WayUse | null> => {
  const file = useFile(work, install);
  const use = useOf(await readText(dir, file));
  return use && withCost(use, (await readCosts(dir)).get(file));
};

/** As `readUse`, but tells a use that is not there from one that cannot be read now, as when the brain's folder is away. */
export async function findUse(
  dir: string,
  work: string,
  install: string,
): Promise<WayUse | 'gone' | 'unreadable'> {
  const text = await readText(dir, useFile(work, install));
  if (text !== null) return useOf(text) ?? 'unreadable';
  return (await isThere(dir)) ? 'gone' : 'unreadable';
}

/** Whether the brain's folder is there; throws when that cannot be told. */
const isThere = (dir: string): Promise<boolean> =>
  fs.stat(dir).then(
    () => true,
    (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return false;
      throw e;
    },
  );

/** The files of all uses in the brain (`useFile`), by a look at the folder alone; `unreadable` when the brain is away. */
export async function useFiles(
  dir: string,
): Promise<ReadonlySet<string> | 'unreadable'> {
  const names = await namesIn(dir, WAY_USES_DIR);
  if (!names.length && !(await isThere(dir))) return 'unreadable';
  return new Set(names.map((n) => `${WAY_USES_DIR}${n}`));
}

/**
 * The live way each merged page counts for. A page merged into one that was itself merged away goes on once more, no
 * further; one that ends nowhere, or goes round, counts for nobody and is not in it.
 */
function mergedInto(
  pages: readonly { page: string; data: Front }[],
): Map<string, string> {
  const ways = new Map(pages.map((w) => [w.page, w.data]));
  const isLive = (page: string) => {
    const data = ways.get(page);
    return data !== undefined && setOf(data) !== 'removed';
  };
  const out = new Map<string, string>();
  for (const [page, data] of ways) {
    const first = intoOf(data);
    if (first === null) continue;
    const target = isLive(first) ? first : intoOf(ways.get(first) ?? {});
    if (target !== null && isLive(target)) out.set(page, target);
  }
  return out;
}

type WayPage = { page: string; data: Front; body: string };

/** The pages that are ways, by path; one that cannot be read is left out. */
async function readPages(dir: string): Promise<WayPage[]> {
  const pages = await wayPaths(dir).catch(() => []);
  const read = await mapAtOnce(pages, async (page) => {
    const way = await keptPages
      .read(absPath(dir, page), (text) => {
        const { data, body } = splitFrontmatter(text);
        return data !== null && isWay(page, data) ? { data, body } : null;
      })
      .catch(() => null);
    return way && { page, ...way };
  });
  return read
    .filter((r) => r !== null)
    .sort((a, b) => compareNames(a.page, b.page));
}

/**
 * Asks for the live way a merged page counts for (`WayRow.into`); null for any other page. The pages are read once, at
 * the first question: make one for each pass that writes nothing in between.
 */
export function liveIntoOf(
  dir: string,
): (page: string) => Promise<string | null> {
  let into: Promise<Map<string, string>> | undefined;
  return async (page) =>
    (await (into ??= readPages(dir).then(mergedInto))).get(
      wayPath(page) ?? '',
    ) ?? null;
}

/** How many live ways the brain has, from their pages alone. */
export const countLive = async (dir: string): Promise<number> =>
  (await readPages(dir)).filter((w) => setOf(w.data) !== 'removed').length;

/** The moment a page says it is for; one it cannot be is none. */
const momentIn = (data: Front): Pick<WayPageRow, 'moment'> => {
  const moment = momentOf(data.at);
  return moment ? { moment } : {};
};

/** The file a page gives as a good example; one that cannot be a file of a repository is none. */
const exampleAt = (data: Front): Pick<WayPageRow, 'example'> => {
  const example = exampleOf(data.example);
  return example ? { example } : {};
};

/** What the page of each of these ways says, those a person removed or merged included. */
function pageRows(pages: readonly WayPage[]): WayPageRow[] {
  const into = mergedInto(pages);
  const merged = new Map<string, string[]>();
  for (const { page } of pages) {
    const target = into.get(page);
    if (target !== undefined)
      merged.set(target, [...(merged.get(target) ?? []), page]);
  }
  return pages.map(({ page, data, body }) => ({
    page,
    title: str(data.title) ?? page.slice('wiki/'.length, -'.md'.length),
    when: str(data.when) ?? '',
    steps: stepsOf(body),
    ends: wayLine(str(data.ends) ?? '', WAY_LIMITS.ends),
    state: setOf(data),
    changed: str(data.changed),
    setByPerson: data.setBy === 'person',
    into: into.get(page) ?? null,
    ...(intoOf(data) !== null && !into.has(page) ? { intoGone: true } : {}),
    merged: merged.get(page) ?? [],
    loose: !readsAsSteps(body),
    ...momentIn(data),
    ...exampleAt(data),
  }));
}

/**
 * The brain's ways by path, from their pages alone: for who does not ask how their work went, as every record is a file
 * to open.
 */
export const readWayPages = async (dir: string): Promise<WayPageRow[]> =>
  pageRows(await readPages(dir));

/** What a brain keeps of its ways, as read at one time; what cannot be read is left out. */
export type WayFiles = {
  pages: readonly WayPage[];
  sightings: Sighting[];
  /** As each computer kept them, with their files, by file name. */
  uses: readonly [file: string, use: WayUse][];
};

/** `seen` false leaves the sightings out, unread: they only tell where a way was seen (`WayRow.seenIn`). */
export async function readWayFiles(
  dir: string,
  { seen = true }: { seen?: boolean } = {},
): Promise<WayFiles> {
  const [pages, sightings, uses] = await Promise.all([
    readPages(dir),
    seen ? readSightings(dir) : [],
    readUseFiles(dir),
  ]);
  return { pages, sightings, uses };
}

/** The files as they are once this use is written, in place of what its file held. */
export function withUse(files: WayFiles, use: WayUse): WayFiles {
  const file = useFile(use.work, use.install);
  const uses = new Map(files.uses).set(file, use);
  return {
    ...files,
    uses: [...uses].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  };
}

/**
 * The ways in these files, by path, each with the pieces of work it was seen in and its record, those of the pages
 * merged into it included. What its work cost counts as of `now`. With them the uses, each piece of work once.
 * `named`: only the ways that are one of these pages, or that one was merged into.
 */
export function waysOf(
  { pages, sightings, uses }: WayFiles,
  now: Date,
  named?: ReadonlySet<string>,
): { ways: WayRow[]; uses: readonly WayUse[] } {
  const prepared = prepareUses(
    uses.map(([, u]) => u),
    now,
  );
  const rows = pageRows(pages);
  const into = new Map(
    rows.flatMap((w) => (w.into === null ? [] : [[w.page, w.into] as const])),
  );
  // page -> work -> its title: one piece of work on two computers, or seen in two ways that are one now, counts once.
  const seen = new Map<string, Map<string, string>>();
  for (const s of sightings)
    for (const page of [
      ...s.ways,
      ...s.ways.flatMap((p) => into.get(p) ?? []),
    ]) {
      const works = seen.get(page) ?? new Map<string, string>();
      works.set(s.work, s.title);
      seen.set(page, works);
    }
  const ways = rows.flatMap((w): WayRow[] => {
    const { page, steps, changed, merged } = w;
    const all = [page, ...merged];
    if (named && !all.some((p) => named.has(p))) return [];
    const works = seen.get(page) ?? new Map<string, string>();
    const figures = wayFigures(page, merged, prepared, changed);
    const mine = prepared.followed(all);
    return [
      {
        ...w,
        state: wayState(w.state, mine, page, changed, merged, figures),
        record: wayRecord(page, steps.length, mine, changed, merged),
        figures,
        seenIn: [...works].map(([work, title]) => ({ work, title })),
      },
    ];
  });
  return { ways, uses: prepared.once };
}

/** The brain's ways as `waysOf` gives them, with the uses and the sightings that were read for it. */
export async function readWaysAndRecords(
  dir: string,
  now: Date = new Date(),
): Promise<{
  ways: WayRow[];
  uses: readonly WayUse[];
  sightings: Sighting[];
}> {
  const files = await readWayFiles(dir);
  return { ...waysOf(files, now), sightings: files.sightings };
}

/** The ways of `readWaysAndRecords` alone; with `seen` false their `seenIn` is empty (`readWayFiles`). */
export const readWays = async (
  dir: string,
  now: Date = new Date(),
  o?: { seen?: boolean },
): Promise<WayRow[]> => waysOf(await readWayFiles(dir, o), now).ways;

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
  moment?: WayMoment | null;
  example?: string | null;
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
    ...(w.moment ? { at: w.moment } : {}),
    ...(exampleOf(w.example) ? { example: exampleOf(w.example) } : {}),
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
    /** Of a new way. */
    moment?: WayMoment | null;
    example?: string | null;
    /** A new way's words are a person's. */
    setBy?: 'person';
    /** A new way is a rule on this project from the start. */
    set?: 'pinned';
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
 * new when it has steps; one merged into another counts for that one; one a person removed, or whose page cannot be
 * read, is dropped. An earlier sighting of the same work on this computer is replaced, its ways joined. Per work: the
 * pages its sighting names, and the page of each way (null: it was dropped). What a review showed is a sighting of its own (`sightingFile`). Run with the brain's git held.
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
  const intoOfMerged = liveIntoOf(dir);
  const pageOf = async (w: LearnedWork['ways'][number]) => {
    const earlier = w.known === null ? undefined : byKey.get(w.known);
    if (earlier !== undefined) return earlier;
    const known = w.known === null ? null : wayPath(w.known);
    const text = known === null ? null : await readText(dir, known);
    if (known !== null && text !== null) {
      const { data } = splitFrontmatter(text);
      if (data === null) return null;
      // The brain's own page has the name now: the way's is gone.
      if (isWay(known, data))
        return setOf(data) === 'removed' ? intoOfMerged(known) : known;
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
    const file = sightingFile(work, o.install, from);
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

/**
 * Writes a use in a commit of its own; false when its file says the same. What the work cost is no part of that: it is
 * kept on this computer (`costs.ts`), and the use does not wait for it.
 */
async function putUse(
  git: Git,
  dir: string,
  { cost, ...use }: WayUse,
): Promise<boolean> {
  const file = useFile(use.work, use.install);
  if (cost)
    await keepCosts(dir, new Map([[file, cost]])).catch((e: unknown) =>
      console.error('[brain] what work cost was not kept', errorMessage(e)),
    );
  const text = (u: WayUse) => `${JSON.stringify(u, null, 2)}\n`;
  const next = text({ ...use, install: installPart(use.install) });
  const now = useOf(await readText(dir, file));
  if (now && text(now) === next) return false;
  await writeAndCommit(git, dir, new Map([[file, next]]), WAYS_USED_MESSAGE);
  return true;
}

/**
 * Takes what work cost out of the records that say it, of every computer: a Shellie from before 2026-12-30 wrote it
 * there. It is kept on this computer first; when that fails this throws and the records stay as they are. The brain's
 * history still has it. False when no record says it. Run with the brain's git held.
 */
export async function cleanCosts(git: Git, dir: string): Promise<boolean> {
  const told = (await readRecords(dir, WAY_USES_DIR, keptUses, useOf)).filter(
    ([, u]) => u.cost !== undefined,
  );
  if (!told.length) return false;
  const next = new Map<string, string>();
  for (const [file] of told) {
    const text = await readText(dir, file);
    if (text === null) continue;
    // As it stands and not as this Shellie knows it: a newer one may have written more.
    const { cost: _, ...rest } = JSON.parse(text) as Record<string, unknown>;
    next.set(file, `${JSON.stringify(rest, null, 2)}\n`);
  }
  const known = await readCosts(dir);
  await keepCosts(
    dir,
    new Map(
      told.flatMap(([file, { cost }]) =>
        cost && !known.has(file) ? [[file, cost] as const] : [],
      ),
    ),
  );
  await writeAndCommit(git, dir, next, WAYS_USED_MESSAGE);
  return true;
}

/**
 * Keeps in which work ways were given or followed, in place of what this computer kept for that work before. A use
 * that has its end is never changed: what is followed after did not earn that end. What a bot followed is joined with
 * what a person did in the same work, and stays a bot's: it began it. One that says what was given is joined with the
 * one before too: a look back that saw nothing followed does not undo what an earlier one saw. A use that followed
 * nothing is kept only when it says what was given, or how a bot's work ended: that is its record. False when nothing was written. Run with the brain's git held.
 */
export async function keepUse(
  git: Git,
  dir: string,
  use: WayUse,
): Promise<boolean> {
  const now = WayUseSchema.parse(use);
  const isRecord = now.by === 'bot' && now.end !== null;
  if (!now.ways.length && !now.given?.length && !isRecord) return false;
  const had = await readUse(dir, now.work, now.install);
  if (!had) return putUse(git, dir, now);
  if (had.end !== null) return false;
  const isBots = had.by === 'bot' || now.by === 'bot';
  if (!isBots && !now.given && !had.given) return putUse(git, dir, now);
  const given = [...new Set([...(had.given ?? []), ...(now.given ?? [])])];
  return putUse(git, dir, {
    ...now,
    by: isBots ? 'bot' : now.by,
    ways: joinUsed(had.ways, now.ways),
    ...(given.length ? { given } : {}),
    // One from before that was kept followed ways, so it was looked at.
    ...(had.looked || (now.given && had.ways.length) ? { looked: true } : {}),
  });
}

/**
 * Writes how the work ended into the use this computer kept of it, and keeps what it cost here. An end is final: false when it has
 * one, or when there is no use. Run with the brain's git held.
 */
export async function endUse(
  git: Git,
  dir: string,
  work: string,
  install: string,
  end: WayEnd,
  at: string,
  figures?: WorkFigures,
): Promise<boolean> {
  const use = await readUse(dir, work, install);
  if (!use || use.end !== null) return false;
  return putUse(git, dir, {
    ...use,
    ...figures,
    work,
    install,
    end,
    endAt: at,
  });
}

/** The top of a page's text, to be changed, and what is under it; null when it cannot be read. */
function openPage(text: string): { front: Document; body: string } | null {
  const parts = split(text);
  const front = parts && parseDocument(parts.front);
  return front && !front.errors.length && isMap(front.contents)
    ? { front, body: parts.body }
    : null;
}
const pageText = (front: Document, body: string): string =>
  `---\n${front.toString({ lineWidth: 0 })}---\n\n${body.trim()}\n`;

/** Changes a way's page (its front matter, and its text when `change` returns one) and commits it alone. */
async function changeWay(
  git: Git,
  dir: string,
  page: string,
  message: string,
  change: (front: Document, body: string) => string | void,
): Promise<void> {
  const rel = wayPath(page);
  const text = rel === null ? null : await readText(dir, rel);
  const data = text === null ? null : splitFrontmatter(text).data;
  // One whose top cannot be read is told apart below.
  if (rel === null || text === null || (data && !isWay(rel, data)))
    throw new Error(NO_WAY);
  const open = openPage(text);
  if (!open)
    throw new Error(`The top of ${rel} cannot be read; correct it by hand.`);
  const body = change(open.front, open.body) ?? open.body;
  await writeAndCommit(
    git,
    dir,
    new Map([[rel, pageText(open.front, body)]]),
    message,
  );
}

/**
 * A person pins or removes a way, or takes that back (null): then a merged one is a way of its own again. Run with the
 * brain's git held.
 */
export const setWay = (
  git: Git,
  dir: string,
  page: string,
  set: 'pinned' | 'removed' | null,
): Promise<void> =>
  changeWay(git, dir, page, WAY_SET_MESSAGE, (front) => {
    // Removed once more, a merged page stays merged.
    if (set !== 'removed' || front.get('set') !== 'removed')
      front.delete('into');
    if (set === null) front.delete('set');
    else front.set('set', set);
  });

/**
 * Makes the page of a way of Shellie's own, a rule from the start. False, and nothing written, when a file has its name:
 * whatever a person made of it stays. Run with the brain's git held.
 */
export async function addRule(
  git: Git,
  dir: string,
  page: string,
  w: WayWords & { today: string },
): Promise<boolean> {
  if ((await readText(dir, page)) !== null) return false;
  await writeAndCommit(
    git,
    dir,
    new Map([[page, wayPageText({ ...w, set: 'pinned' })]]),
    WAY_ADDED_MESSAGE,
  );
  return true;
}

/**
 * A person changes a way's words, or takes a proposed change: Shellie never rewrites them after, and bad ends of work
 * done before `at` no longer make the way doubtful. `agents`: the words are an agent's own, which the person let in as
 * they were, so they are not a person's (`setBy`). When only the moment or the example differs the words stay whose they are, and what
 * is known of the way holds. Run with the brain's git held.
 */
export async function saveWay(
  git: Git,
  dir: string,
  page: string,
  w: WayWords,
  {
    today,
    at,
    agents = false,
    pin = false,
  }: Pick<LearnedHow, 'today' | 'at'> & { agents?: boolean; pin?: boolean },
): Promise<void> {
  const when = wayLine(w.when, WAY_LIMITS.when);
  const ends = wayLine(w.ends, WAY_LIMITS.ends);
  const steps = stepsText(w.steps);
  if (!saysWhen(when) || !steps) throw new Error(TOO_LITTLE);
  const { moment } = w;
  const example = w.example ? exampleOf(w.example) : w.example;
  if (w.example && !example) throw new Error(NO_FILE);
  await changeWay(git, dir, page, WAY_CHANGED_MESSAGE, (front, body) => {
    const had = momentOf(front.get('at')) ?? null;
    if (moment) front.set('at', moment);
    else if (moment === null) front.delete('at');
    const hadExample = exampleOf(front.get('example')) ?? null;
    if (example) front.set('example', example);
    else if (example === null) front.delete('example');
    const isSame =
      front.get('when') === when &&
      (front.get('ends') ?? '') === ends &&
      readsAsSteps(body) &&
      stepsText(stepsOf(body)) === steps;
    const isBeside =
      (moment !== undefined && moment !== had) ||
      (example !== undefined && example !== hadExample);
    if (isBeside && isSame) return;
    front.set('title', wayTitle(when));
    front.set('when', when);
    front.set('summary', when);
    if (ends) front.set('ends', ends);
    else front.delete('ends');
    front.set('last_updated', today);
    front.set('changed', at);
    if (agents) front.delete('setBy');
    else front.set('setBy', 'person');
    if (pin) front.set('set', 'pinned');
    return steps;
  });
}

/**
 * Writes the moment of each page that has none yet, in one commit; a page that is gone, removed or cannot be read is left
 * out. Gives the pages it wrote. Run with the brain's git held.
 */
export async function setMoments(
  git: Git,
  dir: string,
  moments: ReadonlyMap<string, WayMoment>,
): Promise<string[]> {
  const files = new Map<string, string>();
  for (const [page, moment] of moments) {
    const rel = wayPath(page);
    const text =
      rel === null ? null : await readText(dir, rel).catch(() => null);
    if (rel === null || text === null) continue;
    const { data } = splitFrontmatter(text);
    const open = openPage(text);
    if (!data || !open || !isWay(rel, data)) continue;
    if (setOf(data) === 'removed' || momentOf(data.at)) continue;
    open.front.set('at', moment);
    files.set(rel, pageText(open.front, open.body));
  }
  if (files.size) await writeAndCommit(git, dir, files, WAY_CHANGED_MESSAGE);
  return [...files.keys()];
}

/**
 * Makes one way of several, as a person said: `keep` stays as it is; the pages in `drop` keep their words, but are
 * removed and say they went `into` it, so what is seen and used of them counts for it. One commit; none when all of it
 * is so already. False, and nothing written, when `keep` is not a live way, or `drop` is empty or holds a way that cannot
 * be folded into it (`canFold`), or a page that is gone or cannot be read. Run with the brain's git held.
 */
export async function mergeWays(
  git: Git,
  dir: string,
  keep: string,
  drop: string[],
  { today }: Pick<LearnedHow, 'today' | 'at'>,
): Promise<boolean> {
  const into = wayPath(keep);
  if (into === null || !drop.length) return false;
  if ((await wayPageState(dir, into)) !== 'live') return false;
  const intoOfMerged = liveIntoOf(dir);
  const files = new Map<string, string>();
  for (const page of new Set(drop)) {
    const rel = wayPath(page);
    if (rel === null) return false;
    const text = await readText(dir, rel).catch(() => null);
    if (text === null) return false;
    const { data } = splitFrontmatter(text);
    const open = openPage(text);
    if (!data || !open || !isWay(rel, data)) return false;
    const state = setOf(data);
    const way = {
      page: rel,
      state,
      setByPerson: data.setBy === 'person',
      into: state === 'removed' ? await intoOfMerged(rel) : null,
    };
    if (!canFold(way, { page: into, state: null })) return false;
    // It counts for `keep` already.
    if (state === 'removed') continue;
    const { front, body } = open;
    front.set('set', 'removed');
    front.set('setBy', 'person');
    front.set('into', into);
    front.set('last_updated', today);
    files.set(rel, pageText(front, body));
  }
  if (files.size) await writeAndCommit(git, dir, files, WAY_CHANGED_MESSAGE);
  return true;
}
