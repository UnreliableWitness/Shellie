import { useEffect, useId, useState, type ReactNode } from 'react';
import type { AgentsDetected } from '../../../shared/agents';
import {
  BOT_AGENT_LABELS,
  BOT_AGENTS,
  botAgentOf,
  botModelLabel,
  botModelName,
  CLAUDE_BOT_MODELS,
  defaultModelOf,
  NEW_BOT,
  NO_PRICE,
  type BotAgent,
} from '../../../shared/bots';
import type { BotCard, BotsView } from '../../../shared/botView';
import { api } from '../../api';
import { defaultBrainAgent } from '../../brainAgent';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import { botError } from './useBotActions';

/** The first choice of Agent for a bot: whatever this computer's default is. */
const DEFAULT = 'default';

/** What the picker says of a hold that comes from the agent or model; null for one that does not. */
const HOLD_SAYS: Record<NonNullable<BotCard['hold']>['why'], string | null> = {
  'no-model': 'No agent chosen yet',
  // The picker reads the list itself, and says so.
  'models-unread': null,
  'model-gone': 'OpenCode does not list this model now.',
  'agent-off': 'Switched off here after failing. Test it again.',
  'agent-waits':
    'It failed the last times and waits. Test it again to carry on now.',
  'no-price': 'Your limit is in euros and Shellie has no price for this model.',
  'bot-limit': null,
  budget: null,
  'repository-unread': null,
};

/** OpenCode's own list (undefined while reading, null when it could not be read) and the agents on this computer. */
function useAgents(): {
  listed: string[] | null | undefined;
  detected: AgentsDetected | null;
} {
  const [listed, setListed] = useState<string[] | null | undefined>(undefined);
  const [detected, setDetected] = useState<AgentsDetected | null>(null);
  useEffect(() => {
    let live = true;
    api()
      .invoke('agents:opencodeModels')
      .then(
        (m) => live && setListed(m),
        () => live && setListed(null),
      );
    api()
      .invoke('agents:detect', false)
      .then(
        (a) => live && setDetected(a),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, []);
  return { listed, detected };
}

/** Why a model was not kept, naming it once: Try again tests that one, while the selects show the saved one. */
function failure(model: string, reason: string): string {
  const name = botModelLabel(model);
  if (reason === NO_PRICE) return reason.replace('this model', name);
  const why = reason.trim().replace(/\.$/, '');
  return why.includes(botModelName(model))
    ? `${why}.`
    : `${name} failed the test (${why}).`;
}

type Line = { tone: 'muted' | 'green' | 'warn'; text: string; limit?: true };

/**
 * The agent and model of one bot on this computer, or of this computer's default (`botId` null). Picking a model
 * tests it, and only one that answers is kept. The selects show what is saved, never what a test answered: a later
 * choice may have overtaken it.
 */
export function AgentPicker({
  project,
  view,
  botId,
  from,
  onTest,
}: {
  project: string;
  view: BotsView;
  /** Null: the default, for bots without a choice of their own. */
  botId: string | null;
  from: 'cockpit' | 'new-bot' | 'allow' | 'default';
  /** A test began; it settles when the test is done, kept or not. */
  onTest?: (going: Promise<void>) => void;
}) {
  const go = useStore((s) => s.go);
  const id = useId();
  const { listed, detected } = useAgents();
  // An agent that is looked at while no model of it is picked yet.
  const [looking, setLooking] = useState<BotAgent | null>(null);
  // `own`: tested as this bot's own model; else as the default, also when a bot that follows it asks.
  const [testing, setTesting] = useState<{
    model: string;
    own: boolean;
  } | null>(null);
  const [failed, setFailed] = useState<{
    text: string;
    /** The limit in euros is what is in the way. */
    limit?: boolean;
    again: () => void;
  } | null>(null);

  const s = view.settings;
  const standard = defaultModelOf(s);
  // What holds the default holds every bot that follows it.
  const card =
    botId === null
      ? view.bots.find((b) => b.agent.own === null)
      : botId === NEW_BOT
        ? view.making
        : view.bots.find((b) => b.bot.id === botId);
  const saved = botId === null ? s.model : (card?.agent.own ?? null);
  // While its own model is tested, the selects show that one; a test of the default leaves them as they are.
  const trying = testing?.own ? testing.model : null;
  const settled = trying ?? saved;
  const agent: BotAgent | typeof DEFAULT =
    (trying === null ? looking : null) ??
    (settled !== null
      ? botAgentOf(settled)
      : botId === null
        ? defaultBrainAgent(detected).agent
        : DEFAULT);
  const ofAgent = (m: string | null) =>
    m !== null && botAgentOf(m) === agent ? m : null;
  // What "Test again" tests: the model that is shown, or the default a bot follows.
  const inUse = agent === DEFAULT ? standard : ofAgent(saved);
  const shown = ofAgent(settled);
  const list = agent === 'claude' ? CLAUDE_BOT_MODELS : (listed ?? []);
  const notListed = (m: string) =>
    agent === 'opencode' && !!listed && !listed.includes(m);
  const models =
    shown !== null && !list.includes(shown) ? [shown, ...list] : list;

  /** `own`: kept as this bot's own model; else as the default, which a bot that follows it goes on following. */
  const test = (model: string, own: boolean) => {
    if (testing !== null) return;
    const going = check(model, own);
    onTest?.(going);
    return going;
  };
  const check = async (model: string, own: boolean) => {
    setTesting({ model, own });
    setFailed(null);
    let problem: string | null = null;
    try {
      const r =
        own && botId !== null
          ? await api().invoke('bot:test', project, model, botId)
          : await api().invoke('bot:test', project, model);
      if (!r.ok) problem = r.message;
    } catch (e) {
      problem = botError(e);
    }
    track('bot.agent', {
      agent: botAgentOf(model),
      from,
      ok: problem === null,
    });
    if (problem !== null)
      setFailed({
        text: failure(model, problem),
        limit: problem === NO_PRICE,
        again: () => void test(model, own),
      });
    setLooking(null);
    setTesting(null);
  };
  const follow = async () => {
    setLooking(null);
    setFailed(null);
    if (botId === null || saved === null) return;
    try {
      await api().invoke('bot:useDefault', project, botId);
    } catch (e) {
      setFailed({ text: botError(e), again: () => void follow() });
    }
  };

  const line = (): Line => {
    if (testing !== null) return { tone: 'muted', text: 'Testing this model…' };
    if (agent === 'opencode' && listed === undefined)
      return { tone: 'muted', text: 'Reading OpenCode’s models…' };
    if (agent === 'opencode' && listed === null)
      return { tone: 'warn', text: 'OpenCode’s models could not be read' };
    if (agent !== DEFAULT && shown === null)
      return saved === null && botId === null
        ? { tone: 'muted', text: 'No agent chosen yet' }
        : {
            tone: 'muted',
            text: 'Nothing changes until a model you pick here answers.',
          };
    if (shown !== null && notListed(shown))
      return {
        tone: 'warn',
        text: 'OpenCode does not list this model any more. Choose another.',
      };
    if (inUse === null) return { tone: 'muted', text: 'No agent chosen yet' };
    if (botId === null && standard === null)
      return { tone: 'warn', text: 'Not tested yet' };
    const why = card?.hold?.why;
    const held = why ? HOLD_SAYS[why] : null;
    if (held)
      return {
        tone: 'warn',
        text: held,
        ...(why === 'no-price' ? { limit: true } : {}),
      };
    return { tone: 'green', text: 'Tested, ready' };
  };
  const said = line();
  const changeLimit: ReactNode = (
    <button
      type="button"
      className="link"
      onClick={() => go({ kind: 'bots', panel: 'limit' })}
    >
      Change the limit
    </button>
  );

  return (
    <div className="bot-agent" role="group" aria-label="Agent and model">
      <div className="bot-agent-row">
        <div className="dream-field">
          <label htmlFor={`${id}-agent`} className="muted small">
            Agent
          </label>
          <select
            id={`${id}-agent`}
            className="field"
            value={agent}
            disabled={testing !== null}
            onChange={(e) => {
              if (e.target.value === DEFAULT) return void follow();
              setFailed(null);
              setLooking(e.target.value as BotAgent);
            }}
          >
            {botId !== null && (
              <option value={DEFAULT} disabled={standard === null}>
                This computer’s default (
                {standard
                  ? `${BOT_AGENT_LABELS[botAgentOf(standard)]}, ${botModelName(standard)}`
                  : 'none yet'}
                )
              </option>
            )}
            {BOT_AGENTS.map((a) => {
              const missing = !!detected && !detected.agents[a].found;
              return (
                // One that is not installed cannot be picked; the one in use stays shown.
                <option key={a} value={a} disabled={missing && a !== agent}>
                  {BOT_AGENT_LABELS[a]}
                  {missing ? ' (not found)' : ''}
                </option>
              );
            })}
          </select>
          {/* On a line of its own, as a narrow column cuts the select where the model is named. */}
          {agent === DEFAULT && standard !== null && (
            <span className="small bot-agent-now">
              Now {botModelLabel(standard)}.
            </span>
          )}
        </div>
        {agent !== DEFAULT && (
          <div className="dream-field">
            <label htmlFor={`${id}-model`} className="muted small">
              Model
            </label>
            <select
              id={`${id}-model`}
              className={agent === 'claude' ? 'field' : 'field mono'}
              value={shown ?? ''}
              disabled={testing !== null}
              onChange={(e) => {
                if (e.target.value) void test(e.target.value, true);
              }}
            >
              {shown === null && <option value="">Choose a model</option>}
              {models.map((m) => (
                <option key={m} value={m}>
                  {botModelName(m)}
                  {notListed(m) ? ' (not listed any more)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}
        <button
          type="button"
          className="btn"
          disabled={inUse === null || testing !== null}
          onClick={() => inUse !== null && void test(inUse, agent !== DEFAULT)}
        >
          Test again
        </button>
      </div>
      {failed ? (
        <p role="alert" className="small text-red">
          Not changed: {failed.text}{' '}
          <button type="button" className="link" onClick={failed.again}>
            Try again
          </button>
          {failed.limit && <> {changeLimit}</>}
        </p>
      ) : (
        <p role="status" className={`small ${TONES[said.tone]}`}>
          {said.text}
          {said.limit && <> {changeLimit}</>}
        </p>
      )}
    </div>
  );
}

const TONES: Record<Line['tone'], string> = {
  muted: 'muted',
  green: 'text-green',
  warn: 'text-warn',
};
