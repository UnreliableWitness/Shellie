import {
  cleanSteps,
  ratioWords,
  sameSteps,
  WAY_FIGURES,
  WAY_LIMITS,
  wayLine,
  whenOf,
  type RatioWords,
  type WayFigures,
  type WayRecord,
  type WayRow,
  type WayState,
  type WayStep,
  type WaysWeek,
  type WayWords,
} from '../../../../shared/ways';
import { plural } from '../../../../shared/text';

/** A way's heading: the sentence its `when` completes. Never its title. */
export const whenLine = (w: { when: string }): string => {
  const when = whenOf(w.when);
  return when ? `When ${when}` : 'A way that does not say when it applies';
};

/** How a way ends as it stands after "Ends well when". */
export const endsOf = (s: string): string =>
  wayLine(s, WAY_LIMITS.ends).replace(/^(?:ends well )?when\s+/i, '');

const STATE_WORDS: Record<Exclude<WayState, 'costly'>, string> = {
  pinned: 'Pinned',
  proven: 'Proven',
  trying: 'Worth trying',
  doubtful: 'Doubtful: not given to agents',
  removed: 'Removed',
};

/** What a card says of its way's state; of a costly one in what it is. */
export function stateLine({
  state,
  figures: { dear, slow },
}: Pick<WayRow, 'state' | 'figures'>): string {
  if (state !== 'costly') return STATE_WORDS[state];
  if (dear && slow) return 'Accepted, but dear and slow';
  return slow ? 'Accepted, but slow' : 'Accepted, but dear';
}

const COSTS: Record<RatioWords, string> = {
  less: 'Costs less than similar work.',
  'about the same': 'Costs about what similar work costs.',
  'about one and a half times':
    'Costs about one and a half times what similar work costs.',
  'about twice': 'Costs about twice what similar work costs.',
  'more than twice': 'Costs more than twice what similar work costs.',
};
/** Each with the word that goes before what it is compared with. */
const TAKES: Record<RatioWords, readonly [string, string]> = {
  less: ['Takes less time', 'than'],
  'about the same': ['Takes about as long', 'as'],
  'about one and a half times': [
    'Takes about one and a half times as long',
    'as',
  ],
  'about twice': ['Takes about twice as long', 'as'],
  'more than twice': ['Takes more than twice as long', 'as'],
};

/** What the work of a way costs and how long it takes beside like work, a sentence each; null when neither is known. */
export function figuresLine({
  cost,
  time,
}: Pick<WayFigures, 'cost' | 'time'>): string | null {
  const said: string[] = [];
  if (cost !== null) said.push(COSTS[ratioWords(cost)]);
  if (time !== null) {
    const [words, than] = TAKES[ratioWords(time)];
    // After the cost it is clear what it is compared with.
    said.push(cost === null ? `${words} ${than} similar work.` : `${words}.`);
  }
  return said.length ? said.join(' ') : null;
}

/** How work that was given the way and went another way ended; null when it is too little to say so. */
export const otherWayLine = ({
  otherWay: { n, good },
}: Pick<WayFigures, 'otherWay'>): string | null =>
  n < WAY_FIGURES.otherWay
    ? null
    : `Given to ${plural(n, 'task')} that went another way; ${good || 'none'} of them ended well.`;

/** In how many tasks a way was used and how those ended; an end no task had is left out. */
export function recordLine(r: WayRecord): string {
  if (!r.used) return 'Not used in a task yet.';
  const parts: [number, string][] = [
    [r.good, r.good === 1 ? 'accepted as it was' : 'accepted as they were'],
    [r.mixed, 'after changes'],
    [r.bad, 'not accepted'],
    [r.open, 'still open'],
  ];
  const said = parts
    .filter(([n]) => n > 0)
    .map(([n, words]) => `${n} ${words}`);
  return `Used in ${plural(r.used, 'task')}: ${said.join(', ')}.`;
}

/** What changed in the last 7 days, in ways; what no way did is left out, and null is said of a week without any. */
export function weekLine({
  proven,
  doubtful,
  cameBack,
}: WaysWeek): string | null {
  const ways = (n: number) => plural(n, 'way');
  const said = [
    ...(proven.length ? [`${ways(proven.length)} became proven`] : []),
    ...(doubtful.length
      ? [
          `${proven.length ? doubtful.length : ways(doubtful.length)} became doubtful`,
        ]
      : []),
    ...(cameBack.length
      ? [`feedback came back on ${ways(cameBack.length)}`]
      : []),
  ];
  return said.length ? `This week: ${said.join(', ')}.` : null;
}

/** A step being changed: `key` tells it apart while it moves. */
export type DraftStep = WayStep & { key: number };
/** Words being changed, and where the cursor is in them (`caret` null: at the end). */
export type WayDraft = {
  when: string;
  steps: DraftStep[];
  ends: string;
  at: { field: string; caret: number | null };
};

export const emptyStep = (steps: readonly DraftStep[]): DraftStep => ({
  key: Math.max(0, ...steps.map((s) => s.key)) + 1,
  do: '',
  needs: '',
  outside: false,
});

const draftOf = (w: WayWords): WayDraft => ({
  when: whenOf(w.when),
  steps: w.steps.length
    ? w.steps.map((s, key) => ({ ...s, key }))
    : [emptyStep([])],
  ends: endsOf(w.ends),
  at: { field: 'when', caret: null },
});

/** The words as they are sent: on one line each, without steps that say nothing. */
export const cleanWords = (w: WayWords): WayWords => ({
  when: whenOf(w.when),
  steps: cleanSteps(w.steps),
  ends: endsOf(w.ends),
});

export const sameWords = (a: WayWords, b: WayWords): boolean =>
  JSON.stringify(cleanWords(a)) === JSON.stringify(cleanWords(b));

const sameStep = (a: WayStep, b: WayStep) => sameSteps([a], [b]);
const sameDo = (a: WayStep, b: WayStep) =>
  sameStep(
    { ...a, needs: '', outside: false },
    { ...b, needs: '', outside: false },
  );

/** What differs between a way's steps and those proposed: a mark per step, null for one that stays. */
export function stepMarks(now: WayStep[], proposed: WayStep[]) {
  const left = now.map((s) =>
    proposed.some((p) => sameDo(s, p)) ? null : 'Left out',
  );
  const changed = proposed.map((p) =>
    now.some((s) => sameStep(s, p))
      ? null
      : now.some((s) => sameDo(s, p))
        ? 'Changed'
        : 'New',
  );
  const moved =
    now.length === proposed.length &&
    ![...left, ...changed].some(Boolean) &&
    !sameSteps(now, proposed);
  return { left, changed, moved };
}

/** What the words still lack, in plain words; null when they can be kept. */
export function lacking(w: WayWords): string | null {
  if (!whenOf(w.when)) return 'Say when it applies.';
  // Left out, what it needs would be lost without a word.
  const half = w.steps.findIndex(
    (s) => !s.do.trim() && (s.needs.trim() || s.outside),
  );
  if (half >= 0) return `Say what to do in step ${half + 1}.`;
  return cleanSteps(w.steps).length ? null : 'A way needs at least one step.';
}

/** Changes the draft of `key`, or starts one from the words as they are; null ends it. */
export function changeDraft(
  drafts: ReadonlyMap<string, WayDraft>,
  key: string,
  from: WayWords,
  patch: Partial<WayDraft> | null,
): ReadonlyMap<string, WayDraft> {
  const next = new Map(drafts);
  if (patch) next.set(key, { ...(drafts.get(key) ?? draftOf(from)), ...patch });
  else next.delete(key);
  return next;
}
