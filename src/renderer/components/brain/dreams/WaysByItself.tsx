import { plural } from '../../../../shared/text';
import type { WayDone } from '../../../../shared/ways';
import { api } from '../../../api';
import { HelpTip } from '../../ui/HelpTip';
import { useWaysAct } from '../ways/useWays';
import { whenLine } from '../ways/wayWords';

/** What was done, as one line: "This week Shellie added 9 ways and merged 4". */
function doneLine(done: WayDone[]): string {
  const of = (kind: WayDone['kind']) => done.filter((d) => d.kind === kind);
  const merged = of('merge').reduce((n, d) => n + d.others.length, 0);
  const parts = [
    of('new').length && `added ${plural(of('new').length, 'way')}`,
    of('change').length && `sharpened ${of('change').length}`,
    merged && `merged ${merged} into others`,
  ].filter(Boolean);
  return `This week Shellie ${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')}.`;
}
const SAYS: Record<WayDone['kind'], string> = {
  new: 'Added',
  change: 'Changed',
  merge: 'Merged',
};

/** What Shellie did with the ways without a yes, each to be taken back, and how many new ones wait without asking. */
export function WaysByItself({
  brainId,
  done,
  waits,
  onLook,
  reread,
}: {
  brainId: string;
  done: WayDone[];
  waits: number;
  /** Shows those that wait among what is asked. */
  onLook: () => void;
  reread: () => Promise<void>;
}) {
  const { busy, error, run } = useWaysAct(reread);
  if (!done.length && !waits) return null;
  const line = doneLine(done);
  const waitLine = `${plural(waits, 'new way waits', 'new ways wait')} on this computer.`;
  return (
    <section
      className="brain-ways-by-itself"
      aria-label="What Shellie did by itself"
    >
      {done.length > 0 && (
        <details>
          <summary>{line}</summary>
          <p className="muted small">
            In the last 7 days. How tasks end decides which ways stay in use.
            What you take back is not proposed again.
          </p>
          <ul className="brain-ways-others">
            {done.map((d) => (
              <li key={d.id}>
                {SAYS[d.kind]}: {whenLine(d)}
                {d.others.length > 0 && (
                  <span className="muted small">
                    {' '}
                    took in{' '}
                    {d.others.map((when) => whenLine({ when })).join('; ')}
                  </span>
                )}{' '}
                <button
                  type="button"
                  className="link small"
                  aria-label={`Take back: ${whenLine(d)}`}
                  aria-disabled={busy !== null || undefined}
                  onClick={() =>
                    void run('ways-undo', () =>
                      api().invoke('brain:ways:undo', brainId, d.id),
                    )
                  }
                >
                  Take back
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {waits > 0 && (
        <p className="muted small">
          <span>{waitLine}</span>
          <HelpTip label={waitLine}>
            <p>
              Colleagues share this brain. A new way goes in once the work it
              came from was accepted without a change asked, or a second task
              shows it too.
            </p>
          </HelpTip>{' '}
          <button type="button" className="link small" onClick={onLook}>
            Look at them now
          </button>
        </p>
      )}
      {error && (
        <p className="brain-error small" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
