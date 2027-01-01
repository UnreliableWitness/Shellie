import fs from 'node:fs/promises';
import path from 'node:path';
import { sameName } from '../../shared/claudeProtected';
import { folderPaths, isInside, toRel } from '../paths';
import { mainCheckout } from './checkout';
import { rulePaths } from './claudeOutput';
import {
  asClosed,
  asName,
  claudeSpots,
  isPlace,
  type Spot,
} from './claudeUnattended';
import type { FolderRules } from './folderRules';
import { globMatcher } from './glob';

/**
 * What others close in the folders that Shellie makes for a run: the folder of a bot with its copies of repositories,
 * and the worktrees of a dream or a review. Every place is told from the folder itself on, so nothing else of the run is
 * closed by it.
 */

/** Copies that are no worktrees, and what they were made from: the brain in the folder of a bot. */
const laid = new Map<string, string>();
/** What a folder is a laid copy of. */
export const laidFrom = (folder: string): string | undefined =>
  laid.get(path.resolve(folder));
/** `original` can be a copy itself. */
export const noteCopy = (copy: string, original: string): void => {
  laid.set(path.resolve(copy), laidFrom(original) ?? original);
};

let dataFolder: string | null = null;
/** Said once, as the app starts: where Shellie keeps its data, the brains it makes among it. */
export const noteDataFolder = (folder: string): void => {
  dataFolder = folder;
};

/** The copies in the folder of a bot. In a worktree that it may change `repos` is the repository's own. */
export async function copiesIn(work: string, edit = false): Promise<string[]> {
  const repos = path.join(work, 'repos');
  const names = edit ? [] : await fs.readdir(repos).catch(() => []);
  return [
    ...[...laid.keys()].filter((f) => isInside(path.resolve(work), f)),
    ...names.map((n) => path.join(repos, n)),
  ];
}

const isStars = (name: string) => /^\*+$/.test(name);
const isAnyDepth = (name: string) => name.length > 1 && isStars(name);
const fits = (pattern: string, name: string) =>
  globMatcher(sameName(asName(pattern)))?.(sameName(name)) ?? true;

/** What is left of a pattern below a folder, for each way the pattern can lead there. */
export function rests(names: string[], way: string[]): string[][] {
  const isDeep = (at: number) => at < names.length && isAnyDepth(names[at]!);
  /** Each place once: with many `**` the same one is reached in a great many ways. */
  const withNext = (places: number[]) => {
    const all = new Set(places);
    for (const at of all) if (isDeep(at)) all.add(at + 1);
    return [...all];
  };
  let whole: string[][] = [];
  let at = withNext([0]);
  for (const name of way) {
    // A folder above: all that is in it. Another way can still lead further.
    if (at.includes(names.length)) whole = [[]];
    at = withNext(
      at
        .filter((n) => n < names.length)
        .flatMap((n) => (isDeep(n) ? n : fits(names[n]!, name) ? n + 1 : [])),
    );
  }
  return [...whole, ...at.map((n) => names.slice(n))];
}

const isAll = (names: string[]) => names.every(isStars);
const namesTo = (from: string, to: string) =>
  path
    .relative(from, to)
    .split(path.sep)
    .filter((n) => n !== '');

/**
 * What a spot is below `folder`, and whether it names that folder itself and not one above it. `isLastName`: it does so
 * by its last name alone, as one with `**` before it does.
 */
function below(
  spot: Spot,
  folder: string,
): { names: string[]; isItself: boolean; isLastName?: boolean }[] {
  if (isInside(folder, spot.start))
    return [
      {
        names: [...namesTo(folder, spot.start), ...spot.names],
        isItself: true,
      },
    ];
  if (!isInside(spot.start, folder)) return [];
  const way = namesTo(spot.start, folder);
  const named = spot.names.slice(
    0,
    spot.names.findLastIndex((n) => !isStars(n)) + 1,
  );
  const isItself =
    named.length === way.length &&
    named.every((n, i) => !isAnyDepth(n) && fits(n, way[i]!));
  // What no name fits: only left when all before it has led to the folder.
  const isLastName = rests([...named, '\0'], way).some((n) => n[0] === '\0');
  return rests(spot.names, way).map((names) => ({
    names,
    isItself,
    isLastName,
  }));
}

/** The spot, and the same one by the real path of the folder it starts in. */
async function bothWays(spot: Spot): Promise<Spot[]> {
  const isPlain = (n: string) => !/[*?[\]{}\\]/.test(n);
  const marked = spot.names.findIndex((n) => !isPlain(n));
  // The last name stays: a link is closed by its own name as well.
  const plain = marked === -1 ? spot.names.length - 1 : marked;
  let at = spot.start;
  let real: string | null = null;
  let n = 0;
  for (; ; n++) {
    const next = await fs.realpath(at).catch(() => null);
    if (next === null) break;
    real = next;
    if (n >= plain) {
      n++;
      break;
    }
    at = path.join(at, spot.names[n]!);
  }
  // `n` names were looked up, the folder it starts in among them.
  const names = spot.names.slice(Math.max(n - 1, 0));
  return real === null ? [spot] : [spot, { ...spot, start: real, names }];
}

/** Whether a spot is a folder above Shellie's data folder. */
const isAboveData = (spot: Spot): boolean => {
  const found = (dataFolder === null ? [] : folderPaths(dataFolder)).flatMap(
    (f) => below(spot, f),
  );
  return (
    found.some((b) => isAll(b.names)) &&
    !found.some((b) => b.isItself || b.isLastName)
  );
};

/** Whether a folder is a brain where Shellie makes them, or a part of one. */
const isOwnBrain = (folder: string): boolean => {
  if (dataFolder === null) return false;
  const all = folderPaths(path.join(dataFolder, 'brains'));
  return folderPaths(folder).some((f) => all.some((b) => isInside(b, f)));
};

/**
 * The spots in `folder`, which Shellie made. A rule for a folder above it is about where Shellie keeps its files, and
 * leaves it open. A rule for what it is a copy or a worktree of counts as well, also one that closes all of that. A brain
 * that lies where Shellie makes them is open to a rule for a folder above the data folder in the same way.
 */
export async function spotsIn(
  folder: string,
  spots: Spot[],
  /** The folder is the person's own: a rule for one above it closes it. */
  isTheirs = false,
): Promise<Spot[]> {
  const original = laidFrom(folder) ?? (await mainCheckout(folder));
  const isOwn = isOwnBrain(original ?? folder);
  const found = new Map<string, Spot>();
  for (const spot of (await Promise.all(spots.map(bothWays))).flat()) {
    const isAbove = isOwn && isAboveData(spot);
    const own = folderPaths(folder)
      .flatMap((f) => below(spot, f))
      .filter((b) => (isTheirs && !isAbove) || b.isItself || !isAll(b.names));
    const ofOriginal = (original ? folderPaths(original) : [])
      .flatMap((f) => below(spot, f))
      .filter((b) => !isAbove || !isAll(b.names));
    for (const { names } of [...own, ...ofOriginal]) {
      const one = {
        start: folder,
        names: isAll(names) ? ['**'] : names,
        use: spot.use,
      };
      found.set(JSON.stringify(one), one);
    }
  }
  return [...found.values()];
}

/**
 * The places that the settings of the person, their company and each folder close on Claude Code, in folders that
 * Shellie made. Rules for a whole tool do not count in these runs.
 */
export const claudePlaces = async (
  folders: string[],
  /** Folders of the person's own that the run reads. */
  theirs: string[] = [],
): Promise<Spot[]> =>
  (
    await Promise.all(
      [...folders, ...theirs].map(async (f) => {
        const from = laidFrom(f);
        const spots = await Promise.all(
          [f, ...(from === undefined ? [] : [from])].map((at) =>
            claudeSpots(at, {}, isPlace),
          ),
        );
        return spotsIn(f, spots.flat(), theirs.includes(f));
      }),
    )
  ).flat();

/** Whether a folder is closed whole. */
export const isShut = (
  spots: Spot[],
  folder: string,
  use: 'read' | 'write',
): boolean =>
  spots.some(
    (s) =>
      s.start === folder &&
      isAll(s.names) &&
      (use === 'write' || s.use === use),
  );

/** What a run says in its log when all of a copy is closed to it; null when none is. */
export const shutNote = (work: string, shut: string[]): string | null =>
  shut.length === 0
    ? null
    : `Closed to this run by settings on this computer: ${shut.map((f) => toRel(work, f)).join(', ')}`;

/** As deny rules for Claude Code. */
export const denyRules = (spots: Spot[]): string[] => [
  ...new Set(
    spots.flatMap(({ start, names, use }) =>
      rulePaths(start).flatMap((f) =>
        // Not every Claude Code takes a rule for reading as one for writing too.
        (use === 'read' ? ['Read', 'Edit'] : ['Edit']).map(
          (tool) => `${tool}(${[f, ...names].join('/')})`,
        ),
      ),
    ),
  ),
];

/** For Shellie's own tools. */
export const closedPlaces = (
  spots: Spot[],
): NonNullable<FolderRules['closed']> => spots.map((s) => asClosed(s.start)(s));
