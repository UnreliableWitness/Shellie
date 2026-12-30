import { z } from 'zod';
import type { BotSize } from './botTags';
import { slugify } from './naming';
import { clip, oneLine } from './text';
import type { Task } from './types';

/**
 * Ways of working: the habits a brain learns help work go well. One way is a page, `wiki/way-<slug>.md`; where it was
 * seen is Shellie's record under `sources/ways/`, one file per piece of work and install.
 */
export const WAYS_DIR = 'sources/ways/';

/** Whether a brain-relative path is one of Shellie's records of where a way was seen. */
export const isWaysFile = (rel: string): boolean => rel.startsWith(WAYS_DIR);

/**
 * Shellie's record of the work each way was followed in and how that work ended, one file per piece of work and install.
 * A folder of its own: a Shellie from before it never rewrites these files.
 */
export const WAY_USES_DIR = 'sources/way-uses/';

/** Whether a brain-relative path is one of Shellie's records of how ways were used. */
export const isWayUseFile = (rel: string): boolean =>
  rel.startsWith(WAY_USES_DIR);

/** Whether a brain-relative path is in either of Shellie's records of ways: no source, and no one else's to change. */
export const isWaysRecord = (rel: string): boolean =>
  isWaysFile(rel) || isWayUseFile(rel);

/** The `type:` of a way's page. */
export const WAY_TYPE = 'shellieWay';

/** What an agent that gets ways is told of a repository's own rules (`isRuleFile`). */
export const REPOSITORY_FIRST =
  "The repository's own rules and skills go before these for its code. Where one says the opposite, follow the repository's and say so in a line, unless it is said here that the rule is older.";

/**
 * Whether a brain-relative path has the name of a way's page, which the agents are denied. A brain's own page can have
 * such a name too: whether it is a way is `isWayPage`.
 */
export const isWayPath = (rel: string): boolean =>
  /^wiki\/way-[^/]+\.md$/.test(rel);

/** Whether a page is a way of working: by its name and by the `type:` it says. */
export const isWayPage = (p: { path: string; type: string | null }): boolean =>
  isWayPath(p.path) && p.type === WAY_TYPE;

/**
 * Text without what a reader does not see: control characters become spaces; zero-width, bidirectional and other
 * format characters go.
 */
export const withoutHidden = (s: string): string =>
  s
    .replace(/\p{Cc}/gu, ' ')
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '');

/**
 * How many ways are learned from a session and how many from a review, how many proposals one weekly look at them makes, how many a task is given in `full` and how many only `named`, how many
 * steps a way has, and how long its words may be.
 */
export const WAY_LIMITS = {
  learned: 3,
  reviewed: 2,
  reflected: 5,
  /** New ways one weekly look proposes from what Shellie's own reviewer asked. */
  asked: 2,
  full: 3,
  named: 5,
  steps: 8,
  when: 200,
  step: 200,
  needs: 300,
  ends: 200,
  title: 80,
  quoteMin: 12,
} as const;

/** A way's `when` as it stands after the word "When". */
export const whenOf = (s: string): string =>
  clip(
    oneLine(s)
      .replace(/^when\s+/i, '')
      .replace(/[\s.:;,]+$/, ''),
    WAY_LIMITS.when,
  );

/** Whether a `when` says anything: punctuation alone would give a way without a name. */
export const saysWhen = (when: string): boolean =>
  /[\p{L}\p{N}]/u.test(whenOf(withoutHidden(when)));

/** A `when` as it is compared: whatever its case, spacing and end marks. */
export const whenKey = (when: string): string =>
  whenOf(withoutHidden(when)).toLowerCase();

/** Text as a way's page holds it: one line, nothing a reader does not see, at most `max` characters. */
export const wayLine = (s: string, max: number): string =>
  clip(oneLine(withoutHidden(s)), max);

/**
 * The title of a way's page, always made from its `when`: a person reads and corrects that, never an agent's title,
 * which would go to colleagues unseen.
 */
export const wayTitle = (when: string): string =>
  clip(whenOf(withoutHidden(when)), WAY_LIMITS.title).replace(/^\p{Ll}/u, (c) =>
    c.toUpperCase(),
  );

/**
 * The moments of a piece of work, in their order: a way that says one is given for it, whatever the work is about. As a
 * page has them (`at:`) and an agent names them.
 */
export const WAY_MOMENTS = [
  'cause',
  'call',
  'code',
  'tests',
  'review',
] as const;
export const WayMomentSchema = z.enum(WAY_MOMENTS);
export type WayMoment = z.infer<typeof WayMomentSchema>;
const EXAMPLE_MAX = 200;
/**
 * The path a text names, of a file below the top of a repository, with forward slashes; undefined for anything else. Not
 * one with a part that begins with a dot: git's own folder and files with secrets do.
 */
export function exampleOf(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const file = v
    .trim()
    .replace(/^`|`$/g, '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
  return file.length <= EXAMPLE_MAX &&
    /^[^/~:`\p{C}]+(?:\/[^/:`\p{C}]+)*$/u.test(file) &&
    !file.split('/').some((part) => part.startsWith('.') || !part.trim())
    ? file
    : undefined;
}

/** The moment a text names; undefined for anything else. */
export const momentOf = (v: unknown): WayMoment | undefined =>
  WayMomentSchema.safeParse(v).data;

/** One step of a way: what to do, what it needs ('' for nothing), and whether it reaches a system outside the repositories. */
export type WayStep = { do: string; needs: string; outside: boolean };
export const WayStepSchema: z.ZodType<WayStep> = z.object({
  do: z.string(),
  needs: z.string(),
  outside: z.boolean(),
});

const OUTSIDE = '*(reaches another system)*';
/** The mark wherever it stands in a step, also as a person may write it. */
const MARKS = /\s*([*_]+)\(reaches another system\)\1(?:\.$)?/gi;

/**
 * The mark anywhere in a step, with its emphasis or without. A step that holds it reaches another system, wherever it
 * stands: a person edits pages by hand.
 */
const OUTSIDE_MARK = /\s*[*_]*\(reaches another system\)[*_]*/i;

/** The steps as a page holds them: those that say what to do, each text within its limit, no more than there may be. */
export const cleanSteps = (steps: readonly WayStep[]): WayStep[] =>
  steps
    .map((s) => {
      const [what, needs] = [s.do, s.needs].map((t) =>
        oneLine(withoutHidden(t)),
      );
      // The mark is no word of the step: it would be read back as one.
      const unmarked = (t: string) => t.replace(MARKS, '').trim();
      return {
        do: clip(unmarked(what), WAY_LIMITS.step),
        needs: clip(unmarked(needs), WAY_LIMITS.needs),
        // Judged on the whole text: clipping may take the mark with it.
        outside:
          s.outside || OUTSIDE_MARK.test(what) || OUTSIDE_MARK.test(needs),
      };
    })
    .filter((s) => s.do)
    .slice(0, WAY_LIMITS.steps);

/** The steps as the text of a way's page; `stepsOf` reads it back. */
export const stepsText = (steps: readonly WayStep[]): string =>
  cleanSteps(steps)
    .map(
      (s, i) =>
        `${i + 1}. ${s.do}${s.outside ? ` ${OUTSIDE}` : ''}${s.needs ? `\n   Needs: ${s.needs}` : ''}`,
    )
    .join('\n');

/**
 * The steps in the text of a way's page, within the limits. A person may have edited it: `1)` counts as `1.`, `Needs:`
 * may stand at any indentation, and an indented line goes on with the text above it. Any other text is one step, on
 * one line.
 */
function parseSteps(text: string): { steps: WayStep[]; read: boolean } {
  const steps: WayStep[] = [];
  /** What an indented line goes on with. */
  let at: 'do' | 'needs' = 'do';
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const what = /^\d+[.)]\s+(.+)$/s.exec(line)?.[1];
    const needs = /^\s*Needs:(.*)$/s.exec(line)?.[1];
    const last = steps.at(-1);
    if (what !== undefined) {
      steps.push({ do: what, needs: '', outside: false });
      at = 'do';
    } else if (needs !== undefined && last && at === 'do') {
      last.needs = needs;
      at = 'needs';
    } else if (needs === undefined && last && /^\s/.test(line))
      last[at] += ` ${line}`;
    else
      return {
        steps: cleanSteps([{ do: text, needs: '', outside: false }]),
        read: false,
      };
  }
  return { steps: cleanSteps(steps), read: true };
}

/** The steps of a way's page, as `parseSteps` reads them. */
export const stepsOf = (text: string): WayStep[] => parseSteps(text).steps;

/** Whether the text was read as steps; false when `stepsOf` gives it as one step, which may hold anything. */
export const readsAsSteps = (text: string): boolean => parseSteps(text).read;

/** Text as steps are compared: whatever its case, spacing and end marks. */
const sameWords = (s: string): string =>
  oneLine(s)
    .toLowerCase()
    .replace(/[\s.:;,!?\u2026]+$/, '');

/** Whether two ways have the same steps in the same order. */
export const sameSteps = (
  a: readonly WayStep[],
  b: readonly WayStep[],
): boolean =>
  a.length === b.length &&
  a.every(
    (s, i) =>
      sameWords(s.do) === sameWords(b[i].do) &&
      sameWords(s.needs) === sameWords(b[i].needs) &&
      s.outside === b[i].outside,
  );

/**
 * `pinned` and `removed` are a person's word; the others follow from the way's record (`wayState`). `costly`: its work
 * is accepted as a proven way's is, but clearly dearer or slower than like work.
 */
export type WayState =
  | 'trying'
  | 'proven'
  | 'costly'
  | 'doubtful'
  | 'pinned'
  | 'removed';

/**
 * What showed a way: the sessions of finished work, those of the training, or what reviewers asked on the work's pull
 * requests.
 */
const WayFromSchema = z.enum(['finish', 'training', 'review']);

/** A piece of work a way was seen in, by its key (`workKey`), on one computer. */
export const SightingSchema = z.object({
  format: z.literal(1),
  work: z.string(),
  title: z.string(),
  at: z.string(),
  /** The first characters of the install id, as in the file's name (`installPart`): it tells computers apart, no more. */
  install: z.string(),
  from: WayFromSchema,
  /** The paths of the way pages seen in this work. */
  ways: z.array(z.string()),
});
export type Sighting = z.infer<typeof SightingSchema>;

/**
 * How many good ends make a way proven, how many bad ones in a row make it doubtful, and for how many days a use is
 * watched for its end.
 */
export const WAY_RECORD = { proven: 3, doubt: 3, watchDays: 60 } as const;

/**
 * How the work ended: its pull requests merged as they were (`good`) or after a change was asked (`mixed`), or one
 * closed without merging or a bot's work taken over instead of used (`bad`).
 */
export type WayEnd = 'good' | 'mixed' | 'bad';

/**
 * The thresholds of what cost and speed say of a way: how many uses and comparable works it takes, how many times dearer
 * or slower counts and what part of the uses must be above like work, how many days back is looked, from how many pieces of
 * work that went another way this is said, and how many left-out lines are kept.
 */
export const WAY_FIGURES = {
  uses: 5,
  comparables: 5,
  ratio: 1.5,
  steady: 0.75,
  days: 180,
  otherWay: 3,
  leftOut: 10,
} as const;

/**
 * A piece of work that was given ways or followed them, by its key (`workKey`), on one computer, and how it ended.
 * What is not there is not known, never zero.
 */
export type WayUse = {
  format: 1;
  work: string;
  title: string;
  at: string;
  /** As in a sighting: the first characters of the install id. */
  install: string;
  by: 'person' | 'bot';
  /**
   * The ways followed. `steps`: the numbers of the steps followed, from 1; `of`: how many steps the way had. None and 0
   * when it is not known per step.
   */
  ways: { page: string; steps: number[]; of: number }[];
  /** Null while the work has not ended. */
  end: WayEnd | null;
  endAt: string | null;
  /** The way pages given in full. */
  given?: string[];
  /** False when this was written without a look back at what was followed. */
  looked?: boolean;
  /** Written with the end, as `cost`, `days` and `rounds` are. */
  size?: BotSize | null;
  /** The type of the work item, as Bug; only of a bot's work (`kindRecords`). */
  type?: string | null;
  /**
   * `eur` is null when a part of the tokens has no price: what they cost is not known. Kept on the computer that did the
   * work and never in the brain's file, which others can read; there when a Shellie from before 2026-12-30 wrote it.
   */
  cost?: { tokens: number; eur: number | null } | null;
  /** Calendar days, to one decimal. */
  days?: number | null;
  /** How often a change was asked and then pushed. */
  rounds?: number | null;
};
/** What the work cost, written with its end. */
export type WorkFigures = Pick<
  WayUse,
  'size' | 'type' | 'cost' | 'days' | 'rounds'
>;
export const WayUseSchema: z.ZodType<WayUse> = z.object({
  format: z.literal(1),
  work: z.string(),
  title: z.string(),
  at: z.string(),
  install: z.string(),
  by: z.enum(['person', 'bot']),
  ways: z.array(
    z.object({
      page: z.string(),
      steps: z.array(z.number()),
      of: z.number(),
    }),
  ),
  end: z.enum(['good', 'mixed', 'bad']).nullable(),
  endAt: z.string().nullable(),
  given: z.array(z.string()).optional(),
  looked: z.boolean().optional(),
  size: z.enum(['s', 'm', 'l']).nullable().optional(),
  type: z.string().nullable().optional(),
  cost: z
    .object({ tokens: z.number(), eur: z.number().nullable() })
    .nullable()
    .optional(),
  days: z.number().nullable().optional(),
  rounds: z.number().nullable().optional(),
});

/** How often a way was followed and how that work ended, each piece of work once. */
export type WayRecord = {
  used: number;
  good: number;
  mixed: number;
  bad: number;
  /** Uses without an end. */
  open: number;
  /** One entry per step of the way as it is now: in how many uses it was followed, out of those that say steps. */
  steps: { followed: number; of: number }[];
};

/** What the work a way was followed in cost beside like work, and how work went that did not follow it (`wayFigures`). */
export type WayFigures = {
  /** How many times the euros of like work, and its days to the merge, to two decimals; null when not known. */
  cost: number | null;
  time: number | null;
  /** Whether it is clearly dearer or slower: by that figure, and steadily so (`WAY_FIGURES`). */
  dear: boolean;
  slow: boolean;
  /** The median of how often a change was asked and pushed; null when not known. */
  rounds: number | null;
  /** Ended work somebody looked back at that was given the way, and that followed it. */
  given: number;
  followed: number;
  /**
   * Of `given`, the work that was given the way in full and followed no step of it, and how much of that ended good. A
   * hint, never a state.
   */
  otherWay: { n: number; good: number };
};

/** How a ratio of `WayFigures` is said, on a way's card and to the weekly look: words, never the number. */
export type RatioWords =
  | 'less'
  | 'about the same'
  | 'about one and a half times'
  | 'about twice'
  | 'more than twice';
export const ratioWords = (ratio: number): RatioWords => {
  if (ratio < 0.8) return 'less';
  if (ratio <= 1.2) return 'about the same';
  if (ratio <= 1.75) return 'about one and a half times';
  return ratio <= 2.5 ? 'about twice' : 'more than twice';
};

/**
 * How work that was given a way and went another way ended, for a way's card and the weekly look; `work`: what that many
 * of it are called there. Null when it is too little to say so (`WAY_FIGURES.otherWay`).
 */
export const otherWayWords = (
  { n, good }: WayFigures['otherWay'],
  work: (n: number) => string,
): string | null =>
  n < WAY_FIGURES.otherWay
    ? null
    : `${work(n)} went another way; ${good || 'none'} of them ended well.`;

/** A way a task was given, with the number of steps it had then (`Task.ways`). */
export type GivenSteps = NonNullable<Task['ways']>[number];

/**
 * The ways of both, each page once: what `later` says of one wins, but one given in full once stays so. One that stood
 * in the brief itself once needs no file opened.
 */
export function joinGiven(
  earlier: readonly GivenSteps[],
  later: readonly GivenSteps[],
): GivenSteps[] {
  const ways = new Map<string, GivenSteps>();
  for (const w of [...earlier, ...later]) {
    const had = ways.get(w.page);
    const { moment: _file, ...inBrief } = w;
    ways.set(
      w.page,
      had?.full && !had.moment
        ? { ...inBrief, full: true }
        : had?.full && w.moment
          ? { ...w, full: true }
          : w,
    );
  }
  return [...ways.values()];
}

/**
 * The pages of the ways given in full: of one only named, the agent saw no step. None for a task from before that was
 * kept: what it was given is not known.
 */
export const givenInFull = (
  given: readonly GivenSteps[] | undefined,
): string[] => [
  ...new Set((given ?? []).flatMap((w) => (w.full ? [w.page] : []))),
];

/** The key of the work done on a branch. */
export const branchWork = (branch: string): string =>
  `branch-${slugify(branch, 100)}`;

/**
 * The key of a task's work, also part of a file name colleagues share: `item-<project>-<id>` for a work item (its Azure
 * DevOps project or GitHub repository: numbers count per repository there), `item-<id>` when the project is not known,
 * else its branch's.
 */
export const workKey = (
  task: Pick<Task, 'workItem' | 'branch' | 'slug'>,
): string => {
  if (!task.workItem) return branchWork(task.branch || task.slug);
  const { project, id } = task.workItem;
  return ['item', ...(project ? [project] : []), id]
    .map((part) => slugify(part, 100))
    .join('-');
};

/** A way as a screen lists it. */
export type WayRow = {
  page: string;
  title: string;
  when: string;
  steps: WayStep[];
  /** How it ends well; '' when the page does not say. */
  ends: string;
  state: WayState;
  record: WayRecord;
  figures: WayFigures;
  /** When a person last changed its words; null when nobody did, or before that was kept. */
  changed: string | null;
  setByPerson: boolean;
  /** Where it was seen, or a way folded into it was; each piece of work once. */
  seenIn: { work: string; title: string }[];
  /** Of a removed way: the live way that what was seen and used of it counts for; null when there is none. */
  into: string | null;
  /** Set when it was folded into a way that is removed or gone itself, so it counts for none (`into` is null). */
  intoGone?: true;
  /** The pages folded into this way: what was seen and used of them is in `seenIn` and `record`, good ends also in `state`. */
  merged: string[];
  /** The page's text was not read as steps (`readsAsSteps`): it is for a person's agent alone. */
  loose: boolean;
  /**
   * The moment of the work it is for (`at:` on the page). `review`: it is about a change that is ready for review. A bot
   * that builds does that one then, while it is a rule, and is not given it before.
   */
  moment?: WayMoment;
  /** A good example of it: a file by its path in its repository (`example:` on the page). */
  example?: string;
  /** No checkout of the project's repositories on this computer has that file. Only on the Ways of working screen. */
  exampleGone?: true;
};

/** What a way's page alone says of it, without a look at its record: `state` is only what a person set. */
export type WayPageRow = Omit<
  WayRow,
  'state' | 'record' | 'figures' | 'seenIn'
> & { state: 'pinned' | 'removed' | null };

/** Whether a way is one the brain works with: not removed, nor folded into another. */
export const isLive = (w: { state: WayState | null }): boolean =>
  w.state !== 'removed';

/** What tells whether a way may be folded into another; `state` null: a person set nothing, the rest is not known. */
type Foldable = Pick<WayRow, 'page' | 'setByPerson' | 'into'> & {
  state: WayState | null;
};

/** A person's own words, or a way they pinned: it can take others in, but is never folded into one. */
export const stays = (w: Pick<Foldable, 'state' | 'setByPerson'>): boolean =>
  w.state === 'pinned' || w.setByPerson;

/**
 * Whether the way `drop` may be folded into `keep`, which must be live: not one that `stays`, that a person removed or
 * that went into another. One that counts for `keep` already may: there is nothing left to do then.
 */
export const canFold = (
  drop: Foldable,
  keep: Pick<Foldable, 'page' | 'state'>,
): boolean =>
  isLive(keep) &&
  drop.page !== keep.page &&
  (isLive(drop) ? !stays(drop) : drop.into === keep.page);

/** Whether a proposed merge can still be done with the ways as they are now: `canFold` for each that goes. */
export const canMerge = (
  merge: { keep: string; drop: readonly string[] },
  ways: ReadonlyMap<string, Foldable>,
): boolean => {
  const keep = ways.get(merge.keep);
  return (
    keep !== undefined &&
    merge.drop.every((page) => {
      const drop = ways.get(page);
      return drop !== undefined && canFold(drop, keep);
    })
  );
};

/** A rule of a repository that says the opposite of a way, in the rule's own words. */
const AgainstSchema = z.object({
  repoId: z.string(),
  repo: z.string(),
  /** By its path in the repository. */
  file: z.string(),
  quote: z.string(),
  /** sha256 of the rule's text at that time: with other words it is asked again. */
  rule: z.string(),
});
export type Against = z.infer<typeof AgainstSchema>;

/** What a person said of a way and a rule that say the opposite: which of them is right, or both, in different cases. */
export const SettledPairSchema = z.object({
  page: z.string(),
  repoId: z.string(),
  file: z.string(),
  rule: z.string(),
  answer: z.enum(['rule', 'way', 'both']),
});
export type SettledPair = z.infer<typeof SettledPairSchema>;

const StagedWaySchema = z.object({
  id: z.string(),
  /**
   * Null for a new way; a page for a proposed change of it, or, without steps, for one more task it was seen in;
   * `staged:<id>` for a way that waits here too and was seen again.
   */
  known: z.string().nullable(),
  when: z.string(),
  /** Empty for a way that was only seen again. */
  steps: z.array(WayStepSchema),
  ends: z.string(),
  /**
   * A proposal to make one way of these pages: `drop` go into `keep`, which is `known` too. It has no steps, and is no
   * sighting.
   */
  merge: z.object({ keep: z.string(), drop: z.array(z.string()) }).optional(),
  /** The agent took this route unasked, in work that was accepted since. */
  own: z.literal(true).optional(),
  /** With `own`: whose agent took it, a bot's or a person's. */
  ownBy: z.enum(['person', 'bot']).optional(),
  /** Of a review: Shellie's own reviewer asked for it, in the builds of this work, not a colleague. */
  byReviewer: z.literal(true).optional(),
  /**
   * The moment of a new way. Of the weekly look, on a `known` page without steps or `merge`: the moment proposed for
   * that page.
   */
  moment: WayMomentSchema.optional().catch(undefined),
  /** The rules of the work's repositories that say the opposite: a person says which of them is right. */
  against: z.array(AgainstSchema).optional(),
});
export type StagedWay = z.infer<typeof StagedWaySchema>;
/** The moment the weekly look proposes for a page; null for any other staged way. */
export const momentProposed = (
  w: Pick<StagedWay, 'known' | 'steps' | 'merge' | 'moment'>,
): WayMoment | null =>
  w.known !== null && !w.steps.length && !w.merge ? (w.moment ?? null) : null;
/** Whether it asks about a way the brain has as it is, beside a rule of a repository that says the opposite. */
export const isClash = (
  w: Pick<StagedWay, 'known' | 'steps' | 'merge' | 'against'>,
): boolean =>
  w.known !== null &&
  isWayPath(w.known) &&
  !w.steps.length &&
  !w.merge &&
  !!w.against?.length;
/** A way's words as a person sends them. `moment` and `example`: null for none; absent: as it is. */
export type WayWords = {
  when: string;
  steps: WayStep[];
  ends: string;
  moment?: WayMoment | null;
  example?: string | null;
};
export const StagedSchema = z.object({
  id: z.string(),
  work: z.string(),
  title: z.string(),
  /** `reflect`: the weekly look at all ways; `work` and `title` are its week's then, and it is no sighting. */
  from: z.enum([...WayFromSchema.options, 'reflect']),
  ways: z.array(StagedWaySchema),
});
/** What one piece of work, or a weekly look, showed that waits for a person's look. */
export type Staged = z.infer<typeof StagedSchema>;

/** What the training would read on this computer for a brain. Work is counted, not sessions, unless it says so. */
export type TrainingSurvey = {
  /** Work with something to read, and the sessions in it that were not read. */
  work: number;
  sessions: { claude: number; opencode: number };
  /** The day (`YYYY-MM-DD`) the oldest of those sessions began. */
  from: string | null;
  /**
   * Folders whose sessions could not be placed. `assignable`: a person can say whose it is; false for one in a
   * repository or a task's folder Shellie knows, where git did not say so.
   */
  notPlaced: { folder: string; sessions: number; assignable: boolean }[];
  /** The folders a person said are this brain's project's, each without the folders below it. */
  byHand: string[];
  /** Work with nothing left to read: read before, or given up. Work that waits to be read is in neither count. */
  alreadyRead: number;
  /** For how many days Claude Code keeps sessions; null when its settings do not say (about 30). */
  claudeKeepsDays: number | null;
};

/** Something Shellie did with a way without a person's yes, that can be taken back. */
export const WayDoneSchema = z.object({
  id: z.string(),
  at: z.string(),
  kind: z.enum(['new', 'change', 'merge']),
  page: z.string(),
  when: z.string(),
  /** Of a merge: what the ways that went into the page said of when they apply. */
  others: z.array(z.string()),
});
export type WayDone = z.infer<typeof WayDoneSchema>;

/** What changed about the ways in the last 7 days; each list holds pages. */
export type WaysWeek = {
  /** Proven or doubtful now, and not so without the ends of those days. */
  proven: string[];
  doubtful: string[];
  /** Reviews that spoke of a way the brain already had, in how many pieces of work. */
  cameBack: { page: string; times: number }[];
};

/** The ways of working of a brain and how its training goes. */
export type WaysView = {
  /** Whether the brain's skills know ways of working; everything else is empty when not. */
  ready: boolean;
  ways: WayRow[];
  /**
   * `running` while work of the training has a job; `paused` when work is left and none has one (`train` goes on with
   * it). `reason`: why the last job failed, when paused; null when none did.
   */
  training: {
    state: 'idle' | 'running' | 'paused';
    done: number;
    of: number;
    reason: 'sign-in' | 'usage' | 'other' | null;
  };
  /** What waits for a person's look, whatever the training does. */
  staged: Staged[];
  /** New ways nobody is asked about: they go in once the work they came from was accepted, or they are seen in more. */
  waits: Staged[];
  /** What Shellie put in without a yes in the last 7 days, the newest first; null when it asks about all (`waysByItself`). */
  byItself: WayDone[] | null;
  week: WaysWeek;
  /** For how many situations no way is proposed again on this computer: a person left one out. Never which. */
  notWanted: number;
};

export const WAYS_SKILLS_NOT_READY =
  'Update skills to learn ways of working in this brain.';

/** A time in milliseconds; 0 for none, or one that cannot be read. */
const timeOf = (at: string | null): number => (at && Date.parse(at)) || 0;

/** Whether use `a` says more than `b` of the same work: the one with an end, else the newer. */
export const outranks = (a: WayUse, b: WayUse): boolean =>
  (a.end === null) === (b.end === null)
    ? timeOf(a.at) > timeOf(b.at)
    : a.end !== null;

/** The ways followed of both, each page once: the steps of both where they are of the same way as it is. */
export function joinUsed(
  had: WayUse['ways'],
  now: WayUse['ways'],
): WayUse['ways'] {
  const ways = new Map(had.map((w) => [w.page, w]));
  for (const w of now) {
    const before = ways.get(w.page);
    ways.set(
      w.page,
      !before || (w.of > 0 && w.of !== before.of)
        ? w
        : w.of === 0
          ? before
          : {
              ...w,
              steps: [...new Set([...before.steps, ...w.steps])].sort(
                (a, b) => a - b,
              ),
            },
    );
  }
  return [...ways.values()];
}

/**
 * Whether somebody looked back at what was followed. A use without the field is from a Shellie that kept only work in
 * which a step was followed.
 */
const wasLooked = (u: WayUse): boolean => u.looked !== false;

const isKnown = <T>(v: T): v is NonNullable<T> => v !== null && v !== undefined;

/** The uses several computers kept of one piece of work as one; `sides`: the one that outranks the others first. */
function joinSides(sides: readonly WayUse[]): WayUse {
  if (sides.length === 1) return sides[0];
  const { given: _, ...first } = sides[0];
  /** What is known of a figure, by side; null when a side says it is not known, and none when no side has the field. */
  const figure = <K extends keyof WorkFigures>(
    key: K,
    of: (known: NonNullable<WayUse[K]>[]) => WayUse[K],
  ): Pick<WayUse, K> | undefined => {
    if (sides.every((u) => u[key] === undefined)) return undefined;
    const known = sides.map((u) => u[key]).filter(isKnown);
    return { [key]: known.length ? of(known) : null } as Pick<WayUse, K>;
  };
  const looked = sides.filter(wasLooked);
  // What only a computer nobody looked back at was given cannot be said to be followed or not.
  const given = [
    ...new Set((looked.length ? looked : sides).flatMap((u) => u.given ?? [])),
  ];
  return {
    ...first,
    // The first last: where both know how many steps a way had, it is the one that is believed.
    ways: sides.reduceRight<WayUse['ways']>(
      (ways, u) => joinUsed(ways, u.ways),
      [],
    ),
    ...(given.length ? { given } : {}),
    ...(sides.some((u) => u.looked !== undefined)
      ? { looked: looked.length > 0 }
      : {}),
    ...figure('size', ([size]) => size),
    ...figure('type', ([type]) => type),
    ...figure('cost', (costs) => ({
      tokens: costs.reduce((sum, c) => sum + c.tokens, 0),
      // With a part that has no price, the whole has none.
      eur: costs.some((c) => c.tokens > 0 && c.eur === null)
        ? null
        : costs.reduce((sum, c) => sum + (c.eur ?? 0), 0),
    })),
    ...figure('days', (days) => Math.max(...days)),
    ...figure('rounds', (rounds) => Math.max(...rounds)),
  };
}

/**
 * One use per piece of work, though several computers did parts of it: how it ended is what the one that outranks the
 * others says (the first of equals); the ways followed are those of all, those given of all that were looked back at, and
 * what each spent is added.
 */
export function onePerWork(uses: readonly WayUse[]): readonly WayUse[] {
  const byWork = new Map<string, WayUse[]>();
  for (const u of uses) {
    const sides = byWork.get(u.work);
    if (sides) sides.push(u);
    else byWork.set(u.work, [u]);
  }
  return [...byWork.values()].map((sides) =>
    joinSides(
      sides.sort((a, b) => Number(outranks(b, a)) - Number(outranks(a, b))),
    ),
  );
}

/** Whether a way on one of these pages was followed in the work. */
const isOf =
  (pages: readonly string[]) =>
  (u: WayUse): boolean =>
    u.ways.some((w) => pages.includes(w.page));

/** Whether the use is of work done after the way last `changed`. */
const isSince = (u: WayUse, changed: string | null): boolean =>
  timeOf(u.at) > timeOf(changed);

/** Gives the items that name one of these pages, each once and in their own order, without a look at the others. */
type OnPages<T> = (pages: readonly string[]) => T[];
function byPages<T>(
  items: readonly T[],
  pagesOf: (item: T) => readonly string[],
): OnPages<T> {
  const at = new Map<string, number[]>();
  for (const [i, item] of items.entries())
    for (const page of new Set(pagesOf(item))) {
      const on = at.get(page);
      if (on) on.push(i);
      else at.set(page, [i]);
    }
  return (pages) => {
    const found =
      pages.length === 1
        ? (at.get(pages[0]) ?? [])
        : [...new Set(pages.flatMap((p) => at.get(p) ?? []))].sort(
            (a, b) => a - b,
          );
    return found.map((i) => items[i]);
  };
}

/** The uses in which a way on one of the pages was followed; `once`: each piece of work once (`onePerWork`). */
export const followedOn = (once: readonly WayUse[]): OnPages<WayUse> =>
  byPages(once, (u) => u.ways.map((w) => w.page));

/** Those of the uses that are of work done since the way last `changed`. */
export const usesSince = (
  uses: readonly WayUse[],
  changed: string | null,
): WayUse[] => uses.filter((u) => isSince(u, changed));

/**
 * The record of the way on `page`, which has `stepCount` steps now and last `changed` then. Uses of the pages `merged`
 * into it count too, but not by step: those were steps of another way. `once`: each piece of work once (`onePerWork`);
 * those of other ways may be left out (`PreparedUses.followed`).
 */
export function wayRecord(
  page: string,
  stepCount: number,
  once: readonly WayUse[],
  changed: string | null,
  merged: readonly string[] = [],
): WayRecord {
  const all = once.filter(isOf([page, ...merged]));
  const count = (end: WayEnd | null) => all.filter((u) => u.end === end).length;
  // The step numbers of a use from before the way changed, or of more or fewer steps, are not those of the way as it is now.
  const followed = all
    .filter((u) => isSince(u, changed))
    .map((u) => u.ways.find((w) => w.page === page))
    .filter((w) => w?.of === stepCount)
    .map((w) => new Set(w?.steps));
  return {
    used: all.length,
    good: count('good'),
    mixed: count('mixed'),
    bad: count('bad'),
    open: count(null),
    steps: Array.from({ length: stepCount }, (_, i) => ({
      followed: followed.filter((steps) => steps.has(i + 1)).length,
      of: followed.length,
    })),
  };
}

export const DAY_MS = 24 * 60 * 60 * 1000;

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[half]
    : (sorted[half - 1] + sorted[half]) / 2;
};
const twoDecimals = (n: number): number => Math.round(n * 100) / 100;

/** The euros of the work; null when not known. */
export const eurOf = ({ cost }: Pick<WayUse, 'cost'>): number | null =>
  cost?.eur ?? null;

/** A figure of the uses of a kind of like work, lowest first, and the place of each use among them. */
type Like = { values: number[]; places: Map<WayUse, number> };
const likeOf = (u: WayUse) => `${u.size ?? ''} ${u.by}`;
function likeWork(
  uses: Iterable<WayUse>,
  figure: (u: WayUse) => number | null,
): Map<string, Like> {
  const groups = new Map<string, { u: WayUse; value: number }[]>();
  for (const u of uses) {
    const value = figure(u);
    if (value === null || !wasLooked(u)) continue;
    const group = groups.get(likeOf(u));
    if (group) group.push({ u, value });
    else groups.set(likeOf(u), [{ u, value }]);
  }
  return new Map(
    [...groups].map(([key, group]) => {
      group.sort((a, b) => a.value - b.value);
      return [
        key,
        {
          values: group.map((g) => g.value),
          places: new Map(group.map((g, i) => [g.u, i])),
        },
      ];
    }),
  );
}

/** The median of the like work that is none of `mine`; null when that is too little to compare with. */
function middleWithout(
  { values, places }: Like,
  mine: readonly WayUse[],
): number | null {
  const skipped = mine
    .flatMap((u) => places.get(u) ?? [])
    .sort((a, b) => a - b);
  const count = values.length - skipped.length;
  if (count < WAY_FIGURES.comparables) return null;
  /** The value at a place among those that are left. */
  const left = (place: number): number => {
    let at = place;
    for (const skip of skipped) {
      if (skip > at) break;
      at++;
    }
    return values[at];
  };
  const half = count >> 1;
  return count % 2 ? left(half) : (left(half - 1) + left(half)) / 2;
}

/**
 * How many times the figure of like work that of a way's `own` uses is. Like work has the same size, or none either,
 * and was done by the same kind, a person or a bot. Each use is set beside the median of its like work without `mine`,
 * all uses of the way, when there is enough of that; the median of those uses is the `ratio`, null when they are too
 * few. `above`: whether that is clearly more, and most of the uses are above their like work too: a few dear ones do
 * not decide.
 */
function ratioOf(
  own: readonly WayUse[],
  mine: readonly WayUse[],
  { figure, like }: Compared,
): { ratio: number | null; above: boolean } {
  // Most ways are followed too seldom: nothing is compared then.
  if (own.length < WAY_FIGURES.uses) return { ratio: null, above: false };
  const groups = like();
  const middles = new Map<string, number | null>();
  const ratios = own.flatMap((u) => {
    const value = figure(u);
    if (value === null) return [];
    const key = likeOf(u);
    let middle = middles.get(key);
    if (middle === undefined) {
      const group = groups.get(key);
      middle = group ? middleWithout(group, mine) : null;
      middles.set(key, middle);
    }
    // Beside work that cost nothing, no number of times says anything.
    return middle ? [value / middle] : [];
  });
  if (ratios.length < WAY_FIGURES.uses) return { ratio: null, above: false };
  // Rounded before it is compared, so the state and the figure shown stay in step: up to just under 1.505 is not above.
  const ratio = twoDecimals(median(ratios));
  const steady =
    ratios.filter((r) => r > 1).length / ratios.length >= WAY_FIGURES.steady;
  return { ratio, above: ratio > WAY_FIGURES.ratio && steady };
}

/** A figure that is set beside that of like work, which is sorted at the first question. */
type Compared = {
  figure: (u: WayUse) => number | null;
  like: () => Map<string, Like>;
};
function compared(
  uses: Iterable<WayUse>,
  figure: Compared['figure'],
): Compared {
  let like: Map<string, Like> | undefined;
  return { figure, like: () => (like ??= likeWork(uses, figure)) };
}

/** The uses as the figures of every way are made from them (`wayFigures`), prepared once for all ways. */
export type PreparedUses = {
  /** Each piece of work once (`onePerWork`). */
  once: readonly WayUse[];
  /** Those in which one of the pages was followed; and those that were given one too. */
  followed: OnPages<WayUse>;
  touched: OnPages<WayUse>;
  /** Those of work that ended in the last `WAY_FIGURES.days`. */
  recent: ReadonlySet<WayUse>;
  cost: Compared;
  time: Compared;
};
export function prepareUses(uses: readonly WayUse[], now: Date): PreparedUses {
  const once = onePerWork(uses);
  const from = now.getTime() - WAY_FIGURES.days * DAY_MS;
  const recent = new Set(
    once.filter((u) => u.end !== null && timeOf(u.endAt ?? u.at) >= from),
  );
  return {
    once,
    followed: followedOn(once),
    touched: byPages(once, (u) => [
      ...u.ways.map((w) => w.page),
      ...(u.given ?? []),
    ]),
    recent,
    cost: compared(recent, eurOf),
    time: compared(recent, (u) => u.days ?? null),
  };
}

/**
 * The figures of the way on `page`, which last `changed` then. Its own work is that done since, also with the pages
 * `merged` into it; like work is all other work that was looked back at and followed none of these pages, though it was
 * given one: short work is not looked back at, and would make every way look dear. Both ended in the last
 * `WAY_FIGURES.days`. A use names a way as it was given then, so one that was given or followed a merged
 * page counts for this way.
 */
export function wayFigures(
  page: string,
  merged: readonly string[],
  { followed: followedBy, touched, recent, ...figures }: PreparedUses,
  changed: string | null,
): WayFigures {
  const pages = [page, ...merged];
  const mine = followedBy(pages);
  const own = usesSince(mine, changed).filter((u) => recent.has(u));
  const rounds = own.map((u) => u.rounds).filter(isKnown);
  const looked = usesSince(touched(pages), changed).filter(
    (u) => u.end !== null && wasLooked(u),
  );
  const follows = isOf(pages);
  // What none of these pages was followed in was given one, or it would not be here (`touched`).
  const others = looked.filter((u) => !follows(u));
  const cost = ratioOf(own, mine, figures.cost);
  const time = ratioOf(own, mine, figures.time);
  return {
    cost: cost.ratio,
    time: time.ratio,
    dear: cost.above,
    slow: time.above,
    rounds: rounds.length ? median(rounds) : null,
    given: looked.length,
    followed: looked.length - others.length,
    otherWay: {
      n: others.length,
      good: others.filter((u) => u.end === 'good').length,
    },
  };
}

/**
 * What the ends say of a way, whatever its work cost: doubtful when the last ends of work done since the way `changed`
 * are all bad, proven when enough work ended good, and being tried otherwise. Good ends of the pages `merged` into it
 * count too; bad ones never make it doubtful: they were of other words, and a person may have answered them there.
 * `once`: each piece of work once; those of other ways may be left out.
 */
function stateByEnds(
  once: readonly WayUse[],
  page: string,
  changed: string | null,
  merged: readonly string[],
): 'trying' | 'proven' | 'doubtful' {
  const last = once
    .filter((u) => u.end !== null && isOf([page])(u) && isSince(u, changed))
    .sort((a, b) => timeOf(a.endAt ?? a.at) - timeOf(b.endAt ?? b.at))
    .slice(-WAY_RECORD.doubt);
  if (last.length === WAY_RECORD.doubt && last.every((u) => u.end === 'bad'))
    return 'doubtful';
  const follows = isOf([page, ...merged]);
  const good = once.filter((u) => u.end === 'good' && follows(u)).length;
  return good >= WAY_RECORD.proven ? 'proven' : 'trying';
}

/**
 * What a person set, else what the ends say (`stateByEnds`); one that would be proven is costly when its work is clearly
 * dearer or slower than like work, as its `figures` (`wayFigures`) say.
 * `once`: each piece of work once (`onePerWork`); those of other ways may be left out (`PreparedUses.followed`).
 */
export function wayState(
  set: 'pinned' | 'removed' | null,
  once: readonly WayUse[],
  page: string,
  changed: string | null,
  merged: readonly string[],
  figures: WayFigures,
): WayState {
  if (set) return set;
  const state = stateByEnds(once, page, changed, merged);
  if (state !== 'proven') return state;
  return figures.dear || figures.slow ? 'costly' : 'proven';
}

const WEEK_MS = 7 * DAY_MS;

/**
 * What changed in the 7 days before `now`: `ways` as `readWays` gives them, from these uses and sightings. A review
 * speaks of a way the brain had when other work saw or used it before; else it is what brought the way in.
 */
export function waysWeek(
  ways: readonly WayRow[],
  uses: readonly WayUse[],
  sightings: readonly Sighting[],
  now: Date,
): WaysWeek {
  const since = now.getTime() - WEEK_MS;
  const once = onePerWork(uses);
  const followed = followedOn(once);
  const followedBefore = followedOn(
    once.map((u) =>
      timeOf(u.endAt) > since ? { ...u, end: null, endAt: null } : u,
    ),
  );
  const seen = byPages(sightings, (s) => s.ways);
  const reviews = byPages(
    sightings.filter((s) => s.from === 'review' && timeOf(s.at) > since),
    (s) => s.ways,
  );
  const week: WaysWeek = { proven: [], doubtful: [], cameBack: [] };
  for (const w of ways) {
    // A merged way is removed, and counts for the way it went into (`merged`).
    if (!isLive(w)) continue;
    const pages = [w.page, ...w.merged];
    // By the ends alone: work that was accepted but costly a week ago did not become proven since.
    if (
      (w.state === 'proven' || w.state === 'doubtful') &&
      stateByEnds(followedBefore(pages), w.page, w.changed, w.merged) !==
        w.state
    )
      week[w.state].push(w.page);
    const spoke = reviews(pages);
    if (!spoke.length) continue;
    const earlier = [...seen(pages), ...followed(pages)].map((e) => ({
      work: e.work,
      at: timeOf(e.at),
    }));
    const back = spoke.filter((s) => {
      const at = timeOf(s.at);
      return earlier.some((e) => e.work !== s.work && e.at < at);
    });
    const times = new Set(back.map((s) => s.work)).size;
    if (times) week.cameBack.push({ page: w.page, times });
  }
  return week;
}

/** What a sighting keeps of the install id. */
export const installPart = (install: string): string => install.slice(0, 8);

/**
 * What a review showed has a file of its own beside what the same work's sessions showed: only that one says of which
 * ways a reviewer spoke. No work's key holds a dot.
 */
export const sightingFile = (
  work: string,
  install: string,
  from: Sighting['from'] = 'finish',
): string =>
  `${WAYS_DIR}${work}-${installPart(install)}${from === 'review' ? '.review' : ''}.json`;

export const useFile = (work: string, install: string): string =>
  `${WAY_USES_DIR}${work}-${installPart(install)}.json`;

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
