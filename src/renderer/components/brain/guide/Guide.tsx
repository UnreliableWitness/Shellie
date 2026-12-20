import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GuideState, GuideStep } from './guideSteps';

const SAID: Record<GuideState, string> = {
  done: 'Done',
  now: 'Now',
  problem: 'Needs you',
  todo: 'Later',
};

/**
 * `children(step)` draws the open step's body; done and todo steps have none. `ownStatus`: a step has a status line of
 * its own, so the ticks are told without that role.
 */
export function Guide(p: {
  label: string;
  steps: GuideStep[];
  children: (s: GuideStep) => ReactNode;
  ownStatus?: boolean;
}) {
  const before = useRef<Map<string, GuideState> | null>(null);
  const [said, setSaid] = useState('');
  useEffect(() => {
    const prev = before.current;
    before.current = new Map(p.steps.map((s) => [s.id, s.state]));
    if (!prev) return;
    const ticked = p.steps.filter(
      (s) => s.state === 'done' && prev.has(s.id) && prev.get(s.id) !== 'done',
    );
    if (ticked.length > 0)
      setSaid(ticked.map((s) => `${s.title}: done`).join('. '));
    else if (
      p.steps.some((s) => s.state !== 'done' && prev.get(s.id) === 'done')
    )
      setSaid('');
  }, [p.steps]);
  return (
    <>
      <ol className="guide" aria-label={p.label}>
        {p.steps.map((s, n) => (
          <li
            key={s.id}
            className={`step-card guide-step is-${s.state}`}
            aria-current={
              s.state === 'now' || s.state === 'problem' ? 'step' : undefined
            }
          >
            <span
              className={`step-mark${s.state === 'done' ? ' is-done' : ''}${s.state === 'now' ? ' is-current' : ''}${s.state === 'problem' ? ' is-problem' : ''}`}
              aria-hidden="true"
            >
              {s.state === 'done' ? '✓' : s.state === 'problem' ? '!' : n + 1}
            </span>
            <div className="step-card-body">
              <h3>
                {s.title}
                <span className="visually-hidden"> ({SAID[s.state]})</span>
              </h3>
              {s.note && <p className="small muted">{s.note}</p>}
              {(s.state === 'now' || s.state === 'problem') && p.children(s)}
            </div>
          </li>
        ))}
      </ol>
      <div
        className="visually-hidden"
        role={p.ownStatus ? undefined : 'status'}
        aria-live="polite"
        aria-atomic="true"
      >
        {said}
      </div>
    </>
  );
}
