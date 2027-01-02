import {
  ChevronDown16Regular,
  ChevronRight16Regular,
} from '@fluentui/react-icons';
import { useEffect, useRef, useState } from 'react';
import type { SetupState } from '../../../shared/types';
import { StepList } from '../StepList';

/** Every step with its time and the log, behind a fold that opens by itself when the setup fails. */
export function SetupOutput({
  state,
  failed,
}: {
  state: SetupState;
  failed: boolean;
}) {
  // What the person chose holds until the setup fails or goes on again.
  const [chosen, setChosen] = useState<{ failed: boolean; open: boolean }>();
  const open = chosen?.failed === failed ? chosen.open : failed;
  return (
    <section className="setup-output" aria-label="What happens">
      <button
        type="button"
        className="setup-output-toggle muted"
        aria-expanded={open}
        onClick={() => setChosen({ failed, open: !open })}
      >
        {open ? (
          <ChevronDown16Regular aria-hidden="true" />
        ) : (
          <ChevronRight16Regular aria-hidden="true" />
        )}
        {failed ? 'What happened' : 'Show what happens'}
      </button>
      {open && (
        <div className="setup-output-body">
          <StepList steps={state.steps} />
          <SetupLog log={state.log} />
        </div>
      )}
    </section>
  );
}

function SetupLog({ log }: { log: string[] }) {
  const [follow, setFollow] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (follow && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [log.length, follow]);
  return (
    <section className="setup-log" aria-label="Setup log">
      <div className="setup-log-head">
        <span>Log</span>
        <label className="checkbox small">
          <input
            type="checkbox"
            checked={follow}
            onChange={(e) => setFollow(e.target.checked)}
          />
          Follow
        </label>
      </div>
      <div className="setup-log-body" ref={ref}>
        {log.map((line, i) => (
          <div key={i}>{line}</div>
        ))}
      </div>
    </section>
  );
}
