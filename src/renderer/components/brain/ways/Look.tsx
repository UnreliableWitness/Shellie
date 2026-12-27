import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { plural } from '../../../../shared/text';
import { whenOf, type WaysView, type WayWords } from '../../../../shared/ways';
import { api } from '../../../api';
import { HelpTip } from '../../ui/HelpTip';
import { END, updateLook, useLook, type LookState } from './lookStore';
import { Proposal } from './Proposal';
import type { ReviewRow } from '../../../../shared/waysReview';
import { hasWords, tickRow, type RowState } from './reviewRows';
import type { Proposals } from './useProposals';
import { useWaysAct } from './useWays';
import { Worded } from './WayText';
import { cleanWords, lacking, sameWords, whenLine } from './wayWords';

/**
 * What waits for a person's look, one proposal at a time, then what they made of it. Nothing is written before they say
 * so there: only what they kept goes into the brain, in the words they made of it. One they said nothing about is
 * neither kept nor dropped, and words in a form that is still open are not sent.
 */
export function Look({
  brainId,
  proposals,
  ways,
  reread,
  onDone,
}: {
  brainId: string;
  proposals: Proposals;
  ways: WaysView['ways'];
  reread: () => Promise<void>;
  /** Nothing is left to look at: the keyboard has no place here any more. */
  onDone: () => void;
}) {
  const { rows, listed, removed, states, words, row, toDo } = proposals;
  const pins = useLook(brainId, (l) => l.pins);
  const { busy, error, run } = useWaysAct(reread);
  /** The button was pressed though a kept row lacks words. */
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
  const inState = (state: RowState) =>
    listed.filter((r) => states.get(r.key) === state);
  const kept = inState('ticked');
  const dropped = inState('unticked');
  // Ways that were removed go along with the rest, or by themselves when they are all there is.
  const canSend =
    kept.length + dropped.length > 0 ||
    (rows.length === 0 && removed.length > 0);

  // The keyboard follows the person: to the heading of the proposal they come to, or of the sum at the end.
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const place = row?.key ?? END;
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = false;
  }, [place]);
  const go = (to: string, change?: (was: LookState) => Partial<LookState>) => {
    moved.current = to !== place;
    updateLook(brainId, (was) => ({ ...was, ...change?.(was), at: to }));
  };
  // The button can go with what it sent: the keyboard goes to what came in its place, or on when the whole look went.
  const [sending, setSending] = useState(false);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current && !sending && document.activeElement === document.body) {
      if (heading.current) heading.current.focus();
      else onDone();
    }
    sent.current = sending;
  }, [sending, onDone]);

  const index = row ? rows.indexOf(row) : rows.length;
  const next = rows[index + 1]?.key ?? END;
  const choose = (r: ReviewRow, keep: boolean, own?: WayWords, pin = false) =>
    go(next, (was) => ({
      pins: withPin(was.pins, r.key, pin),
      ticks: tickRow(rows, was.ticks, r, keep),
      ...(own && { words: new Map(was.words).set(r.key, own) }),
    }));
  const undo = (r: ReviewRow) => {
    updateLook(brainId, (was) => ({
      ...was,
      pins: withPin(was.pins, r.key, false),
      ticks: tickRow(rows, was.ticks, r, null),
    }));
    heading.current?.focus();
  };

  const accept = async () => {
    if (busy) return;
    setTried(true);
    if (lackingOf(kept, words)) return;
    setWaits(undefined);
    setSending(true);
    const keep = kept.flatMap((r) =>
      r.ids.map((way) => {
        const own = wordsOf(r, words);
        if (way !== r.key) return { id: way };
        // The way as it was proposed is what a person said is right.
        if (pins.has(r.key)) return { id: way, pin: true as const };
        return sameWords(own, r)
          ? { id: way }
          : { id: way, way: cleanWords(own) };
      }),
    );
    const drop = [...dropped.flatMap((r) => r.ids), ...removed];
    let left = 0;
    const ok = await run('ways-accept', async () => {
      ({ left } = await api().invoke('brain:ways:accept', brainId, keep, drop));
    });
    if (!ok) {
      setSending(false);
      return;
    }
    const keys = [...kept, ...dropped].map((r) => r.key);
    updateLook(brainId, (was) => ({
      ...was,
      sent: new Set([...was.sent, ...keys]),
      // On to what is left to decide about, if anything is.
      at: null,
    }));
    setSending(false);
    setTried(false);
    if (left > 0) setAsked({ kept, left });
  };

  const said = waits && <StillWaits waits={waits} rows={rows} />;
  if (!rows.length && !removed.length) return said ?? null;
  const send = canSend && (
    <button
      type="button"
      className="btn btn-primary"
      aria-disabled={busy !== null || undefined}
      onClick={() => void accept()}
    >
      {kept.length > 0 ? 'Put them in the brain' : 'Leave them out'}
    </button>
  );
  const problem = error && (
    <p className="brain-error small" role="alert">
      {error}
    </p>
  );
  if (!rows.length)
    return (
      <Card id={id} title="Your look" heading={heading}>
        <p>The sessions showed only ways that were removed from the brain.</p>
        {problem}
        {said}
        <div className="brain-ways-line">{send}</div>
      </Card>
    );
  if (row)
    return (
      <Card
        id={id}
        title="Your look"
        beside={
          <>
            <span className="muted">{`Proposal ${index + 1} of ${rows.length}`}</span>
            {canSend && (
              <button type="button" className="link" onClick={() => go(END)}>
                Finish here
              </button>
            )}
          </>
        }
      >
        {said}
        <Proposal
          key={row.key}
          brainId={brainId}
          row={row}
          ways={ways}
          words={words.get(row.key) ?? row}
          state={states.get(row.key) ?? 'open'}
          heading={heading}
          onChoose={(keep, own, pin) => choose(row, keep, own, pin)}
          onUndo={() => undo(row)}
          onLater={rows.length > 1 ? () => go(next) : null}
          onBack={index > 0 ? () => go(rows[index - 1].key) : null}
        />
      </Card>
    );
  const held = rows.filter((r) => states.get(r.key) === 'held').length;
  const sum = `${kept.length} kept, ${dropped.length} left out.`;
  return (
    <Card
      id={id}
      title={
        toDo.length === 0
          ? 'You looked at everything'
          : `You decided about ${rows.length - toDo.length - held} of ${rows.length}`
      }
      heading={heading}
    >
      <p>
        <span>
          {`${sum} ${
            kept.length > 0
              ? 'What you kept goes into the brain when you say so.'
              : 'Nothing goes into the brain.'
          }`}
        </span>
        <HelpTip label={sum}>
          <p>
            How many of the proposals you went through. A way found in more than
            one task counts once.
          </p>
          <p>
            A way you leave out is gone for good. Shellie will not propose a way
            for the same situation again on this computer. One you said nothing
            about stays here.
          </p>
        </HelpTip>
      </p>
      {toDo.length > 0 && (
        <p>
          {toDo.length === 1
            ? '1 more waits. It stays here until you keep it or leave it out.'
            : `${toDo.length} more wait. They stay here until you keep them or leave them out.`}
        </p>
      )}
      {held > 0 && (
        <p>
          {held === 1
            ? '1 change waits for another of the same way. You are asked about it after.'
            : `${held} changes wait for another of the same way. You are asked about them after.`}
        </p>
      )}
      <Unfinished
        brainId={brainId}
        rows={rows.filter((r) => hasWords(r, states.get(r.key) ?? 'open'))}
        whenIn={(r) =>
          (r.kind === 'change' && ways.find((w) => w.page === r.page)?.when) ||
          wordsOf(r, words).when
        }
        onOpen={go}
      />
      {tried && <Lacking kept={kept} words={words} onOpen={go} />}
      {problem}
      {said}
      <div className="brain-ways-choose">
        {send}
        {toDo.length > 0 && (
          <button type="button" className="btn" onClick={() => go(toDo[0].key)}>
            Look at the rest
          </button>
        )}
        <button type="button" className="btn" onClick={() => go(rows[0].key)}>
          Look again
        </button>
      </div>
    </Card>
  );
}

function Card({
  id,
  title,
  heading,
  beside,
  children,
}: {
  id: string;
  title: string;
  /** Where the keyboard goes, when that is the title. */
  heading?: Ref<HTMLHeadingElement>;
  beside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="brain-card brain-ways-look" aria-labelledby={id}>
      <div className="brain-ways-look-head">
        <h3 id={id} ref={heading} tabIndex={-1}>
          {title}
        </h3>
        {beside}
      </div>
      {children}
    </section>
  );
}

/** The rows said to be right, with this one or without it. */
const withPin = (
  pins: LookState['pins'],
  key: string,
  pin: boolean,
): LookState['pins'] => {
  if (pins.has(key) === pin) return pins;
  const next = new Set(pins);
  if (pin) next.add(key);
  else next.delete(key);
  return next;
};

type Words = LookState['words'];
/** The words that are sent: those a person kept, else as they were found. Never those of an open form. */
const wordsOf = (r: ReviewRow, words: Words): WayWords => words.get(r.key) ?? r;
/** The first kept row that lacks words, and what it lacks. */
function lackingOf(kept: ReviewRow[], words: Words) {
  for (const row of kept) {
    const lacks = hasWords(row, 'ticked') && lacking(wordsOf(row, words));
    if (lacks) return { row, lacks };
  }
  return null;
}

/** The proposals whose form is still open: what is in it is not sent. */
function Unfinished({
  brainId,
  rows,
  whenIn,
  onOpen,
}: {
  brainId: string;
  /** Those whose form can be shown. */
  rows: ReviewRow[];
  /** When it applies, as its heading says it. */
  whenIn: (row: ReviewRow) => string;
  onOpen: (key: string) => void;
}) {
  const drafts = useLook(brainId, (l) => l.drafts);
  const id = useId();
  return rows
    .filter((r) => drafts.has(r.key))
    .map((r) => (
      <p key={r.key}>
        <span id={`${id}-${r.key}`}>
          {'Your unfinished change to "'}
          <Worded text={whenOf(whenIn(r))} />
          {'" is not included.'}
        </span>{' '}
        <button
          type="button"
          className="link"
          aria-describedby={`${id}-${r.key}`}
          onClick={() => onOpen(r.key)}
        >
          Go to it
        </button>
      </p>
    ));
}

/** Which kept row lacks words, and what. */
function Lacking({
  kept,
  words,
  onOpen,
}: {
  kept: ReviewRow[];
  words: Words;
  onOpen: (key: string) => void;
}) {
  const found = lackingOf(kept, words);
  if (!found) return null;
  const { row, lacks } = found;
  return (
    <p className="brain-error small" role="alert">
      <Worded text={whenLine(row)} />
      {`: ${lacks} Or leave it out. `}
      <button type="button" className="link" onClick={() => onOpen(row.key)}>
        Go to it
      </button>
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
