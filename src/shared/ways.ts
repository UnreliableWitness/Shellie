import { z } from 'zod';
import { slugify } from './naming';
import type { Task } from './types';

/**
 * Ways of working: the habits a brain learns help work go well. One way is a page, `wiki/way-<slug>.md`; where it was
 * seen is Shellie's record under `sources/ways/`, one file per piece of work and install.
 */
export const WAYS_DIR = 'sources/ways/';

/** Whether a brain-relative path is one of Shellie's records of where a way was seen. */
export const isWaysFile = (rel: string): boolean => rel.startsWith(WAYS_DIR);

/** Whether a brain-relative path is the page of a way of working. */
export const isWayPage = (rel: string): boolean =>
  /^wiki\/way-[^/]+\.md$/.test(rel);

/** How many ways are learned from a session and given to a task, and how long their words may be. */
export const WAY_LIMITS = {
  learned: 6,
  given: 8,
  when: 200,
  do: 600,
  title: 80,
  quoteMin: 12,
} as const;

export type WayState = 'new' | 'trying' | 'pinned' | 'removed';

/** A piece of work a way was seen in: `item-<id>` for a work item, else `branch-<slug>`. */
export const SightingSchema = z.object({
  format: z.literal(1),
  work: z.string(),
  title: z.string(),
  at: z.string(),
  install: z.string(),
  from: z.enum(['finish', 'training']),
  /** The paths of the way pages seen in this work. */
  ways: z.array(z.string()),
});
export type Sighting = z.infer<typeof SightingSchema>;

/** The key of the work done on a branch. */
export const branchWork = (branch: string): string =>
  `branch-${slugify(branch, 100)}`;

/** The key of a task's work: its work item's, else its branch's. */
export const workKey = (
  task: Pick<Task, 'workItem' | 'branch' | 'slug'>,
): string =>
  task.workItem
    ? `item-${task.workItem.id}`
    : branchWork(task.branch || task.slug);

/** A way as a screen lists it. */
export type WayRow = {
  page: string;
  title: string;
  when: string;
  do: string;
  state: WayState;
  setByPerson: boolean;
  seenIn: { work: string; title: string }[];
};

/** What a person set wins; else a way seen in two pieces of work or more is being tried. */
export const wayState = (
  set: 'pinned' | 'removed' | null,
  works: number,
): WayState => set ?? (works >= 2 ? 'trying' : 'new');

export const sightingFile = (work: string, install: string): string =>
  `${WAYS_DIR}${work}-${install.slice(0, 8)}.json`;

const SLUG_MAX = 60;

/** A way page's file name without folder and `.md`: `way-<title>`, numbered when `taken` holds it. */
export const waySlug = (title: string, taken: ReadonlySet<string>): string => {
  const words = /[a-z0-9]/i.test(title.normalize('NFKD')) ? title : 'habit';
  for (let n = 1; ; n++) {
    const end = n === 1 ? '' : `-${n}`;
    const slug = `way-${slugify(words, SLUG_MAX - 'way-'.length - end.length)}${end}`;
    if (!taken.has(slug)) return slug;
  }
};
