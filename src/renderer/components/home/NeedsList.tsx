import { Dismiss12Regular } from '@fluentui/react-icons';
import { type ReactNode, useState } from 'react';
import { foldNeeds, type NeedKind, type NeedRow } from '../../home/needsYou';
import { thingOfNeed } from '../../home/needThing';
import { ThingTile } from '../ui';
import { plural } from '../../../shared/text';

const KIND: Record<NeedKind, string> = {
  shellie: 'Shellie',
  approval: 'Agent',
  command: 'Commands',
  computer: 'Computer',
  bot: 'Bot',
  limit: 'Limit',
  answer: 'Answer',
  task: 'Task',
  review: 'Review',
  conflict: 'Brain',
  proposal: 'Brain',
  structure: 'Brain',
  links: 'Brain',
  move: 'Project',
  service: 'Brain',
  dream: 'Dream',
  brain: 'Brain',
  news: 'New',
};

/** How long a row waited, in a word or two: "2 h", "3 days". */
function waited(since: string | null, now = Date.now()): string | null {
  if (since === null) return null;
  const ms = now - Date.parse(since);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const h = Math.floor(ms / 3_600_000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  return plural(d, 'day');
}

/**
 * Home's Needs you: what waits for the owner, one row each with one button; what holds work up first, and says
 * what stands still. Always there, so the page never jumps; with nothing waiting it says so. A long list folds the
 * projects that are not in front into one line each (`foldNeeds`).
 */
export function NeedsList({
  rows,
  onAct,
  onDismiss,
  open = {},
  active = null,
  projectName = (id) => id,
}: {
  rows: NeedRow[];
  onAct: (row: NeedRow) => void;
  onDismiss: (row: NeedRow) => void;
  /** What shows under a row that was opened in place (a version's notes), by its key. */
  open?: Record<string, ReactNode>;
  /** The project in front: its rows stay open when the list folds. */
  active?: string | null;
  /** A project's name, for the line of a folded project. */
  projectName?: (id: string) => string;
}) {
  const [unfolded, setUnfolded] = useState<string[]>([]);
  const fold = foldNeeds(rows, active);
  const shown = [
    ...fold.open,
    ...fold.folded.flatMap((f) => (unfolded.includes(f.project) ? f.rows : [])),
  ];
  const closed = fold.folded.filter((f) => !unfolded.includes(f.project));
  return (
    <section aria-label="Needs you" className="home-needs">
      <div className="home-needs-head">
        <h2 id="needs-you" className="home-needs-title">
          {rows.length ? `Needs you · ${rows.length}` : 'Needs you'}
        </h2>
      </div>
      {rows.length === 0 ? (
        <p className="muted small home-needs-none">Nothing needs you</p>
      ) : (
        <ul className="home-needs-list">
          {shown.map((r) => {
            const when = waited(r.since);
            // A row that opens in place (a version's notes): its button says Show or Hide.
            const unfolds = r.to.kind === 'news';
            const opened = r.key in open;
            return (
              <li key={r.key} className={`home-need is-${r.kind}`}>
                <div className="home-need-row">
                  <span className="home-need-kind small">
                    <ThingTile thing={thingOfNeed(r.kind)} size={20} />
                    {KIND[r.kind]}
                  </span>
                  <span className="home-need-text">
                    {r.text}
                    {r.holds !== null && (
                      <span className="muted small home-need-holds">
                        {r.holds}
                      </span>
                    )}
                  </span>
                  {/* Every row has all its cells, so the buttons line up from row to row. */}
                  <span className="muted small home-need-when">{when}</span>
                  <button
                    type="button"
                    className={
                      r.kind === 'shellie'
                        ? 'btn btn-primary btn-sm'
                        : 'btn btn-sm'
                    }
                    aria-expanded={unfolds ? opened : undefined}
                    onClick={() => onAct(r)}
                  >
                    {unfolds && opened ? 'Hide' : r.action}
                  </button>
                  {r.dismissable ? (
                    <button
                      type="button"
                      className="ibtn home-need-x"
                      aria-label={`Put away: ${r.text}`}
                      onClick={() => onDismiss(r)}
                    >
                      <Dismiss12Regular aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="home-need-x" aria-hidden="true" />
                  )}
                </div>
                {open[r.key]}
              </li>
            );
          })}
        </ul>
      )}
      {closed.map((f) => (
        <button
          key={f.project}
          type="button"
          className="link small home-needs-more"
          onClick={() => setUnfolded((was) => [...was, f.project])}
        >
          {`${projectName(f.project)} · ${plural(f.rows.length, 'thing')}`}
        </button>
      ))}
    </section>
  );
}
