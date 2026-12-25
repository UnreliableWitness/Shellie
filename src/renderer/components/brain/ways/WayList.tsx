import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { WayRow, WaysView, WayState } from '../../../../shared/ways';
import { lookNow } from './lookStore';
import { WayLine } from './WayLine';
import { groupOf, type WayGroup } from './wayWords';

/** The lists: the states in each, in order, what it holds, and what is said of one with nothing in it. */
const GROUPS: readonly {
  id: WayGroup;
  name: string;
  states: WayState[];
  about: string;
  none: string;
}[] = [
  {
    id: 'given',
    name: 'Ideas for agents',
    states: ['proven', 'trying'],
    about:
      'Agents get these as ideas for work that fits. A proven way went well in at least 3 accepted tasks; one being tried has not yet.',
    none: 'No way is here yet. Keep one from your look, and it shows here.',
  },
  {
    id: 'decide',
    name: 'Needs a decision',
    states: ['costly', 'doubtful'],
    about:
      'These work badly or cost a lot. Each says what is wrong and what you can do.',
    none: 'No way needs a decision.',
  },
  {
    id: 'rules',
    name: 'Your rules',
    states: ['pinned'],
    about:
      'Ways you pinned. Agents follow these; every other way is an idea they may improve on. One about the code of a repository is also proposed as a rule there.',
    none: 'You have no rules yet. Open a way and choose "Make it a rule".',
  },
  {
    id: 'removed',
    name: 'Removed',
    states: ['removed'],
    about: 'Ways you removed, or that were folded into another.',
    none: 'No way was removed.',
  },
];

/** The ways the brain knows, one of four lists at a time and one way open at a time. */
export const WayList = memo(function WayList({
  brainId,
  ways,
  reread,
  onDone,
}: {
  brainId: string;
  ways: WaysView['ways'];
  reread: () => Promise<void>;
  /** The last row of a list went with the button that was pressed, which had the keyboard. */
  onDone: () => void;
}) {
  const id = useId();
  // Words being changed when the person left the page: that way is open again.
  const [open, setOpen] = useState<string | null>(() => {
    const { drafts } = lookNow(brainId);
    return ways.find((w) => drafts.has(w.page))?.page ?? null;
  });
  const opened = ways.find((w) => w.page === open);
  const openedIn = opened ? groupOf(opened.state) : null;
  const [shown, setShown] = useState<WayGroup>(openedIn ?? 'given');
  // A way whose words are being changed can move to another list, by a colleague or its own save: the page goes along.
  const [wasIn, setWasIn] = useState(openedIn);
  if (openedIn !== wasIn) {
    setWasIn(openedIn);
    if (
      openedIn &&
      opened &&
      wasIn === shown &&
      lookNow(brainId).drafts.has(opened.page)
    )
      setShown(openedIn);
  }
  const byPage = useMemo(() => new Map(ways.map((w) => [w.page, w])), [ways]);
  /** The rows of each list, each with the way it was folded into and those folded into it. */
  const lists = useMemo(
    () =>
      new Map(
        GROUPS.map((g) => [
          g.id,
          g.states
            .flatMap((state) => ways.filter((w) => w.state === state))
            .map((way) => ({
              way,
              into: byPage.get(way.into ?? '') ?? null,
              merged: way.merged.flatMap((page) => byPage.get(page) ?? []),
            })),
        ]),
      ),
    [ways, byPage],
  );
  const list = useRef<HTMLUListElement>(null);
  /** The row that was acted on and its place, until it has left its list. */
  const leaving = useRef<{ page: string; from: WayGroup; at: number } | null>(
    null,
  );
  const onLeave = useCallback((w: WayRow, at: number, leaves: boolean) => {
    if (leaves) leaving.current = { page: w.page, from: groupOf(w.state), at };
    else if (leaving.current?.page === w.page) leaving.current = null;
  }, []);
  // A row that left takes the keyboard with it: it goes to the next row of the list, or to the page.
  useEffect(() => {
    const was = leaving.current;
    if (!was) return;
    const left = lists.get(was.from) ?? [];
    if (left.some((r) => r.way.page === was.page)) return;
    leaving.current = null;
    if (document.activeElement !== document.body) return;
    const next =
      list.current?.children[Math.min(was.at, left.length - 1)]?.querySelector(
        'button',
      );
    if (next) next.focus();
    else onDone();
  }, [lists, onDone]);

  const group = GROUPS.find((g) => g.id === shown) ?? GROUPS[0];
  const rows = lists.get(group.id) ?? [];
  return (
    <section className="brain-ways-all" aria-labelledby={id}>
      <h3 id={id}>The ways in this brain</h3>
      <div
        className="brain-ways-filters"
        role="group"
        aria-label="Which ways to show"
      >
        {GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={g.id === group.id}
            onClick={() => setShown(g.id)}
          >
            {`${g.name} · ${lists.get(g.id)?.length ?? 0}`}
          </button>
        ))}
      </div>
      <p className="brain-ways-prose">{group.about}</p>
      {rows.length > 0 ? (
        <ul ref={list} className="brain-ways-rows" aria-label={group.name}>
          {rows.map(({ way, into, merged }, at) => (
            <WayLine
              key={way.page}
              brainId={brainId}
              way={way}
              into={into}
              merged={merged}
              at={at}
              open={open === way.page}
              onOpen={setOpen}
              reread={reread}
              onLeave={onLeave}
            />
          ))}
        </ul>
      ) : (
        <p className="muted">{group.none}</p>
      )}
    </section>
  );
});
