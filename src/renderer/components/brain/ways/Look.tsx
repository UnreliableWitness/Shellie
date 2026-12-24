import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { plural } from '../../../../shared/text';
import {
  whenOf,
  type WayRow,
  type WaysView,
  type WayWords,
} from '../../../../shared/ways';
import { api } from '../../../api';
import { HelpTip } from '../../ui/HelpTip';
import { trackBrain } from '../brainActions';
import {
  reviewRows,
  rowStates,
  tickRow,
  type ReviewRow,
  type RowState,
} from './reviewRows';
import {
  lookNow,
  settled,
  updateLook,
  useLook,
  useWayDraft,
  type LookState,
} from './lookStore';
import { useWaysAct } from './useWays';
import { useOpener, WayForm } from './WayForm';
import { SeenIn, UsedIn, Worded, WayText } from './WayText';
import {
  cleanWords,
  lacking,
  sameWords,
  stepMarks,
  whenLine,
} from './wayWords';

const NONE: WayRow[] = [];

/** Each group with a line under its name, or a tip beside it. */
const LISTS: readonly [
  ReviewRow['kind'],
  string,
  string | null,
  (string | null)?,
][] = [
  ['new', 'New', null],
  [
    'change',
    'Proposed changes',
    'A tick replaces the way the brain has with the one proposed.',
  ],
  [
    'merge',
    'Make one way of these',
    null,
    'The other ways are kept as removed pages. What was seen and used of them counts for the way that stays. You can put one back from Removed.',
  ],
  [
    'again',
    'Already in the brain, seen again',
    'A tick counts these tasks for it.',
  ],
];

/**
 * What waits for a person's look, a row per way: only what was seen again starts ticked, and only what is ticked goes
 * into the brain, in the words the person made of it. A row they never touched is neither kept nor dropped.
 */
export function Look({
  brainId,
  view,
  shown,
  reread,
  onDone,
}: {
  brainId: string;
  view: WaysView;
  /** The tab is in front: the look opens the first time it is, with something to look at. */
  shown: boolean;
  reread: () => Promise<void>;
  /** Nothing is left to look at: the keyboard has no place here any more. */
  onDone: () => void;
}) {
  const { rows, removed } = useMemo(
    () => reviewRows(view.staged, view.ways),
    [view.staged, view.ways],
  );
  // Not the drafts: each form reads its own, so typing in one draws nothing else again.
  const opened = useLook(brainId, (l) => l.opened);
  const ticks = useLook(brainId, (l) => l.ticks);
  const words = useLook(brainId, (l) => l.words);
  const sent = useLook(brainId, (l) => l.sent);
  // Before it is painted: a row never shows a tick it does not have.
  useLayoutEffect(
    () => updateLook(brainId, (was) => settled(was, rows, shown)),
    [brainId, rows, shown, opened, ticks, words, sent],
  );
  const { busy, error, run } = useWaysAct(reread);
  /** The button was pressed though a ticked row lacks words. */
  const [tried, setTried] = useState(false);
  /** What was to be kept, once main said that some of it still waits. */
  const [asked, setAsked] = useState<{ kept: ReviewRow[]; left: number }>();
  const [waits, setWaits] = useState<Waits>();
  // The list was read again by then: what is on it tells which rows wait. Said once, not again for a later list.
  useEffect(() => {
    if (!asked) return;
    setWaits(waitsOf(asked.kept, asked.left, rows));
    setAsked(undefined);
  }, [asked, rows]);
  const id = useId();
  const shows = view.staged.length > 0;
  const states = useMemo(
    () => rowStates(rows, opened ?? new Map(), ticks),
    [rows, opened, ticks],
  );
  /** Per row the way as the brain has it, and the ways a merge would fold into it. */
  const pagesOf = useMemo(() => {
    const byPage = new Map(view.ways.map((w) => [w.page, w]));
    return new Map(
      rows.map((r) => [
        r.key,
        {
          now: byPage.get(r.page ?? '') ?? null,
          others: r.drop.flatMap((page) => byPage.get(page) ?? []),
        },
      ]),
    );
  }, [rows, view.ways]);
  const onTick = useCallback(
    (r: ReviewRow, on: boolean | null) =>
      updateLook(brainId, (was) => ({
        ...was,
        ticks: tickRow(rows, was.ticks, r, on),
      })),
    [brainId, rows],
  );
  const onWords = useCallback(
    (r: ReviewRow, w: WayWords) =>
      updateLook(brainId, (was) => {
        const state = rowStates(rows, was.opened ?? new Map(), was.ticks).get(
          r.key,
        );
        return {
          ...was,
          words: new Map(was.words).set(r.key, w),
          // Who read and changed one nobody had ticked or unticked wants it.
          ticks: ['open', 'late', 'waited'].includes(state ?? '')
            ? tickRow(rows, was.ticks, r, true)
            : was.ticks,
        };
      }),
    [brainId, rows],
  );
  /** Those a person can tick now. */
  const open = rows.filter((r) => !r.lost && states.get(r.key) !== 'held');
  const inState = (state: RowState) =>
    rows.filter((r) => states.get(r.key) === state);
  const kept = inState('ticked');
  const late = inState('late');
  const waited = inState('waited');
  // Any other is neither kept nor dropped until a person ticks or unticks it.
  const dropped = inState('unticked');
  // Ways that were removed go along with the rest, or by themselves when they are all there is.
  const canSend =
    kept.length + dropped.length > 0 ||
    (rows.length === 0 && removed.length > 0);
  const heading = useRef<HTMLHeadingElement>(null);
  const pressed = useRef(false);
  // The button can go with what it sent: the keyboard goes to the heading, or on when the whole look went.
  useEffect(() => {
    if (!pressed.current) return;
    if (!canSend && document.activeElement === document.body) {
      if (heading.current) heading.current.focus();
      else onDone();
    }
    if (!canSend || !busy) pressed.current = false;
  }, [canSend, busy, onDone]);

  const accept = async () => {
    if (busy) return;
    setTried(true);
    const now = lookNow(brainId);
    if (unfinishedOf(kept, now)) return;
    setWaits(undefined);
    pressed.current = true;
    const keep = kept.flatMap((r) =>
      r.ids.map((way) => {
        const own = wordsOf(r, now);
        return way === r.key && !sameWords(own, r)
          ? { id: way, way: cleanWords(own) }
          : { id: way };
      }),
    );
    const drop = [...dropped.flatMap((r) => r.ids), ...removed];
    let left = 0;
    const ok = await run('ways-accept', async () => {
      ({ left } = await api().invoke('brain:ways:accept', brainId, keep, drop));
    });
    if (!ok) return;
    const keys = [...kept, ...dropped].map((r) => r.key);
    updateLook(brainId, (was) => ({
      ...was,
      sent: new Set([...was.sent, ...keys]),
    }));
    setTried(false);
    if (left > 0) setAsked({ kept, left });
  };

  const said = waits && <StillWaits waits={waits} rows={rows} />;
  if (!shows) return said ?? null;
  return (
    <section className="brain-card" aria-labelledby={id}>
      <h2 id={id} ref={heading} tabIndex={-1}>
        Waits for your look
      </h2>
      <p>
        {rows.length > 0
          ? 'Read each way and tick the ones to keep. Check that no step names a customer, a person or a real record: what you tick is shared with everyone who uses this brain. A way from a review comes from what a colleague wrote on a pull request.'
          : 'The sessions showed only ways that were removed from the brain.'}
      </p>
      {LISTS.map(([kind, name, note, tip]) => {
        const of = rows.filter((r) => r.kind === kind);
        return (
          of.length > 0 && (
            <div key={kind} className="brain-ways-list">
              <div>
                <h3 id={`${id}-${kind}`}>{name}</h3>
                {tip && (
                  <HelpTip label={name}>
                    <p>{tip}</p>
                  </HelpTip>
                )}
              </div>
              {note && <p className="muted small">{note}</p>}
              <ul
                className="brain-ways-review"
                aria-labelledby={`${id}-${kind}`}
              >
                {of.map((r) => (
                  <LookRow
                    key={r.key}
                    brainId={brainId}
                    row={r}
                    now={pagesOf.get(r.key)?.now ?? null}
                    others={pagesOf.get(r.key)?.others ?? NONE}
                    words={words.get(r.key) ?? r}
                    onWords={onWords}
                    state={states.get(r.key) ?? 'unticked'}
                    late={!!opened && !opened.has(r.key) && !ticks.has(r.key)}
                    onTick={onTick}
                  />
                ))}
              </ul>
            </div>
          )
        );
      })}
      <div className="brain-ways-accept">
        {tried && <Unfinished brainId={brainId} kept={kept} />}
        {error && (
          <p className="brain-error small" role="alert">
            {error}
          </p>
        )}

        {said}
        {late.length > 0 && (
          <p className="muted small" role="status">
            {late.length === 1
              ? '1 way came in since you opened this. It stays here until you tick it or leave it out.'
              : `${late.length} ways came in since you opened this. They stay here until you tick them or leave them out.`}
          </p>
        )}
        {waited.length > 0 && (
          <p className="muted small" role="status">
            {waited.length === 1
              ? '1 change waited for the one before it. It stays here until you tick it or leave it out.'
              : `${waited.length} changes waited for the one before them. They stay here until you tick them or leave them out.`}
          </p>
        )}
        <div className="brain-ways-line">
          {canSend && (
            <button
              type="button"
              className="btn btn-primary"
              aria-disabled={busy !== null || undefined}
              onClick={() => void accept()}
            >
              {kept.length > 0
                ? 'Add to the brain'
                : rows.length === 0
                  ? 'Leave them out'
                  : dropped.length < rows.length
                    ? 'Leave out what you marked'
                    : 'Leave all of them out'}
            </button>
          )}
          {open.length > 0 && (
            <span className="muted small">
              {`${kept.length} of ${open.length} ticked`}
              <HelpTip label="What is ticked">
                <p>
                  How many of the ways listed here go into the brain. A way
                  found in more than one task counts once. A change that you are
                  asked about after another is not counted, nor is a row that is
                  no longer possible.
                </p>
                <p>
                  A way you leave out is gone for good. Shellie will not propose
                  a way for the same situation again on this computer. One you
                  have not touched stays here.
                </p>
              </HelpTip>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

type Worked = Pick<LookState, 'drafts' | 'words'>;
/** The words a tick sends: those of the open form, else those a person kept, else as they were found. */
const wordsOf = (r: ReviewRow, { drafts, words }: Worked): WayWords =>
  drafts.get(r.key) ?? words.get(r.key) ?? r;
/** The first ticked row that lacks words. */
const unfinishedOf = (kept: ReviewRow[], look: Worked) =>
  kept.find((r) => hasWords(r) && lacking(wordsOf(r, look)));

/** Which ticked row lacks words, and what; follows what is typed. */
function Unfinished({ brainId, kept }: { brainId: string; kept: ReviewRow[] }) {
  const drafts = useLook(brainId, (l) => l.drafts);
  const words = useLook(brainId, (l) => l.words);
  const row = unfinishedOf(kept, { drafts, words });
  if (!row) return null;
  return (
    <p className="brain-error small" role="alert">
      <Worded text={whenLine(row)} />
      {`: ${lacking(wordsOf(row, { drafts, words }))} Or untick it.`}
    </p>
  );
}

/** What was to be kept and still waits: the rows on the list, and `away`, those main does not list. */
type Waits = { listed: string[]; away: string[]; awayCount: number };

/** Main counts staged ways, a person sees rows. */
function waitsOf(kept: ReviewRow[], left: number, rows: ReviewRow[]): Waits {
  const on = new Set(rows.map((r) => r.key));
  const listed = kept.filter((k) => on.has(k.key));
  const away = kept.filter((k) => !on.has(k.key)).map((k) => k.key);
  const ids = listed.reduce((n, r) => n + r.ids.length, 0);
  return {
    listed: listed.map((r) => r.key),
    away,
    awayCount: Math.min(Math.max(left - ids, 0), away.length),
  };
}

function StillWaits({ waits, rows }: { waits: Waits; rows: ReviewRow[] }) {
  const on = (key: string) => rows.some((r) => r.key === key);
  const back = waits.awayCount ? waits.away.filter(on).length : 0;
  const here = waits.listed.filter(on).length + back;
  // Of a page that cannot be read now: main lists it again once it can be.
  const away = Math.max(waits.awayCount - back, 0);
  const wait = (n: number) => plural(n, 'way still waits', 'ways still wait');
  if (!here && !away) return null;
  return (
    <p role="status">
      {here > 0 && `${wait(here)}: try again.`}
      {here > 0 && away > 0 && ' '}
      {away > 0 &&
        `${wait(away)}: the page in the brain could not be read. It shows here again once it can be.`}
    </p>
  );
}

/** Whether a row has words a person can change before it goes in. */
const hasWords = (r: ReviewRow): boolean =>
  !r.lost && (r.kind === 'new' || r.kind === 'change');

/** Where a row comes from: the tasks it was seen in, the reviews that asked for it, the weekly look. */
const From = ({ row: { tasks, reviews, weekly } }: { row: ReviewRow }) => (
  <div className="brain-ways-from">
    {tasks.length > 0 && <SeenIn tasks={tasks} named />}
    {reviews.length > 0 && (
      <span className="muted small">
        {`From the review of: ${reviews.map((r) => r.title).join(', ')}`}
      </span>
    )}
    {weekly && (
      <span className="muted small">From the weekly look at the ways</span>
    )}
  </div>
);

/** A way that would be folded into another. */
function Other({ way }: { way: WayRow }) {
  const id = useId();
  return (
    <li aria-labelledby={id}>
      <p id={id}>
        <Worded text={whenLine(way)} />
      </p>
      <UsedIn record={way.record} />
      <details className="brain-ways-steps">
        <summary className="muted small">Show steps</summary>
        <WayText steps={way.steps} ends={way.ends} />
      </details>
    </li>
  );
}

const LookRow = memo(function LookRow({
  brainId,
  row,
  now,
  others,
  words,
  onWords,
  state,
  late,
  onTick,
}: {
  brainId: string;
  row: ReviewRow;
  /** The way as the brain has it. */
  now: WayRow | null;
  /** The ways a merge would fold into it. */
  others: WayRow[];
  words: WayWords;
  onWords: (row: ReviewRow, words: WayWords) => void;
  state: RowState;
  /** It came in after the look was opened, and was not touched yet. */
  late: boolean;
  /** Null takes back what they said. */
  onTick: (row: ReviewRow, on: boolean | null) => void;
}) {
  const [draft, onDraft] = useWayDraft(brainId, row.key, row);
  const id = useId();
  const opener = useOpener(draft !== null);
  const { kind, lost } = row;
  const change = kind === 'change' ? now : null;
  const noted = state === 'held' || state === 'waited' || late || lost;
  const otherWhen = change && whenOf(change.when) !== whenOf(words.when);
  const marks = change && stepMarks(change.steps, (draft ?? words).steps);
  const own = draft ? (
    <WayForm
      draft={draft}
      labelledBy={id}
      onDraft={onDraft}
      save="Done"
      onSave={(w) => {
        onWords(row, w);
        onDraft(null);
      }}
      onCancel={() => onDraft(null)}
    />
  ) : (
    <>
      {otherWhen && (
        <p>
          <Worded text={whenLine(words)} />
        </p>
      )}
      <WayText steps={words.steps} ends={words.ends} marks={marks?.changed} />
      {marks?.moved && (
        <p className="muted">The same steps, in another order.</p>
      )}
      {change?.ends && !words.ends && (
        <p className="muted">It no longer says how it ends well.</p>
      )}
    </>
  );
  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={state === 'ticked'}
          disabled={state === 'held' || lost}
          aria-describedby={noted ? `${id}-note` : undefined}
          onChange={(e) => onTick(row, e.target.checked)}
        />
        <strong id={id}>
          <Worded text={whenLine(change ?? words)} />
        </strong>
      </label>
      <div className="brain-ways-found">
        {row.own && (
          <p>
            {row.own === 'bot'
              ? "A bot's own route. Nobody asked for it; its pull request was merged without a change asked. Read each step."
              : "The agent's own route. You did not ask for it; its pull request was merged without a change asked. Read each step."}
          </p>
        )}
        {noted && (
          <p id={`${id}-note`} className="small">
            {late && (
              <span className="tag tag-warn">New since you opened this</span>
            )}
            {state === 'waited' && (
              <span className="tag tag-warn">
                Waited for the change before it
              </span>
            )}
            {late && state === 'held' && ' '}
            {state === 'held' &&
              'Only one change of a way is taken at a time. You are asked about this one after.'}
            {lost && (late || state === 'waited') && ' '}
            {lost &&
              (kind === 'merge' ? (
                <span className="tag tag-warn">No longer possible</span>
              ) : (
                'This change was for a way that has since been folded into another.'
              ))}
          </p>
        )}
        {kind === 'merge' && (
          <>
            {now && (
              <>
                <WayText steps={now.steps} ends={now.ends} />
                <UsedIn record={now.record} />
              </>
            )}
            {others.length > 0 && (
              <>
                <p id={`${id}-others`}>Would be folded into it:</p>
                <ul
                  className="brain-ways-others"
                  aria-labelledby={`${id}-others`}
                >
                  {others.map((w) => (
                    <Other key={w.page} way={w} />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
        {change && !lost && (
          <div className="brain-ways-beside">
            <div role="group" aria-label="As the brain has it">
              <h4 className="muted small">As the brain has it</h4>
              {otherWhen && (
                <p>
                  <Worded text={whenLine(change)} />
                </p>
              )}
              <WayText
                steps={change.steps}
                ends={change.ends}
                marks={marks?.left}
              />
            </div>
            <div role="group" aria-label="As proposed">
              <h4 className="muted small">As proposed</h4>
              {own}
            </div>
          </div>
        )}
        {kind === 'new' && own}
        <div className="brain-way-foot">
          <From row={row} />
          {hasWords(row) && !draft && (
            <button
              ref={opener}
              type="button"
              className="btn btn-sm btn-ghost"
              aria-describedby={id}
              onClick={() => {
                trackBrain('ways-look-edit');
                onDraft({});
              }}
            >
              Change the words
            </button>
          )}
          {kind !== 'again' && state === 'unticked' && (
            <span className="muted small">Left out</span>
          )}
          {/* One button for both, so the keyboard stays on it. */}
          {kind !== 'again' && (
            <button
              id={`${id}-out`}
              type="button"
              className="btn btn-sm btn-ghost"
              aria-labelledby={`${id}-out ${id}`}
              onClick={() => onTick(row, state === 'unticked' ? null : false)}
            >
              {state === 'unticked' ? 'Undo' : 'Leave out'}
            </button>
          )}
        </div>
      </div>
    </li>
  );
});
