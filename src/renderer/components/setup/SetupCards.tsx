import type { CardState, SetupCard } from '../../setupCards';
import { ICON } from '../StepList';
import { ThingTile } from '../ui/ThingTile';

const WORD: Record<CardState, string> = {
  failed: 'Failed',
  busy: 'Busy',
  look: 'Look at this',
  ready: 'Ready',
  started: 'Started',
  next: 'Next',
  waits: 'Waits',
};
const MARK: Record<CardState, string> = {
  failed: ICON.failed,
  busy: ICON.running,
  look: ICON.warn,
  ready: ICON.done,
  started: '',
  next: '',
  waits: '',
};

/** What the task gets, in a card each with how far it is, under a bar with a piece per card. */
export function SetupCards({ cards }: { cards: SetupCard[] }) {
  return (
    <div className="setup-cards" data-count={cards.length}>
      <div className="setup-bar" aria-hidden="true">
        {cards.map((c) => (
          <span key={c.id} data-state={c.state ?? 'none'} />
        ))}
      </div>
      <ul className="setup-cards-grid">
        {cards.map((c) => (
          <li
            key={c.id}
            className="setup-card"
            data-state={c.state ?? 'none'}
            aria-label={c.title}
          >
            <div className="setup-card-head">
              <ThingTile thing={c.thing} size={40} />
              <div className="setup-card-name">
                <h2>{c.title}</h2>
                {c.state && (
                  <span className="setup-card-state small">
                    {WORD[c.state]}
                  </span>
                )}
              </div>
              {c.state && (
                <span className="setup-card-mark" aria-hidden="true">
                  {MARK[c.state]}
                </span>
              )}
            </div>
            <dl className="setup-card-facts">
              {c.facts.map((f) => (
                <div key={f.label}>
                  <dt className="muted">{f.label}</dt>
                  <dd className={f.mono ? 'mono small' : undefined}>
                    {f.text}
                  </dd>
                </div>
              ))}
            </dl>
            {c.warnings.map((w) => (
              <p key={w} className="setup-card-warning text-warn small">
                {w}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
