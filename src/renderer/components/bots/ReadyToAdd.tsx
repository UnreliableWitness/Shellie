import { blocksOf, readyBot } from '../../../shared/bots';
import type { BotsView } from '../../../shared/botView';
import { BotAvatar } from './BotAvatar';
import { doesWords, trackerWords } from './botWords';

/** The bot that is being made here and waits as a draft, and the ready-made bots the project does not have. */
export function ReadyToAdd({
  view,
  busy,
  onAdd,
  onOpenDraft,
}: {
  view: BotsView;
  busy: boolean;
  onAdd: (id: string) => void;
  onOpenDraft: () => void;
}) {
  const draft = view.making?.draft?.text ? view.making : null;
  const ready = view.addable.flatMap((id) => readyBot(id) ?? []);
  if (!draft && ready.length === 0) return null;
  return (
    <section aria-label="Ready to add" className="bots-section">
      <h2 className="home-band-title">Ready to add</h2>
      {ready.length > 0 && (
        <p className="muted small">
          Adding a bot is for the whole team. It starts by practising: it does
          the real work and shows the result only on the computer that ran it.
          It runs on a computer only after its owner allowed it there.
        </p>
      )}
      <ul className="bot-ready">
        {draft && (
          <li className="card bot-ready-bot">
            <BotAvatar creature={draft.creature} size={40} dim />
            <div className="bot-ready-words">
              <strong>{draft.bot.name || 'Your new bot'}</strong>
              <span className="muted small">
                Your draft. Only you see it until you add it.
              </span>
              <button type="button" className="link" onClick={onOpenDraft}>
                Open your draft
              </button>
            </div>
          </li>
        )}
        {ready.map((r) => (
          <li key={r.id} className="card bot-ready-bot">
            <BotAvatar creature={blocksOf(r).creature} size={40} />
            <div className="bot-ready-words">
              <strong>{r.name}</strong>
              <span className="muted small">
                {doesWords(r, trackerWords(view))}
              </span>
              <button
                type="button"
                className="link"
                aria-label={`Add ${r.name}`}
                disabled={busy}
                onClick={() => onAdd(r.id)}
              >
                Add
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
