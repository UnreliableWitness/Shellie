import { useEffect, useRef, useState } from 'react';
import type { BrainAgent } from '../../../../shared/brain';
import { whenOf, type WayRow, type WayState } from '../../../../shared/ways';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { Training } from './Training';
import type { Ways } from './useWays';
import { WayCard, type WayDraft } from './WayCard';

const SECTIONS: readonly [WayState, string][] = [
  ['pinned', 'Pinned'],
  ['trying', 'Worth trying'],
  ['removed', 'Removed'],
];

/** The Ways of working tab: the training on past sessions, then the ways the brain knows, by how sure they are. */
export function BrainWays({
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
  /** The words being changed, by page: a card that moves to another section takes them along. */
  const [drafts, setDrafts] = useState<ReadonlyMap<string, WayDraft>>(
    new Map(),
  );
  const draftOf = (way: WayRow, patch: Partial<WayDraft> | null) =>
    setDrafts((was) => {
      const next = new Map(was);
      if (patch)
        next.set(way.page, {
          ...(was.get(way.page) ?? {
            when: whenOf(way.when),
            do: way.steps.map((s) => s.do).join(' '),
            at: { field: 'when', caret: null },
          }),
          ...patch,
        });
      else next.delete(way.page);
      return next;
    });
  const [removedOpen, setRemovedOpen] = useState(false);
  // When the ways shown were read: a failed read again says from when.
  const [readAt, setReadAt] = useState(() => new Date());
  useEffect(() => {
    if (view && !error) setReadAt(new Date());
  }, [view, error]);
  const body = useRef<HTMLElement>(null);
  const lists = useRef(new Map<WayState, HTMLUListElement>());
  /** The card that was acted on and its place, until it has left its section. */
  const leaving = useRef<{ page: string; state: WayState; at: number } | null>(
    null,
  );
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

  const section = (state: WayState, name: string, rows: WayRow[]) => {
    const heading = `${name} · ${rows.length}`;
    const closed =
      state === 'removed' &&
      !removedOpen &&
      !rows.some((w) => drafts.has(w.page));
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
        </h2>
        {!closed && (
          <ul
            className="brain-ways-cards"
            ref={(el) => {
              if (el) lists.current.set(state, el);
              else lists.current.delete(state);
            }}
          >
            {rows.map((w, at) => (
              <WayCard
                key={w.page}
                brainId={brainId}
                way={w}
                draft={drafts.get(w.page) ?? null}
                onDraft={(patch) => draftOf(w, patch)}
                reread={reread}
                onLeave={(leaves) => {
                  if (leaves) leaving.current = { page: w.page, state, at };
                  else if (leaving.current?.page === w.page)
                    leaving.current = null;
                }}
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
          A way of working is a small habit that helps work go well: when it
          applies, and what to do then. The brain learns them from what people
          ask their agents for, and gives the ones that fit to the next task.
        </p>
      )}
      <Training
        brainId={brainId}
        view={view}
        agent={agent}
        shown={shown}
        reread={reread}
      />
      {SECTIONS.map(([state, name]) => {
        const rows = view.ways.filter((w) => w.state === state);
        return rows.length > 0 && section(state, name, rows);
      })}
    </section>
  );
}
