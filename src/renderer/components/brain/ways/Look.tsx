import { useEffect, useId, useRef, useState } from 'react';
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
  firstTicks,
  reviewRows,
  rowStates,
  tickRow,
  type ReviewRow,
  type RowState,
  type Ticks,
} from './reviewRows';
import { useWaysAct } from './useWays';
import { useOpener, WayForm } from './WayForm';
import { SeenIn, Worded, WayText } from './WayText';
import {
  cleanWords,
  lacking,
  sameWords,
  stepMarks,
  whenLine,
  type Drafts,
  type WayDraft,
} from './wayWords';

/** What a person made of the words of staged ways, by staged id. */
export type LookedWords = ReadonlyMap<string, WayWords>;

const LISTS: readonly [ReviewRow['kind'], string, string | null][] = [
  ['new', 'New', null],
  [
    'change',
    'Proposed changes',
    'A tick replaces the way the brain has with the one proposed.',
  ],
  [
    'again',
    'Already in the brain, seen again',
    'A tick counts these tasks for it.',
  ],
];

/**
 * What waits for a person's look, a row per way: what was there when it opened is ticked, and only what stays
 * ticked goes into the brain, in the words the person made of it.
 */
export function Look({
  brainId,
  view,
  drafts,
  words,
  onWords,
  shown,
  reread,
  onDone,
}: {
  brainId: string;
  view: WaysView;
  drafts: Drafts;
  words: LookedWords;
  onWords: (id: string, words: WayWords) => void;
  /** The tab is in front: the look opens the first time it is, with something to look at. */
  shown: boolean;
  reread: () => Promise<void>;
  /** Nothing is left to look at: the keyboard has no place here any more. */
  onDone: () => void;
}) {
  const { rows, removed } = reviewRows(view.staged, view.ways);
  /** The rows the look opened with and their ticks; null until a person can see any, and once the list is empty. */
  const [opened, setOpened] = useState<Ticks | null>(null);
  const [ticks, setTicks] = useState<Ticks>(new Map());
  if (!opened && shown && rows.length > 0) setOpened(firstTicks(rows));
  if (opened && rows.length === 0) {
    setOpened(null);
    setTicks(new Map());
  }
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
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    if (!shows && document.activeElement === document.body) onDone();
    if (!shows || !busy) pressed.current = false;
  }, [shows, busy, onDone]);

  /** The words a tick sends: those of the open form, else those a person kept, else as they were found. */
  const wordsOf = (r: ReviewRow): WayWords =>
    drafts.drafts.get(r.key) ?? words.get(r.key) ?? r;
  const states = rowStates(rows, opened ?? new Map(), ticks);
  const inState = (state: RowState) =>
    rows.filter((r) => states.get(r.key) === state);
  const kept = inState('ticked');
  const late = inState('late');
  // What came in during the look stays, unless there is nothing else: then the button is about just that.
  const onlyLate = late.length === rows.length;
  const stays = onlyLate ? [] : late;
  const unfinished = kept.find(
    (r) => r.kind !== 'again' && lacking(wordsOf(r)),
  );

  const accept = async () => {
    if (busy) return;
    setTried(true);
    if (unfinished) return;
    setWaits(undefined);
    pressed.current = true;
    const keep = kept.flatMap((r) =>
      r.ids.map((way) => {
        const own = wordsOf(r);
        return way === r.key && !sameWords(own, r)
          ? { id: way, way: cleanWords(own) }
          : { id: way };
      }),
    );
    const drop = [
      ...[...inState('unticked'), ...(onlyLate ? late : [])].flatMap(
        (r) => r.ids,
      ),
      ...removed,
    ];
    let left = 0;
    const ok = await run('ways-accept', async () => {
      ({ left } = await api().invoke('brain:ways:accept', brainId, keep, drop));
    });
    if (!ok) return;
    setTried(false);
    if (left > 0) setAsked({ kept, left });
  };

  const said = waits && <StillWaits waits={waits} rows={rows} />;
  if (!shows) return said ?? null;
  return (
    <section className="brain-card" aria-labelledby={id}>
      <h2 id={id}>Waits for your look</h2>
      <p>
        {rows.length > 0
          ? 'Check that no step names a customer, a person or a real record. What you tick is shared with everyone who uses this brain.'
          : 'The sessions showed only ways that were removed from the brain.'}
      </p>
      {LISTS.map(([kind, name, note]) => {
        const of = rows.filter((r) => r.kind === kind);
        return (
          of.length > 0 && (
            <div key={kind} className="brain-ways-list">
              <h3 id={`${id}-${kind}`}>{name}</h3>
              {note && <p className="muted small">{note}</p>}
              <ul
                className="brain-ways-review"
                aria-labelledby={`${id}-${kind}`}
              >
                {of.map((r) => (
                  <LookRow
                    key={r.key}
                    row={r}
                    now={view.ways.find((w) => w.page === r.page) ?? null}
                    words={words.get(r.key) ?? r}
                    draft={drafts.drafts.get(r.key) ?? null}
                    onDraft={(patch) => {
                      // Its words were looked at: it is no longer one that only came in.
                      if (states.get(r.key) === 'late')
                        setTicks((was) => tickRow(rows, was, r, false));
                      drafts.change(r.key, words.get(r.key) ?? r, patch);
                    }}
                    onWords={(w) => onWords(r.key, w)}
                    state={states.get(r.key) ?? 'unticked'}
                    late={!!opened && !opened.has(r.key) && !ticks.has(r.key)}
                    onTick={(on) =>
                      setTicks((was) => tickRow(rows, was, r, on))
                    }
                  />
                ))}
              </ul>
            </div>
          )
        );
      })}
      <div className="brain-ways-accept">
        {tried && unfinished && (
          <p className="brain-error small" role="alert">
            <Worded text={whenLine(unfinished)} />
            {`: ${lacking(wordsOf(unfinished))} Or untick it.`}
          </p>
        )}
        {error && (
          <p className="brain-error small" role="alert">
            {error}
          </p>
        )}

        {said}
        {stays.length > 0 && (
          <p className="muted small" role="status">
            {stays.length === 1
              ? '1 way came in since you opened this. It stays here unless you tick it.'
              : `${stays.length} ways came in since you opened this. They stay here unless you tick them.`}
          </p>
        )}
        <div className="brain-ways-line">
          <button
            type="button"
            className="btn btn-primary"
            aria-disabled={busy !== null || undefined}
            onClick={() => void accept()}
          >
            {kept.length > 0
              ? 'Add to the brain'
              : stays.length > 0
                ? 'Leave the others out'
                : rows.length > 0
                  ? 'Leave all of them out'
                  : 'Leave them out'}
          </button>
          {rows.length > 0 && (
            <span className="muted small">
              {`${kept.length} of ${rows.length - inState('held').length} ticked`}
              <HelpTip label="What is ticked">
                <p>
                  How many of the ways listed here go into the brain. A way
                  found in more than one task counts once. A change that you are
                  asked about after another is not counted.
                </p>
              </HelpTip>
            </span>
          )}
        </div>
      </div>
    </section>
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

function LookRow({
  row,
  now,
  words,
  draft,
  onDraft,
  onWords,
  state,
  late,
  onTick,
}: {
  row: ReviewRow;
  /** The way as the brain has it. */
  now: WayRow | null;
  words: WayWords;
  draft: WayDraft | null;
  onDraft: (patch: Partial<WayDraft> | null) => void;
  onWords: (words: WayWords) => void;
  state: RowState;
  /** It came in after the look was opened, and was not touched yet. */
  late: boolean;
  onTick: (on: boolean) => void;
}) {
  const id = useId();
  const opener = useOpener(draft !== null);
  const change = row.kind === 'change' ? now : null;
  const otherWhen = change && whenOf(change.when) !== whenOf(words.when);
  const marks = change && stepMarks(change.steps, (draft ?? words).steps);
  const own = draft ? (
    <WayForm
      draft={draft}
      labelledBy={id}
      onDraft={onDraft}
      save="Done"
      onSave={(w) => {
        onWords(w);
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
          disabled={state === 'held'}
          aria-describedby={state === 'held' || late ? `${id}-note` : undefined}
          onChange={(e) => onTick(e.target.checked)}
        />
        <strong id={id}>
          <Worded text={whenLine(change ?? words)} />
        </strong>
      </label>
      <div className="brain-ways-found">
        {(state === 'held' || late) && (
          <p id={`${id}-note`} className="small">
            {late && (
              <span className="tag tag-warn">New since you opened this</span>
            )}
            {late && state === 'held' && ' '}
            {state === 'held' &&
              'Only one change of a way is taken at a time. You are asked about this one after.'}
          </p>
        )}
        {change ? (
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
        ) : (
          row.kind === 'new' && own
        )}
        <div className="brain-way-foot">
          <SeenIn tasks={row.tasks} named />
          {row.kind !== 'again' && !draft && (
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
        </div>
      </div>
    </li>
  );
}
