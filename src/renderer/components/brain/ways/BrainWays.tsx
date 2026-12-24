import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrainAgent } from '../../../../shared/brain';
import { plural } from '../../../../shared/text';
import type { WayRow, WaysView, WayState } from '../../../../shared/ways';
import { api } from '../../../api';
import { HelpTip } from '../../ui/HelpTip';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { Look } from './Look';
import { useLook } from './lookStore';
import { Training } from './Training';
import { useWaysAct, type Ways } from './useWays';
import { WayCard } from './WayCard';
import { weekLine } from './wayWords';

const SECTIONS: readonly [WayState, string][] = [
  ['pinned', 'Pinned'],
  ['proven', 'Proven'],
  ['costly', 'Costly'],
  ['trying', 'Worth trying'],
  ['doubtful', 'Doubtful'],
  ['removed', 'Removed'],
];

/** A way with the way it was folded into and those folded into it. */
type Card = { way: WayRow; into: WayRow | null; merged: WayRow[] };

/** The sections with ways in them. */
function sectionsOf(ways: WaysView['ways']) {
  const byPage = new Map(ways.map((w) => [w.page, w]));
  return SECTIONS.flatMap(([state, name]) => {
    const cards = ways
      .filter((w) => w.state === state)
      .map((way): Card => ({
        way,
        into: byPage.get(way.into ?? '') ?? null,
        merged: way.merged.flatMap((page) => byPage.get(page) ?? []),
      }));
    return cards.length ? [{ state, name, cards }] : [];
  });
}

/**
 * The Ways of working tab: what waits for a look, the training on past sessions, then the ways the brain knows, by
 * how sure they are. It stays mounted behind the other tabs and can be long: it renders only when what it shows changes.
 */
export const BrainWays = memo(function BrainWays({
  brainId,
  ways,
  agent,
  shown,
  onUpdateSkills,
}: {
  brainId: string;
  ways: Ways;
  agent: BrainAgent;
  /** The tab is in front: only then are the sessions on this computer looked at. */
  shown: boolean;
  onUpdateSkills: () => void;
}) {
  const { value: view, error, reload, reread } = ways;
  const sections = useMemo(() => sectionsOf(view?.ways ?? []), [view?.ways]);
  /** Words of a removed way are being changed: its section stays open. */
  const removedDraft = useLook(
    brainId,
    ({ drafts }) =>
      drafts.size > 0 &&
      !!view?.ways.some((w) => w.state === 'removed' && drafts.has(w.page)),
  );
  const [removedOpen, setRemovedOpen] = useState(false);
  // When the ways shown were read: a failed read again says from when.
  const [readAt, setReadAt] = useState(() => new Date());
  useEffect(() => {
    if (view && !error) setReadAt(new Date());
  }, [view, error]);
  const body = useRef<HTMLElement>(null);
  const toBody = useCallback(() => body.current?.focus(), []);
  const lists = useRef(new Map<WayState, HTMLUListElement>());
  /** The card that was acted on and its place, until it has left its section. */
  const leaving = useRef<{ page: string; state: WayState; at: number } | null>(
    null,
  );
  const onLeave = useCallback((w: WayRow, at: number, leaves: boolean) => {
    if (leaves) leaving.current = { page: w.page, state: w.state, at };
    else if (leaving.current?.page === w.page) leaving.current = null;
  }, []);
  // A card that left takes the keyboard with it: it goes to the next card of the section, or to the view.
  useEffect(() => {
    const was = leaving.current;
    if (!was || !view) return;
    const left = view.ways.filter((w) => w.state === was.state);
    if (left.some((w) => w.page === was.page)) return;
    leaving.current = null;
    const next = lists.current.get(was.state)?.children[
      Math.min(was.at, left.length - 1)
    ] as HTMLElement | undefined;
    if (document.activeElement === document.body)
      (next ?? body.current)?.focus();
  }, [view]);

  if (!view)
    return error ? (
      <Failed what="The ways of working could not be read." onRetry={reload} />
    ) : (
      <Loading />
    );
  if (!view.ready)
    return (
      <div className="brain-ways-line">
        <p>Update this brain&apos;s skills to learn ways of working.</p>
        <button type="button" className="btn" onClick={onUpdateSkills}>
          Update skills
        </button>
      </div>
    );

  const week = weekLine(view.week);
  const section = (state: WayState, name: string, cards: Card[]) => {
    const heading = `${name} · ${cards.length}`;
    const closed = state === 'removed' && !removedOpen && !removedDraft;
    return (
      <section key={state} className="brain-card" aria-label={heading}>
        <h2>
          {state === 'removed' ? (
            <button
              type="button"
              className="brain-ways-fold"
              aria-expanded={!closed}
              onClick={() => setRemovedOpen(closed)}
            >
              <span aria-hidden="true">{closed ? '▸' : '▾'}</span>
              {heading}
            </button>
          ) : (
            heading
          )}
          {state === 'costly' && (
            <HelpTip label={heading}>
              <p>
                The work was accepted, but it cost or took clearly more than
                similar work, in at least three quarters of the tasks. Agents
                get these ways last. Change a way or pin it to count afresh or
                keep it.
              </p>
            </HelpTip>
          )}
        </h2>
        {!closed && (
          <ul
            className="brain-ways-cards"
            ref={(el) => {
              if (el) lists.current.set(state, el);
              else lists.current.delete(state);
            }}
          >
            {cards.map(({ way, into, merged }, at) => (
              <WayCard
                key={way.page}
                brainId={brainId}
                way={way}
                into={into}
                merged={merged}
                at={at}
                reread={reread}
                onLeave={onLeave}
              />
            ))}
          </ul>
        )}
      </section>
    );
  };

  return (
    <section
      ref={body}
      className="brain-ways"
      aria-label="Ways of working"
      tabIndex={-1}
    >
      {error && (
        <Stale what="the ways of working" at={readAt} onRetry={reload} />
      )}
      {view.ways.length === 0 && (
        <p>
          A way of working is how a kind of work goes well here: when it
          applies, the steps to take, and what each step needs. The brain learns
          them from what people ask their agents for, and gives the ones that
          fit to the next task.
        </p>
      )}
      <Look
        brainId={brainId}
        view={view}
        shown={shown}
        reread={reread}
        onDone={toBody}
      />
      <Training
        brainId={brainId}
        view={view}
        agent={agent}
        shown={shown}
        reread={reread}
      />
      {view.notWanted > 0 && (
        <LeftOut
          brainId={brainId}
          count={view.notWanted}
          reread={reread}
          onDone={toBody}
        />
      )}
      {week && (
        <p>
          <span>{week}</span>
          <HelpTip label={week}>
            <p>
              Proven and doubtful follow how tasks ended. Feedback came back
              means a reviewer asked again for something a way already says.
            </p>
          </HelpTip>
        </p>
      )}
      {sections.map(({ state, name, cards }) => section(state, name, cards))}
    </section>
  );
});

/** For how many situations no way is proposed again, as the person left one out, and the way back. */
function LeftOut({
  brainId,
  count,
  reread,
  onDone,
}: {
  brainId: string;
  count: number;
  reread: () => Promise<void>;
  /** The line went with the button that was pressed, which had the keyboard. */
  onDone: () => void;
}) {
  const { busy, error, run } = useWaysAct(reread);
  const line = `${plural(count, 'situation')} you left out ${count === 1 ? 'is' : 'are'} not proposed again.`;
  // The button goes with the line: the keyboard goes to the view, unless it is somewhere else by then.
  const pressed = useRef(false);
  useEffect(
    () => () => {
      if (pressed.current && document.activeElement === document.body) onDone();
    },
    [onDone],
  );
  const forget = async () => {
    if (busy) return;
    pressed.current = true;
    pressed.current = await run('ways-forget', () =>
      api().invoke('brain:ways:forget', brainId),
    );
  };
  return (
    <div>
      <p className="muted small">
        <span>{line}</span>
        <HelpTip label={line}>
          <p>
            Shellie does not propose a way again for a situation whose way you
            left out, on this computer only. Finish, training and reviews follow
            this; the weekly look does not.
          </p>
        </HelpTip>{' '}
        <button
          type="button"
          className="link small"
          aria-disabled={busy !== null || undefined}
          onClick={() => void forget()}
        >
          {count === 1 ? 'Propose it again' : 'Propose them again'}
        </button>
      </p>
      {error && (
        <p className="brain-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
