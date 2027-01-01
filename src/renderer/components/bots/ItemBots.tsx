import { Dismiss12Regular } from '@fluentui/react-icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BotOnItem, StartableBot } from '../../../shared/botStart';
import type { BotTarget } from '../../../shared/botTracker';
import { jobKey } from '../../../shared/botTracker';
import { errorMessage } from '../../../shared/errors';
import type { AgentId } from '../../../shared/agents';
import { api, tryInvoke } from '../../api';
import { useStore } from '../../store';
import { StartAgentMenu } from '../StartAgentMenu';
import { StartedBotFace } from './BotAvatar';

/**
 * The bots a person can start on an item of the project, by name; asked once, when the page opens. Why one cannot now
 * is asked when a menu opens.
 */
export function useStartableBots(connectionId: string | null): StartableBot[] {
  return useStartableBotsOf(connectionId ? [connectionId] : NONE)(connectionId);
}

const NONE: string[] = [];

/** The same for a list with items of several projects: each is asked once, whatever the number of its rows. */
export function useStartableBotsOf(
  connectionIds: string[],
): (connectionId: string | null) => StartableBot[] {
  const [bots, setBots] = useState<Record<string, StartableBot[]>>({});
  const asked = [...new Set(connectionIds)].sort().join('\n');
  useEffect(() => {
    setBots({});
    let live = true;
    for (const id of asked.split('\n').filter(Boolean))
      void api()
        .invoke('bot:startable', id)
        .then(
          (all) => live && setBots((now) => ({ ...now, [id]: all })),
          () => undefined,
        );
    return () => {
      live = false;
    };
  }, [asked]);
  return (id) => (id === null ? undefined : bots[id]) ?? NO_BOTS;
}
const NO_BOTS: StartableBot[] = [];

/** What a bot does with an item that has no task here. */
export const useBotOnItem = (
  connectionId: string,
  item: BotTarget,
): BotOnItem | null => {
  const key = jobKey(item).toLowerCase();
  return useStore(
    (s) =>
      s.onItems.find(
        (i) => i.project === connectionId && jobKey(i).toLowerCase() === key,
      ) ?? null,
  );
};

/**
 * The start of an item without a task: the Start button with its menu of agents and bots, or what a bot does with it,
 * with the same menu once that is over.
 */
export function ItemStart({
  connectionId,
  item,
  title,
  label,
  className,
  bots,
  disabled,
  onPick,
  onStart,
  children,
}: {
  connectionId: string;
  item: BotTarget;
  title: string;
  /** The work item's label, for the buttons' names. */
  label: string;
  /** The buttons' classes. */
  className: string;
  bots: StartableBot[];
  disabled: boolean;
  /** Starts a task with an agent; left out where New task asks for that. */
  onPick?: (agent: AgentId) => void;
  /** Starts a task; left out where none can be started. */
  onStart?: () => void;
  /** The Start button. */
  children: ReactNode;
}) {
  const notify = useStore((s) => s.notify);
  const on = useBotOnItem(connectionId, item);
  /** The bot that was just pressed, until its answer is here. */
  const [asking, setAsking] = useState<StartableBot | null>(null);
  const cell = useRef<HTMLSpanElement>(null);
  /** The pressed item was in a menu that is gone: the row takes the focus back. */
  const refocus = useRef(false);
  const shown = asking !== null || on !== null;
  useEffect(() => {
    if (!refocus.current || asking !== null) return;
    refocus.current = false;
    if (document.activeElement === document.body)
      cell.current?.querySelector('button')?.focus();
  });

  const startBot = async (bot: StartableBot) => {
    refocus.current = true;
    setAsking(bot);
    try {
      const r = await api().invoke('bot:start', connectionId, bot.botId, {
        ...item,
        title,
      });
      if (!r.ok) notify('error', `${bot.name} was not started. ${r.reason}`);
    } catch (e) {
      notify('error', errorMessage(e));
    } finally {
      setAsking(null);
    }
  };
  const off = () => {
    refocus.current = true;
    void tryInvoke(
      () => api().invoke('bot:startOff', connectionId, item),
      notify,
    );
  };
  const menu = {
    connectionId,
    item,
    known: bots,
    onPick: (bot: StartableBot) => void startBot(bot),
  };

  if (!shown)
    return onPick || bots.length > 0 ? (
      <span ref={cell}>
        <StartAgentMenu
          label={label}
          className={className}
          disabled={disabled}
          onPick={onPick}
          bots={menu}
        >
          {children}
        </StartAgentMenu>
      </span>
    ) : (
      children
    );
  return (
    <span ref={cell} className="item-bot" onClick={(e) => e.stopPropagation()}>
      {on && asking === null ? (
        <BotSays on={on} label={label} bots={bots} />
      ) : (
        <span className="item-bot-says">
          {asking && <StartedBotFace botId={asking.botId} bots={bots} />}
          <span className="item-bot-text">{`${asking?.name}…`}</span>
        </span>
      )}
      {asking === null && on?.off === 'queue' && (
        <button
          type="button"
          className="ibtn item-bot-off"
          aria-label={`Take ${label} out of the line of ${on.bot}`}
          title="Take it out of the line"
          onClick={off}
        >
          <Dismiss12Regular aria-hidden="true" />
        </button>
      )}
      {asking === null && on?.off === 'row' && (
        <StartAgentMenu
          label={label}
          className="btn item-bot-more"
          disabled={disabled}
          onPick={onPick}
          onStart={onPick ? undefined : onStart}
          bots={menu}
          away={{ why: on.why, onPick: off }}
        />
      )}
    </span>
  );
}

/** What the bot does, in words; a click opens the run it is about. */
export function BotSays({
  on,
  label,
  bots,
}: {
  on: BotOnItem;
  label: string;
  bots?: StartableBot[];
}) {
  const { runId } = on;
  const isReason = on.state === 'failed' && on.does === 'could not' && !!on.why;
  const does = isReason ? `${on.does}: ${on.why}` : on.does;
  const text = (
    <>
      <StartedBotFace botId={on.botId} bots={bots} />
      <span className="item-bot-text">
        <span className="item-bot-name">{on.bot} </span>
        {does}
      </span>
    </>
  );
  const full = `${on.bot} ${does}`;
  const hint = on.why && !isReason ? `${full}. ${on.why}` : full;
  const className = `item-bot-says is-${on.state}`;
  return runId === null ? (
    <span className={className} title={hint} aria-label={hint} role="note">
      {text}
    </span>
  ) : (
    <button
      type="button"
      className={className}
      title={hint}
      aria-label={`${label}: ${full}`}
      aria-description={isReason ? undefined : (on.why ?? undefined)}
      onClick={() => {
        const { connectionId, setConnectionId, go } = useStore.getState();
        // The page is of the active project; Home shows items of the others too.
        if (connectionId !== on.project) setConnectionId(on.project);
        go({ kind: 'bot-run', runId });
      }}
    >
      {text}
    </button>
  );
}
