import { useCallback, useEffect, useState } from 'react';
import type {
  BrainBook,
  BrainPageRow,
  BrainReads,
  BrainSourceRow,
} from '../../../shared/brain';
import { api } from '../../api';
import { useBrainChanged, useBrainQuery } from '../../hooks/useBrains';
import { isAfter, shortDay, type RecentEntry } from './recent';

const NO_READS: BrainReads = { reads: [], letters: [] };

/** `next`, or `prev` when it says the same: a brain changes for its jobs too, and the views keep their work then. */
const keepSame = <T,>(prev: T, next: T): T =>
  JSON.stringify(prev) === JSON.stringify(next) ? prev : next;

/** The brain's pages and sources, for a view that shows no more than those. */
export function useBrainRows(
  brainId: string,
): Pick<BrainPages, 'rows' | 'sources' | 'loaded'> {
  const [rows, setRows] = useState<BrainPageRow[]>([]);
  const [sources, setSources] = useState<BrainSourceRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(
    () =>
      Promise.all([
        api()
          .invoke('brain:pages', brainId)
          .then(
            (next) => setRows((prev) => keepSame(prev, next)),
            () => undefined,
          )
          .then(() => setLoaded(true)),
        api()
          .invoke('brain:sources', brainId)
          .then(
            (next) => setSources((prev) => keepSame(prev, next)),
            () => undefined,
          ),
      ]),
    [brainId],
  );
  useEffect(() => void load(), [load]);
  useBrainChanged(brainId, load, true);
  return { rows, sources, loaded };
}

/**
 * What the brain's screen shows of its pages, refetched when the brain changes. The long reads are only for the Read
 * view: while that is not in front (`readShown`), a change is read once it is.
 */
export function useBrainPages(brainId: string, readShown = true): BrainPages {
  const [rows, setRows] = useState<BrainPageRow[]>([]);
  const [sources, setSources] = useState<BrainSourceRow[]>([]);
  const [log, setLog] = useState('');
  const [book, setBook] = useState<BrainBook | null>(null);
  const { value: reads, reload: reloadReads } = useBrainQuery(
    () => api().invoke('brain:reads', brainId),
    brainId,
    !readShown,
  );
  /** Whether `brain:pages` and `brain:book` have answered once, so an empty list means an empty brain. */
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    // Set together: pages known before the book would flash today's tree and landing for a brain that has a book.
    const pages = Promise.all([
      api()
        .invoke('brain:pages', brainId)
        .then(
          (r) => {
            setFailed(false);
            return r;
          },
          () => {
            setFailed(true);
            return undefined;
          },
        ),
      api()
        .invoke('brain:book', brainId)
        .catch(() => null),
    ]).then(([r, b]) => {
      if (r) setRows((prev) => keepSame(prev, r));
      setBook((prev) => keepSame(prev, b));
      setLoaded(true);
    });
    const files = api()
      .invoke('brain:sources', brainId)
      .then(
        (next) => setSources((prev) => keepSame(prev, next)),
        () => undefined,
      );
    const entries = api()
      .invoke('brain:read', brainId, 'log.md')
      .then(
        (r) => setLog(r.text),
        () => setLog(''),
      );
    return Promise.all([pages, files, entries]);
  }, [brainId]);
  useEffect(() => void load(), [load]);
  useBrainChanged(brainId, load, true);
  return {
    rows,
    sources,
    log,
    book,
    reads: reads ?? NO_READS,
    loaded,
    failed,
    reload: () => {
      void load();
      reloadReads();
    },
  };
}

/** A brain's pages, sources, log and book, as useBrainPages loads them. */
export type BrainPages = {
  rows: BrainPageRow[];
  sources: BrainSourceRow[];
  log: string;
  /** The brain's book (its chapters), or null without one or when it cannot be read. */
  book: BrainBook | null;
  /** The brain's long reads and letters. */
  reads: BrainReads;
  /** Whether `brain:pages` and `brain:book` have answered once, so an empty list means an empty brain. */
  loaded: boolean;
  /** The last `brain:pages` failed: an empty list is then not an empty brain. */
  failed?: boolean;
  reload?: () => void;
};

/** The last log entries that name pages, each page a link; entries since `since` are tagged new. */
export function RecentList({
  entries,
  since,
  onOpen,
}: {
  entries: RecentEntry[];
  since: string | null;
  onOpen: (path: string) => void;
}) {
  if (!entries.length) return null;
  return (
    <section className="brain-section" aria-label="Recent">
      <h3>Recent</h3>
      <ul className="list brain-recent">
        {entries.map((e, i) => (
          <li key={`${e.at}:${i}`} className="small">
            <span className="muted">{shortDay(e.at)}</span> {e.skill}{' '}
            {e.pages.map((p, j) => (
              <span key={j}>
                {j > 0 && ', '}
                {p.path ? (
                  <button
                    type="button"
                    className="link"
                    onClick={() => onOpen(p.path!)}
                  >
                    {p.label}
                  </button>
                ) : (
                  p.label
                )}
              </span>
            ))}
            {since && isAfter(e.at, since) && (
              <span className="tag tag-green">new</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
