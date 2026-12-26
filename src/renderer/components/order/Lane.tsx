import { Add16Regular } from '@fluentui/react-icons';
import { Fragment, type ReactNode } from 'react';
import type { Vendor } from '../../../shared/budget';
import type { BudgetToday } from '../../../shared/budgetToday';
import { usedPct } from '../budget/BudgetBar';
import type { CardState } from './taskRow';

export type LaneCard = {
  agent: string;
  model: string;
  vendor: Vendor | null;
  budget: BudgetToday | null;
  state: CardState;
};

/** How much of today's share is left, as a bar in the budget's colour. */
export function LeftBar({ budget }: { budget: BudgetToday | null }) {
  return (
    <span className="order-bar" aria-hidden="true">
      {budget && <i style={{ width: `${100 - usedPct(budget)}%` }} />}
    </span>
  );
}

/** One kind of work, and the agents that do it from left to right. The lit card does the next piece. */
export function Lane({
  name,
  note,
  aside,
  cards,
  active,
  shared = false,
  open,
  onOpen,
  onAdd,
  addLabel = 'Add another',
  end,
  children,
}: {
  name: string;
  note?: string;
  aside?: ReactNode;
  cards: LaneCard[];
  /** -1: none, it waits. */
  active: number;
  /** The cards stand beside each other, not one after the other. */
  shared?: boolean;
  /** The card that is changed. */
  open: number | null;
  onOpen: (i: number | null) => void;
  onAdd?: () => void;
  addLabel?: string;
  end?: CardState | null;
  /** Under the cards: where the open one is changed. */
  children?: ReactNode;
}) {
  return (
    <section className="order-lane" aria-label={name}>
      <div className="order-lane-head">
        <h3>{name}</h3>
        {note && <span className="muted">{note}</span>}
        {aside}
      </div>
      <div className={shared ? 'order-cards is-shared' : 'order-cards'}>
        {cards.map((c, i) => (
          <Fragment key={i}>
            {i > 0 && !shared && (
              <svg
                className={i <= active ? 'order-arrow is-on' : 'order-arrow'}
                width="36"
                height="16"
                viewBox="0 0 36 16"
                aria-hidden="true"
              >
                <path d="M4 8h26M25 3l5 5-5 5" />
              </svg>
            )}
            <button
              type="button"
              className={[
                'order-card',
                `is-${c.vendor ?? 'none'}`,
                ...(i === active ? ['is-active'] : []),
              ].join(' ')}
              aria-expanded={open === i}
              aria-label={`${name}, ${i + 1}: ${c.agent}, ${c.model}. ${c.state.text}`}
              onClick={() => onOpen(open === i ? null : i)}
            >
              <span className="order-card-agent">
                <i className="order-dot" aria-hidden="true" />
                {c.agent}
              </span>
              <span className="order-card-model">{c.model}</span>
              <LeftBar budget={c.budget} />
              <span className={`order-card-state is-${c.state.tone}`}>
                {c.state.text}
              </span>
            </button>
          </Fragment>
        ))}
        {onAdd && (
          <button
            type="button"
            className="order-add"
            aria-label={`${addLabel} for ${name}`}
            onClick={onAdd}
          >
            <Add16Regular aria-hidden="true" />
            {addLabel}
          </button>
        )}
        {end && (
          <p
            role="status"
            className={
              end.tone === 'warn' ? 'order-end text-warn' : 'order-end muted'
            }
          >
            {end.text}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}
