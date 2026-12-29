import { LINE_DAYS } from '../../../shared/line';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { NO_SUBSCRIBE, useLiveQuery } from '../../hooks/useLiveQuery';
import { LINE_STAGE, LineCounts } from '../../lineWords';
import { activeConnection, useStore } from '../../store';
import { track } from '../../telemetry';
import { HelpTip } from '../ui';

/** The active project's line in one row. `ready`: the rest of Home is there, so it may ask. */
export function LineRow({ ready }: { ready: boolean }) {
  const connection = useStore(activeConnection);
  return connection ? (
    <Counts key={connection.id} connection={connection} ready={ready} />
  ) : null;
}

function Counts({
  connection,
  ready,
}: {
  connection: Connection;
  ready: boolean;
}) {
  const { id, project } = connection;
  const go = useStore((s) => s.go);
  const { value, error } = useLiveQuery(
    ready ? () => api().invoke('line:get', id) : null,
    NO_SUBSCRIBE,
    [id, ready],
  );
  if (value ? value.items.length === 0 : error) return null;
  const title = `${project}, from item to merged`;
  return (
    <section aria-label={title} className="home-line">
      <span className="home-line-title">
        {title}{' '}
        <HelpTip label={title}>
          <LineCounts /> Merged counts the last {LINE_DAYS.merged} days. A plus
          means that there are more.
        </HelpTip>
      </span>
      {value ? (
        <span className="home-line-stages">
          {value.stages.map((s) => (
            <button
              key={s}
              type="button"
              className="link"
              onClick={() => {
                track('home.clicked', { band: 'line' });
                go({ kind: 'project', stage: s });
              }}
            >
              {value.items.filter((i) => i.stage === s).length}
              {value.more.includes(s) ? '+' : ''} {LINE_STAGE[s].toLowerCase()}
            </button>
          ))}
          {value.problem && (
            <span className="muted" title={value.problem}>
              Not everything could be read
            </span>
          )}
        </span>
      ) : (
        <span className="muted">Loading…</span>
      )}
    </section>
  );
}
