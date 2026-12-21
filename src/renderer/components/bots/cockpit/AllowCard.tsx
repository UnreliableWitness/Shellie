import { useState } from 'react';
import { botSeen } from '../../../../shared/bots';
import { itemName } from '../../../../shared/botPr';
import { needsPerson } from '../../../../shared/botState';
import type { BotCard, BotsView } from '../../../../shared/botView';
import { api } from '../../../api';
import { AgentPicker } from '../AgentPicker';
import { Refused } from '../BotBits';
import {
  botNames,
  forTheTeam,
  offHere,
  startAgain,
  trackerWords,
} from '../botWords';
import { useBotActions } from '../useBotActions';
import { BotMay } from './MayTab';

/**
 * In the place of the state while the bot needs the person's OK: what it may do, with which agent and in whose name.
 * Where bots are off here the OK is also what turns them on. Keyed by what was read (`botSeen`): the box is for the
 * bot as it is shown.
 */
export function AllowCard({
  project,
  view,
  card,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
}) {
  const bot = card.bot;
  const { act, run, busy, error } = useBotActions(project);
  const [read, setRead] = useState(false);
  const off = offHere(view);
  const again = off ? startAgain(view) : [];
  const ready = card.agent.model !== null && !needsPerson(card.hold);
  const before = view.settings.accepted[bot.id] !== undefined;
  // It can be tried without an OK, and a run may still go that began before it changed.
  const atWork = view.running?.botId === bot.id ? view.running : null;
  const allow = () =>
    run(() =>
      off
        ? api().invoke('bot:switchOn', project, { [bot.id]: botSeen(bot) })
        : api().invoke('bot:accept', project, bot.id, botSeen(bot)),
    );
  return (
    <section className="card bot-allow" aria-labelledby="bot-allow">
      <h2 id="bot-allow">Allow {bot.name} on this computer?</h2>
      <p>
        {before
          ? 'You allowed it before. Since then it may do something else, or look back at older work, so it needs your OK again.'
          : 'It runs on this computer only after you read what it may do and allow it.'}{' '}
        {bot.shadow
          ? 'It practises first: it posts nothing until someone lets it go live for the team.'
          : forTheTeam(card)}
      </p>
      {atWork && (
        <p>
          {atWork.kind === 'try'
            ? 'It is being tried'
            : 'A run that began before is still going,'}{' '}
          on {itemName(atWork.itemId, atWork.itemTitle, atWork.repo)}.{' '}
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => act('stop')}
          >
            Stop
          </button>
        </p>
      )}
      <BotMay view={view} card={card} more={false} />
      <div className="bot-allow-how">
        <section aria-label="It runs with">
          <h3>It runs with</h3>
          <AgentPicker
            project={project}
            view={view}
            botId={bot.id}
            from="allow"
          />
        </section>
        <section aria-label="In your name">
          <h3>In your name</h3>
          <p>
            What it writes from this computer is written as{' '}
            <strong>{view.signedInAs ?? 'you'}</strong> in{' '}
            {trackerWords(view).tracker}, and uses your own licence.
          </p>
        </section>
      </div>
      {off && (
        <p>
          Bots are off on this computer: your OK turns them on here.
          {again.length > 0 &&
            ` ${botNames(again)} ${again.length === 1 ? 'starts' : 'start'} again too.`}
        </p>
      )}
      <label className="checkbox">
        <input
          type="checkbox"
          checked={read}
          onChange={(e) => setRead(e.target.checked)}
        />
        <span>I have read what this bot may do in my name.</span>
      </label>
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!read || !ready || busy}
          onClick={() => void allow()}
        >
          Allow on this computer
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            void run(() => api().invoke('bot:botOff', project, bot.id, true))
          }
        >
          Not on this computer
        </button>
        {!ready && (
          <span className="muted small">
            Choose an agent that works for it first.
          </span>
        )}
      </div>
      <Refused why={error} />
    </section>
  );
}
