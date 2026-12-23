import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BrainView } from '../../../../shared/brain';
import { recordedDays } from '../../../../shared/brainRuns';
import { shortDate } from '../../../format';
import { useClock } from '../../../hooks/useClock';
import { HelpTip } from '../../ui';
import { Loading } from '../../ui/LoadState';
import { SourceDetail } from './SourceDetail';
import { SourceStrip } from './SourceStrip';
import {
  headerCounts,
  SOURCE_GROUPS,
  type SourceAction,
  type SourceId,
  type SourceRow,
  sourceRows,
  type SourcesInput,
  tiles,
} from './sourcesModel';
import { useBrainSources } from './useBrainSources';

const STRIP_LABEL = 'Last 14 days';
const LEGEND = [
  ['none', 'nothing'],
  ['nothing', 'checked, no change'],
  ['changed', 'brought something in'],
  ['failed', 'failed'],
] as const;

const needsYou = (r: SourceRow) => r.tone === 'warn' || r.tone === 'bad';

/** The header's counts in words; a zero count is left out. */
function countWords(rows: SourceRow[]) {
  const c = headerCounts(rows);
  return [
    { tone: 'ok', n: c.ok, words: `${c.ok} up to date` },
    { tone: 'run', n: c.running, words: `${c.running} reading now` },
    {
      tone: 'warn',
      n: c.needsYou,
      words: `${c.needsYou} ${c.needsYou === 1 ? 'needs' : 'need'} you`,
    },
    { tone: 'off', n: c.notSetUp, words: `${c.notSetUp} not set up` },
  ].filter((x) => x.n > 0);
}

/**
 * Runs `fn` unless the same key is still under way; `pending(key)` says which are. A ref guards against a second
 * press in the same tick, before the disabled button has rendered.
 */
function useOnce() {
  const running = useRef(new Set<string>());
  const [, setTick] = useState(0);
  const run = (key: string, fn: () => Promise<void> | void) => {
    if (running.current.has(key)) return;
    running.current.add(key);
    setTick((t) => t + 1);
    void (async () => {
      try {
        await fn();
      } catch {
        // The caller tells the person what went wrong; the button only has to come back.
      } finally {
        running.current.delete(key);
        setTick((t) => t + 1);
      }
    })();
  };
  return { run, pending: (key: string) => running.current.has(key) };
}

type Inputs = Pick<SourcesInput, 'runs' | 'dreams' | 'bots' | 'azure'> & {
  brainId: string;
};

/**
 * The brain's Sources page: everything that flows into the brain in three groups, the selected source's detail
 * beside the list (under it in a narrow window), and what Shellie does with what comes in below. It only reads:
 * every step it offers goes through `onAction` and `onRefreshAll`.
 */
export function BrainSources({
  brain,
  lessonPages,
  conflicts,
  active,
  initial,
  onAction,
  onRefreshAll,
  onTeamsShown,
}: {
  brain: BrainView;
  lessonPages: number;
  conflicts: number;
  active: boolean;
  initial?: SourceId;
  /** `lost`: with `accept-lost`, how many pages may go. */
  onAction: (
    action: SourceAction,
    row: SourceId,
    lost?: number,
  ) => Promise<void> | void;
  onRefreshAll: () => Promise<void> | void;
  /** Whether the panel shows the trouble of a brain in a Teams folder now. */
  onTeamsShown?: (shown: boolean) => void;
}) {
  const fetched = useBrainSources(brain, active);
  const { run, pending } = useOnce();
  const bandTitle = useId();

  // The last full answers of this brain stay on screen while newer ones are on their way, so nothing flickers. The
  // view is unmounted when another tab is chosen, so it says Reading… again when the tab is shown again.
  const last = useRef<Inputs | null>(null);
  const { runs, dreams, bots, azure } = fetched;
  if (runs && dreams && bots && azure) {
    const prev = last.current;
    if (
      !prev ||
      prev.brainId !== brain.id ||
      prev.runs !== runs ||
      prev.dreams !== dreams ||
      prev.bots !== bots ||
      prev.azure !== azure
    )
      last.current = { brainId: brain.id, runs, dreams, bots, azure };
  }
  const inputs = last.current?.brainId === brain.id ? last.current : null;

  // What the rows say of time (a brain in Teams that just sent) follows the clock.
  const tick = useClock(30_000);
  const model = useMemo(() => {
    void tick;
    if (!inputs) return null;
    const input: SourcesInput = {
      brain,
      lessonPages,
      conflicts,
      runs: inputs.runs,
      dreams: inputs.dreams,
      bots: inputs.bots,
      azure: inputs.azure,
      now: new Date(),
    };
    return { rows: sourceRows(input), tiles: tiles(input), now: input.now };
  }, [inputs, brain, lessonPages, conflicts, tick]);

  // The selection is kept by id (and per brain) across refetches; chosen once, when the rows first arrive: the row a
  // link asked for, else the first that needs you, else the first.
  const [picked, setPicked] = useState<{
    brainId: string;
    id: SourceId;
  } | null>(null);
  const rows = model?.rows ?? null;
  let selected: SourceRow | null = null;
  if (rows) {
    const id =
      picked?.brainId === brain.id
        ? picked.id
        : (initial ?? rows.find(needsYou)?.id ?? rows[0].id);
    if (picked?.brainId !== brain.id) setPicked({ brainId: brain.id, id });
    selected = rows.find((r) => r.id === id) ?? rows[0];
  }

  const teamsShown = selected?.teams !== undefined;
  const tellShown = useRef(onTeamsShown);
  tellShown.current = onTeamsShown;
  useEffect(() => {
    if (!teamsShown) return;
    tellShown.current?.(true);
    return () => tellShown.current?.(false);
  }, [teamsShown]);

  const act = (action: SourceAction, row: SourceId, lost?: number) =>
    run(`${row}:${action}`, () =>
      lost === undefined ? onAction(action, row) : onAction(action, row, lost),
    );
  const since = inputs?.runs.ok && model ? inputs.runs.value.since : null;
  const young =
    since !== null && model !== null && recordedDays(since, model.now) < 14;

  return (
    <div className="brain-sources">
      <div className="brain-sources-head">
        <div className="brain-sources-title">
          <h2>Sources</h2>
          <p className="muted">
            Everything that flows into this brain, how fresh it is, and what
            needs you.
          </p>
        </div>
        <div className="brain-sources-counts">
          {rows &&
            countWords(rows).map((c) => (
              <span key={c.tone} className="brain-sources-count">
                <span
                  className={`brain-sources-dot is-${c.tone}`}
                  aria-hidden="true"
                />
                {c.words}
              </span>
            ))}
          <button
            type="button"
            className="btn"
            disabled={pending('refresh-all')}
            onClick={() => run('refresh-all', onRefreshAll)}
          >
            Refresh all
          </button>
        </div>
      </div>

      {!model || !rows || !selected ? (
        <Loading />
      ) : (
        <>
          <div className="brain-sources-body">
            <div className="brain-sources-list">
              {SOURCE_GROUPS.map((g) => (
                <div
                  key={g.id}
                  role="group"
                  aria-label={g.title}
                  className="brain-sources-group"
                >
                  <div className="brain-sources-group-head">
                    <span className="brain-sources-group-title">{g.title}</span>
                    <span className="muted small">{g.note}</span>
                  </div>
                  {rows
                    .filter((r) => r.group === g.id)
                    .map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        className="brain-sources-row"
                        aria-pressed={r.id === selected.id}
                        onClick={() =>
                          setPicked({ brainId: brain.id, id: r.id })
                        }
                      >
                        <span
                          className={`brain-sources-dot is-${r.tone}`}
                          aria-hidden="true"
                        />
                        <span className="brain-sources-what">
                          <span className="brain-sources-name">{r.name}</span>
                          <span className="muted small">{r.sub}</span>
                        </span>
                        {r.elsewhere ? (
                          <span className="brain-sources-where muted small">
                            {r.elsewhere}
                          </span>
                        ) : r.strip ? (
                          <SourceStrip marks={r.strip} label={STRIP_LABEL} />
                        ) : (
                          // No strip: its place is kept so the states line up.
                          <span
                            className="brain-sources-nostrip"
                            aria-hidden="true"
                          />
                        )}
                        <span className="brain-sources-state">
                          <span>{r.state}</span>
                          <span className="muted small">{r.last}</span>
                        </span>
                      </button>
                    ))}
                </div>
              ))}
              <div className="brain-sources-legend muted small">
                <span>{STRIP_LABEL}:</span>
                {LEGEND.map(([mark, words]) => (
                  <span key={mark} className="brain-sources-legend-item">
                    <span
                      className={`brain-sources-mark is-${mark}`}
                      aria-hidden="true"
                    />
                    {words}
                  </span>
                ))}
                {young && since && (
                  <span>Recorded since {shortDate(since)}</span>
                )}
              </div>
            </div>
            <SourceDetail
              row={selected}
              brain={brain}
              pending={(action) => pending(`${selected.id}:${action}`)}
              onAction={(action, lost) => act(action, selected.id, lost)}
            />
          </div>

          <section className="brain-sources-band" aria-labelledby={bandTitle}>
            <div id={bandTitle} className="brain-sources-group-title">
              What Shellie does with what comes in
            </div>
            <div className="brain-sources-tiles">
              {model.tiles.map((t) => (
                <div key={t.label} className="brain-sources-tile">
                  <div className="brain-sources-tile-label muted">
                    {t.label}
                    <HelpTip label={`what ${t.label} counts`}>{t.help}</HelpTip>
                  </div>
                  <div className="brain-sources-tile-value">{t.value}</div>
                  {typeof t.share === 'number' && (
                    <div className="brain-sources-bar" aria-hidden="true">
                      <span
                        style={{ width: `${Math.round(t.share * 100)}%` }}
                      />
                    </div>
                  )}
                  {t.note && <div className="muted small">{t.note}</div>}
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
