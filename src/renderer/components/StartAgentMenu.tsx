import { Bot16Regular, ChevronDown12Regular } from '@fluentui/react-icons';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { AGENT_IDS, AGENT_LABELS, type AgentId } from '../../shared/agents';
import { startName, type StartableBot } from '../../shared/botStart';
import type { BotTarget } from '../../shared/botTracker';
import { openModels } from '../../shared/agentRoles';
import type { AgentModels } from '../../shared/taskOrder';
import type { DefaultTerminals } from '../../shared/terminals';
import {
  agentsFor,
  paidFrom,
  pickedModel,
  type RoomToday,
  roomWords,
} from '../../shared/roomToday';
import { api } from '../api';
import { eur } from '../format';
import { PopupMenu } from './ui';

/**
 * A Start button with a chevron next to it: a menu of the installed agents, the ones ticked in Settings marked as the
 * default; picking one starts the task with that agent (#313). Clicks stay inside, so a sprint row does not open
 * its work item. Under them the bots that can be started on the item (`bots`); one that cannot now says why.
 */
export function StartAgentMenu({
  label,
  className,
  disabled,
  verb = 'Start',
  markDefaults = true,
  onPick,
  onStart,
  bots,
  away,
  children,
}: {
  /** The work item's label, for the button's name. */
  label: string;
  className: string;
  disabled?: boolean;
  /** What the main button does, for the chevron's hint and the menu's name: Start, or Reopen. */
  verb?: string;
  /** Marks the agents ticked in Settings as "(default)": what the main button starts. Off where it does not. */
  markDefaults?: boolean;
  /** Left out where the agent is chosen later (New task). */
  onPick?: (agent: AgentId) => void;
  /** "Start a task" in the menu, where there is no Start button and no agent to pick. */
  onStart?: () => void;
  bots?: {
    connectionId: string;
    item: BotTarget;
    /** Their names, as they were when the page opened. */
    known: StartableBot[];
    onPick: (bot: StartableBot) => void;
  };
  /** Puts away what the row says of a bot; `why` is the part a narrow row cuts off. */
  away?: { why: string | null; onPick: () => void };
  /** The Start button; left out in a row that says what a bot does. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [found, setFound] = useState<AgentId[] | null>(null);
  const [defaults, setDefaults] = useState<DefaultTerminals | null>(null);
  /** The models of the agents outside the order. */
  const [own, setOwn] = useState<AgentModels | undefined>(undefined);
  /** The bots with why one cannot now; null until that was asked. */
  const [asked, setAsked] = useState<StartableBot[] | null>(null);
  const [room, setRoom] = useState<RoomToday | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const { connectionId, item } = bots ?? {};
  const { itemId, repo } = item ?? {};
  const hasBots = (bots?.known.length ?? 0) > 0;

  useEffect(() => {
    if (!open || !hasBots || !connectionId || itemId === undefined) return;
    let live = true;
    setAsked(null);
    void api()
      .invoke('bot:startable', connectionId, { itemId, repo: repo ?? null })
      // Not answered: the start itself still says why when it cannot.
      .then(
        (all) => live && setAsked(all),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [open, hasBots, connectionId, itemId, repo]);

  useEffect(() => {
    if (!open || !onPick) return;
    let live = true;
    // Without an answer the menu only names the agents.
    void api()
      .invoke('agents:room')
      .then(
        (r) => live && setRoom(r),
        () => undefined,
      );
    return () => {
      live = false;
    };
    // `onPick` is new at every render; only whether it is there counts.
  }, [open, onPick === undefined]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void Promise.all([
      api().invoke('agents:detect', false),
      api().invoke('settings:get'),
    ])
      .then(([detected, settings]) => {
        if (!live) return;
        setFound(AGENT_IDS.filter((id) => detected.agents[id].found));
        setDefaults(settings.defaultTerminals);
        setOwn(settings.agentModels);
      })
      .catch(() => {
        // Without detection every agent shows; a missing one fails in its tab.
        if (live) setFound([]);
      });
    return () => {
      live = false;
    };
  }, [open]);

  // Nothing detected is no reason to hide the choice: every agent then shows.
  const agents = !onPick ? [] : found?.length ? found : AGENT_IDS;
  /** Start itself takes this one, not the default. */
  const moved = room && defaults ? agentsFor(room, defaults).moved : null;
  const takesOver = moved?.to;
  const leftOf = (id: AgentId): string | null => {
    const a = room?.agents.find((x) => x.id === id);
    // What it is paid from can follow from the model it opens with.
    const model =
      pickedModel(room, room?.order, id) ??
      openModels({}, room?.order, own)[id] ??
      null;
    const paid = room && paidFrom(room, { agent: id, model });
    const words =
      a && paid ? roomWords({ ...a, ...paid }, eur, paid.limit) : null;
    return words && id === takesOver ? `${words}, will be used` : words;
  };
  const what = hasBots ? (onPick ? 'agent or bot' : 'bot') : 'agent';
  return (
    <span className="split-btn" onClick={(e) => e.stopPropagation()}>
      {children}
      <button
        ref={setAnchor}
        type="button"
        className={className}
        aria-label={`Choose the ${what} for ${label}`}
        title={
          onPick
            ? `${verb} with another agent${hasBots ? ', or start a bot' : ''}`
            : 'Start a bot'
        }
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <ChevronDown12Regular aria-hidden="true" />
      </button>
      <PopupMenu
        label={`${verb} with`}
        anchor={anchor}
        open={open}
        onClose={close}
      >
        {found !== null &&
          agents.map((id) => (
            <button
              key={id}
              type="button"
              role="menuitem"
              className="menu-item"
              aria-label={AGENT_LABELS[id]}
              aria-description={leftOf(id) ?? undefined}
              onClick={() => {
                setOpen(false);
                onPick?.(id);
              }}
            >
              <span className="menu-title">
                {markDefaults && defaults?.[id]
                  ? `${AGENT_LABELS[id]} (default)`
                  : AGENT_LABELS[id]}
              </span>
              {leftOf(id) && <span className="menu-desc">{leftOf(id)}</span>}
            </button>
          ))}
        {onStart && (
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onStart();
            }}
          >
            <span className="menu-title">Start a task</span>
          </button>
        )}
        {hasBots && (onPick ? found !== null : true) && (
          <>
            {(onPick || onStart) && (
              <div role="separator" className="menu-sep" />
            )}
            {(asked ?? bots?.known ?? []).map((bot) => (
              <button
                key={bot.botId}
                type="button"
                role="menuitem"
                className="menu-item"
                aria-label={startName(bot)}
                // aria-disabled, not disabled: with the keys one still gets there and hears why.
                aria-disabled={bot.why !== null || undefined}
                aria-description={bot.why ?? undefined}
                onClick={() => {
                  if (bot.why !== null) return;
                  setOpen(false);
                  bots?.onPick(bot);
                }}
              >
                <span className="menu-title menu-bot">
                  <Bot16Regular aria-hidden="true" />
                  {startName(bot)}
                </span>
                {bot.why && <span className="menu-desc">{bot.why}</span>}
              </button>
            ))}
          </>
        )}
        {away && (
          <>
            <div role="separator" className="menu-sep" />
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false);
                away.onPick();
              }}
            >
              <span className="menu-title">Clear this message</span>
              {away.why && <span className="menu-desc">{away.why}</span>}
            </button>
          </>
        )}
      </PopupMenu>
    </span>
  );
}
