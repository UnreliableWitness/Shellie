import { useState, type ReactNode } from 'react';
import {
  GRANT_BEFORE_BUILDS,
  botGrant,
  botModelLabel,
  botSeen,
} from '../../../../shared/bots';
import { itemName } from '../../../../shared/botPr';
import { needsPerson } from '../../../../shared/botState';
import type { BotCard, BotsView } from '../../../../shared/botView';
import { api } from '../../../api';
import { AgentPicker } from '../AgentPicker';
import { Refused } from '../BotBits';
import { forTheTeam, offHere, startAgainWords } from '../botWords';
import { trackerWords } from '../../../../shared/trackers';
import { useBotActions } from '../useBotActions';
import { agentWords } from '../buildHere';
import { BuildLimit } from './BuildLimit';
import { BUILD_MAY, BUILD_NEVER, NotALockedRoom } from './implementerMay';
import { BotMay } from './MayTab';

/**
 * In the place of the state while the bot needs the person's OK: what it may do, with which agent and in whose name.
 * Where bots are off here the OK is also what turns them on. Keyed by what was read (`botSeen`): the box is for the
 * bot as it is shown.
 *
 * With `onLater` it asks the Implementer's OK for building, on top of one that lets it check and ask: only what is new
 * is listed, the state stays beside it, and nothing changes until the person says yes.
 */
export function AllowCard({
  project,
  view,
  card,
  onLater,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
  onLater?: () => void;
}) {
  const bot = card.bot;
  const { act, run, busy, error } = useBotActions(project);
  /** What the box was ticked for: with another agent the card can say something else. */
  const [readOf, setReadOf] = useState<string | null>(null);
  const seen = botSeen(bot, card.agent.model);
  const read = readOf === seen;
  /** The limit that is typed cannot be saved. */
  const [badLimit, setBadLimit] = useState(false);
  const limit = view.building?.limits[bot.id];
  const off = offHere(view, card);
  const again = startAgainWords(view, 'too');
  const ready = card.agent.model !== null && !needsPerson(card.hold);
  const isForClaude = view.settings.accepted[bot.id] === botGrant(bot);
  const before = view.settings.accepted[bot.id] !== undefined;
  // It can be tried without an OK, and a run may still go that began before it changed.
  const atWork = view.running?.botId === bot.id ? view.running : null;
  const allow = () =>
    run(() =>
      off
        ? api().invoke('bot:switchOn', project, { [bot.id]: seen })
        : api().invoke('bot:accept', project, bot.id, seen),
    );
  return (
    <section className="card bot-allow" aria-labelledby="bot-allow">
      <h2 id="bot-allow">Allow {bot.name} on this computer?</h2>
      <p>
        {onLater
          ? `${isForClaude ? 'You allowed it to build with Claude Code. With OpenCode a command or a script can reach more, so that needs your OK again.' : view.settings.accepted[bot.id] === GRANT_BEFORE_BUILDS ? 'You allowed it before. It can now build as well, so it needs your OK again.' : 'You allowed it to build before. It now also uses other systems and your MCP servers, as you do, so it needs your OK again.'} Until then it goes on checking and asking.`
          : before
            ? 'You allowed it before. Since then it may do something else, or look back at older work, so it needs your OK again.'
            : 'It runs on this computer only after you read what it may do and allow it.'}{' '}
        {bot.kind === 'implementer'
          ? bot.shadow
            ? 'It practises first: nothing leaves this computer until you say so.'
            : 'For the team it is live: it asks on items and starts the ones it builds. No code leaves this computer until you press the button.'
          : bot.shadow
            ? 'It practises first: it posts nothing until someone lets it go live for the team.'
            : bot.kind === 'auditor'
              ? 'Only you see what it finds.'
              : forTheTeam(card)}
      </p>
      {atWork && !onLater && (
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
      {onLater ? (
        <div className="bot-may">
          <Points
            title={isForClaude ? 'What it may do' : 'New: what it may do'}
            points={BUILD_MAY}
          />
          <Points title="It never" points={BUILD_NEVER}>
            <NotALockedRoom model={card.agent.model} />
          </Points>
        </div>
      ) : (
        <BotMay view={view} card={card} more={false} />
      )}
      <div className="bot-allow-how">
        <section aria-label="It runs with">
          <h3>It runs with</h3>
          <RunsWith
            // A bot without an agent has to get one before anything else.
            open={!onLater || !ready}
            model={card.agent.model}
          >
            <AgentPicker
              project={project}
              view={view}
              botId={bot.id}
              from="allow"
            />
          </RunsWith>
          {bot.kind === 'implementer' && <CanItBuild view={view} card={card} />}
        </section>
        {limit && (
          <BuildLimit
            project={project}
            botId={bot.id}
            limit={limit.limit}
            onProblem={setBadLimit}
          />
        )}
        {!onLater && (
          <section aria-label="In your name">
            <h3>In your name</h3>
            {bot.kind === 'auditor' ? (
              <p>
                It writes nothing in {trackerWords(view).tracker}. It uses your
                own licence, and a page it keeps in the brain for you is in your
                name.
              </p>
            ) : (
              <p>
                What it writes from this computer is written as{' '}
                <strong>{view.signedInAs ?? 'you'}</strong> in{' '}
                {trackerWords(view).tracker}, and uses your own licence.
              </p>
            )}
          </section>
        )}
      </div>
      {off && (
        <p>
          Bots are off on this computer: your OK turns them on here.
          {again && ` ${again}`}
        </p>
      )}
      <label className="checkbox">
        <input
          type="checkbox"
          checked={read}
          onChange={(e) => setReadOf(e.target.checked ? seen : null)}
        />
        <span>I have read what this bot may do in my name.</span>
      </label>
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!read || !ready || badLimit || busy}
          onClick={() => void allow()}
        >
          Allow on this computer
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={
            onLater ??
            (() =>
              void run(() => api().invoke('bot:botOff', project, bot.id, true)))
          }
        >
          {onLater ? 'Not now' : 'Not on this computer'}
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

const Points = ({
  title,
  points,
  children,
}: {
  title: string;
  points: string[];
  children?: ReactNode;
}) => (
  <section aria-label={title}>
    <h3>{title}</h3>
    <ul>
      {points.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
    {children}
  </section>
);

/** The agent it runs with, and behind Change the picker; `open`: the picker is there from the start. */
function RunsWith({
  open,
  model,
  children,
}: {
  open: boolean;
  model: string | null;
  children: ReactNode;
}) {
  const [changing, setChanging] = useState(open);
  if (changing || open || model === null) return children;
  return (
    <p className="bot-runs-with">
      {botModelLabel(model)}{' '}
      <button
        type="button"
        className="btn btn-sm"
        aria-label="Change the agent"
        onClick={() => setChanging(true)}
      >
        Change
      </button>
    </p>
  );
}

/** Which agents can build: said before the choice, and what follows from one that cannot. */
function CanItBuild({ view, card }: { view: BotsView; card: BotCard }) {
  const { model } = card.agent;
  const cannot = agentWords(view, model);
  return (
    <p className={`small ${cannot ? 'text-warn' : 'muted'}`}>
      {cannot ??
        (view.building?.opencode
          ? `Claude Code can build here. ${view.building.opencode} Codex cannot build yet.`
          : 'Claude Code and OpenCode can both build. OpenCode does not in a repository that has an OpenCode plugin of its own or names a git address in opencode.json. Codex cannot build yet.')}
    </p>
  );
}
