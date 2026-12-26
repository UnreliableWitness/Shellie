import {
  cleanSteps,
  exampleOf,
  otherWayWords,
  ratioWords,
  sameSteps,
  WAY_LIMITS,
  WAY_RECORD,
  wayLine,
  whenOf,
  type RatioWords,
  type WayFigures,
  type WayMoment,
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

/** When in a piece of work a way is given, as a person picks it. */
export const MOMENT_WORDS: Record<WayMoment, string> = {
  cause: 'Finding the cause',
  call: 'Calling another system',
  code: 'Writing the code',
  tests: 'Writing the tests',
  review: 'Before the review',
};
export const NO_MOMENT = 'Whenever it fits the work item';
export const momentWords = (m: WayMoment | null | undefined): string =>
  m ? MOMENT_WORDS[m] : NO_MOMENT;

/** What a row says of its way's state. */
export const STATE_WORDS: Record<WayState, string> = {
  pinned: 'Your rule',
  proven: 'Proven',
  trying: 'Being tried',
  costly: 'Works, but costly',
  doubtful: 'Doubtful',
  removed: 'Removed',
};

/** What a way's state means for agents, and what a person can do when it goes badly. */
export function aboutLine({
  state,
  figures: { dear, slow },
}: Pick<WayRow, 'state' | 'figures'>): string {
  switch (state) {
    case 'pinned':
      return 'This is a rule: agents follow these steps.';
    case 'proven':
      return 'Agents get it as an idea: they may take a better route and say why.';
    case 'trying':
      return `Agents get it as an idea. It becomes proven after ${WAY_RECORD.proven} accepted tasks that used it.`;
    case 'costly':
      return `The work was accepted, but it ${
        dear && slow
          ? 'costs clearly more and takes clearly longer than'
          : slow
            ? 'takes clearly longer than'
            : 'costs clearly more than'
      } similar work. Agents still get it, last. Change its steps, make it a rule to keep it as it is, or remove it.`;
    case 'doubtful':
      return `The last ${WAY_RECORD.doubt} tasks that used it were not accepted, so agents no longer get it. Change it, make it a rule to give it again, or remove it.`;
    case 'removed':
      return 'Agents do not get it. It is kept so Shellie does not propose it again.';
  }
}

/** The four lists of ways a person can choose from. */
export type WayGroup = 'given' | 'decide' | 'rules' | 'removed';
export const groupOf = (state: WayState): WayGroup =>
  state === 'pinned'
    ? 'rules'
    : state === 'removed'
      ? 'removed'
      : state === 'costly' || state === 'doubtful'
        ? 'decide'
        : 'given';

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
  otherWay,
}: Pick<WayFigures, 'otherWay'>): string | null =>
  otherWayWords(otherWay, (n) => `Given to ${plural(n, 'task')} that`);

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

const COST_OF: Record<RatioWords, string> = {
  less: 'Less than the cost',
  'about the same': 'About the cost',
  'about one and a half times': 'About one and a half times the cost',
  'about twice': 'About twice the cost',
  'more than twice': 'More than twice the cost',
};

/** A way's record in a few words, for its row; the whole of it stands under the row (`recordLine`, `figuresLine`). */
export function shortRecord({
  state,
  record: { used, good, mixed, bad },
  figures: { cost, time, dear, slow },
}: Pick<WayRow, 'state' | 'record' | 'figures'>): string {
  if (state === 'costly') {
    const said = [
      ...(dear && cost !== null
        ? [`${COST_OF[ratioWords(cost)]} of similar work`]
        : []),
      ...(slow && time !== null
        ? [`${TAKES[ratioWords(time)].join(' ')} similar work`]
        : []),
    ];
    if (said.length === 2)
      return `${said[0]}, and ${TAKES[ratioWords(time ?? 0)][0].toLowerCase()}`;
    if (said.length) return said[0];
  }
  if (!used) return 'Not used yet';
  if (state === 'doubtful' && bad)
    return `${bad} of ${plural(used, 'task')} not accepted`;
  const accepted = good + mixed;
  const of = `Used in ${plural(used, 'task')}`;
  if (!accepted) return `${of}, none accepted${bad ? '' : ' yet'}`;
  if (accepted < used) return `${of}, ${accepted} accepted`;
  return `${of}, ${used === 1 ? '' : 'all '}accepted`;
}

/** The ways agents get, counted by the list each is in; a list without any is left out. */
export function givenLine(ways: readonly Pick<WayRow, 'state'>[]): string {
  const count = (...states: WayState[]) =>
    ways.filter((w) => states.includes(w.state)).length;
  const ideas = count('proven', 'trying');
  const rules = count('pinned');
  const costly = count('costly');
  return [
    ...(ideas ? [plural(ideas, 'idea')] : []),
    ...(rules ? [plural(rules, 'rule')] : []),
    ...(costly ? [`${costly} costly`] : []),
  ].join(', ');
}

/** What changed in the last 7 days, counted in ways; what no way did is left out, and null is said of a week without any. */
export function weekLine({
  proven,
  doubtful,
  cameBack,
}: WaysWeek): string | null {
  const said = [
    ...(proven.length ? [`${proven.length} became proven`] : []),
    ...(doubtful.length ? [`${doubtful.length} became doubtful`] : []),
    ...(cameBack.length
      ? [`feedback came back on ${cameBack.length} of them`]
      : []),
  ];
  return said.length ? `Last week: ${said.join(', ')}.` : null;
}

/** A step being changed: `key` tells it apart while it moves. */
export type DraftStep = WayStep & { key: number };
/** Words being changed, and where the cursor is in them (`caret` null: at the end). */
export type WayDraft = {
  when: string;
  steps: DraftStep[];
  ends: string;
  moment: WayMoment | null;
  example: string;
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
  moment: w.moment ?? null,
  example: w.example ?? '',
  at: { field: 'when', caret: null },
});

/** The words as they are sent: on one line each, without steps that say nothing. */
export const cleanWords = (w: WayWords): WayWords => ({
  when: whenOf(w.when),
  steps: cleanSteps(w.steps),
  ends: endsOf(w.ends),
  moment: w.moment ?? null,
  example: exampleOf(w.example) ?? null,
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
  if (w.example?.trim() && !exampleOf(w.example))
    return 'Give the example as a path in the repository, such as src/orders.test.ts.';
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
