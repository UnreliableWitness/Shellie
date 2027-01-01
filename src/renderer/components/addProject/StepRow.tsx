import type { ReactNode } from 'react';

const SIGN = { done: '✓', run: '', wait: '', ask: '!' } as const;
const WORD = {
  done: 'Done',
  run: 'Under way',
  wait: 'Later',
  ask: 'Needs you',
} as const;

/** A line of what Shellie does: where it is, what it is about and what the person can do with it. */
export function StepRow({
  state,
  title,
  detail,
  children,
}: {
  state: keyof typeof SIGN;
  title: ReactNode;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="set-up-step" data-state={state}>
      <span className="set-up-badge" role="img" aria-label={WORD[state]}>
        {SIGN[state]}
      </span>
      <span className="grow">
        <strong>{title}</strong>
        {detail && <span className="muted">{detail}</span>}
      </span>
      {children}
    </li>
  );
}
