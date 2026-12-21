import { useEffect, useState } from 'react';
import { blocksOf, NEW_BOT, readyBot } from '../../../shared/bots';
import type { BotsView } from '../../../shared/botView';
import { api } from '../../api';
import { BotAvatar } from './BotAvatar';
import { doesWords, trackerWords } from './botWords';
import { useBotActions } from './useBotActions';

/** How long a bot that was added may take to show up before adding is offered again: its view may fail to load. */
const ARRIVES_MS = 2500;

/**
 * The bot that is being made here and waits as a draft, and the ready-made bots the project does not have. One that
 * is added opens once the project's view has it: before that its page would say it is gone.
 */
export function ReadyToAdd({
  project,
  view,
  onOpen,
}: {
  project: string;
  view: BotsView;
  onOpen: (botId: string) => void;
}) {
  const { run, busy, error } = useBotActions(project);
  const [added, setAdded] = useState<string | null>(null);
  const arrived = added !== null && view.bots.some((b) => b.bot.id === added);
  useEffect(() => {
    if (added === null) return;
    if (arrived) return onOpen(added);
    const late = setTimeout(() => setAdded(null), ARRIVES_MS);
    return () => clearTimeout(late);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- onOpen is new each time the page is drawn
  }, [added, arrived]);
  const add = async (id: string) => {
    if (await run(() => api().invoke('bot:add', project, id))) setAdded(id);
  };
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
      {error && (
        <p role="alert" className="small text-red">
          {error}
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
              <button
                type="button"
                className="link"
                onClick={() => onOpen(NEW_BOT)}
              >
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
                disabled={busy || added !== null}
                onClick={() => void add(r.id)}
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
