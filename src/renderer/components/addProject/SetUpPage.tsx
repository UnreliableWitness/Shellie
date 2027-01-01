import type { ReactNode } from 'react';

export const NEW_STEPS = ['Choose', 'Set up', 'Ready'];
export const JOIN_STEPS = ['Sign in', 'Set up', 'Ready'];

/** A page of setting up a project: its steps at the top, what is asked on the left and the project drawn on the right. */
export function SetUpPage({
  title,
  sub,
  at,
  steps = NEW_STEPS,
  map,
  actions,
  children,
}: {
  title: string;
  sub?: ReactNode;
  /** The step it is at; absent: no steps are shown. */
  at?: number;
  steps?: string[];
  /** Beside the page, or under it when there is little room. */
  map?: ReactNode;
  /** The buttons, which stay in sight when the page is long. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="page set-up">
      {at !== undefined && (
        <ol className="set-up-steps" aria-label="Steps">
          {steps.map((s, i) => (
            <li
              key={s}
              aria-current={i === at ? 'step' : undefined}
              data-state={i < at ? 'done' : i === at ? 'now' : 'next'}
            >
              <span className="set-up-badge" aria-hidden="true">
                {i < at ? '✓' : i + 1}
              </span>
              {s}
              {i < at && <span className="visually-hidden"> (done)</span>}
            </li>
          ))}
        </ol>
      )}
      <div className="set-up-room">
        <div className="set-up-body">
          <header>
            <h1>{title}</h1>
            {sub && <p className="muted">{sub}</p>}
          </header>
          {children}
          {actions && <div className="set-up-actions">{actions}</div>}
        </div>
        {map && <aside className="set-up-map">{map}</aside>}
      </div>
    </div>
  );
}
