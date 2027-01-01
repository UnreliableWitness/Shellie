import { useEffect, useId, useState, type ReactNode } from 'react';
import { type AgentsDetected, whyNoCodex } from '../../../shared/agents';
import {
  BOT_AGENT_LABELS,
  botAgentOf,
  botModelLabel,
  botModelName,
  CLAUDE_BOT_MODELS,
  NO_PRICE,
  WORKER_AGENTS,
  type BotAgent,
} from '../../../shared/bots';
import { defaultBrainAgent, offHere } from '../../brainAgent';
import { useStore } from '../../store';
import { type Listed, useAgents } from './useAgents';

/** The choice of Agent that follows another one. */
const DEFAULT = 'default';

/** The models a person can pick for an agent. */
export const modelsOf = (agent: BotAgent, listed: Listed): string[] =>
  agent === 'claude' ? CLAUDE_BOT_MODELS : (listed[agent] ?? []);

/** What there is to say of an agent's list of models; null when it was read. */
export function listSays(
  agent: BotAgent,
  listed: Listed,
): { tone: 'muted' | 'warn'; text: string } | null {
  if (agent === 'claude' || listed[agent]) return null;
  if (listed[agent] === undefined)
    return {
      tone: 'muted',
      text: `Reading ${BOT_AGENT_LABELS[agent]}’s models…`,
    };
  return {
    tone: 'warn',
    text:
      agent === 'codex'
        ? 'Open Codex once, so that it lists its models'
        : 'OpenCode’s models could not be read',
  };
}

/** The same, where an agent that cannot run here is said already: a list of it changes nothing then. */
export const listSaysHere = (
  agent: BotAgent,
  listed: Listed,
  detected: AgentsDetected | null,
) => (offHere(agent, detected) === null ? listSays(agent, listed) : null);

/** What to do for a list of models, where only the agent is chosen or its models come from elsewhere: Codex alone. */
export const noCodexList = (
  agent: BotAgent,
  list: string[] | null | undefined,
  detected: AgentsDetected | null,
): string | null =>
  agent === 'codex' && list === null
    ? (listSaysHere(agent, { codex: null, opencode: null }, detected)?.text ??
      null)
    : null;

/** Whether an agent lists its models, and this one not. */
const isGoneFrom = (agent: BotAgent, model: string, listed: Listed): boolean =>
  agent !== 'claude' && !!listed[agent] && !listed[agent].includes(model);

/** A model of Codex that it does not list any more, where Codex can run. */
export const isLostByCodex = (
  model: string,
  listed: Listed,
  detected: AgentsDetected | null,
): boolean =>
  botAgentOf(model) === 'codex' &&
  offHere('codex', detected) === null &&
  isGoneFrom('codex', model, listed);

/** What goes after the name of a model that is not listed any more. */
export const NOT_LISTED = ' (not listed any more)';
export const lostByCodexWords = (who: 'bot' | 'brain'): string =>
  `Codex does not list this model any more. The ${who} still tries it; choose another if it fails.`;

/** Why a model was not kept, naming it once: Try again tests that one, while the selects show the saved one. */
export function failure(model: string, reason: string): string {
  const name = botModelLabel(model);
  if (reason === NO_PRICE) return reason.replace('this model', name);
  const why = reason.trim().replace(/\.$/, '');
  return why.includes(botModelName(model))
    ? `${why}.`
    : `${name} failed the test (${why}).`;
}

type Line = {
  tone: 'muted' | 'green' | 'warn';
  text: string;
  /** The limit in euros is in the way: the line offers to change it. */
  limit?: true;
};

/**
 * The way to choose a bot's agent and model, and the default its bots follow. Picking a model tests it, and only one that answers is kept. The selects show what is saved, never what a test answered: a later
 * choice may have overtaken it.
 */
export function ModelChoice({
  saved,
  follow,
  status,
  onPick,
  onTest,
}: {
  /** The choice of its own that is kept, agent and model in one string. */
  saved: string | null;
  /** What it runs on without a choice of its own; absent when it must have one. */
  follow?: {
    label: string;
    model: string | null;
    /** Goes back to following it; resolves to why not, or null. */
    choose: () => Promise<string | null>;
  };
  /** What there is to say of the model in use (`answered`: it was tested just now); null: tested and ready. */
  status?: (model: string, answered: boolean) => Line | null;
  /** Tests the model and keeps it when it answers; resolves to why not, or null. `own`: as its own choice, else as what it follows. */
  onPick: (model: string, own: boolean) => Promise<string | null>;
  /** A test began; it settles when the test is done, kept or not. */
  onTest?: (going: Promise<void>) => void;
}) {
  const go = useStore((s) => s.go);
  const id = useId();
  const { listed, detected, wantCodex } = useAgents();
  const usesCodex = [saved, follow?.model ?? null].some(
    (m) => m !== null && botAgentOf(m) === 'codex',
  );
  useEffect(() => {
    if (usesCodex) wantCodex();
  }, [usesCodex, wantCodex]);
  // An agent that is looked at while no model of it is picked yet.
  const [looking, setLooking] = useState<BotAgent | null>(null);
  // `own`: tested as its own model; else as what it follows.
  const [answered, setAnswered] = useState<string | null>(null);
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

  // While its own model is tested, the selects show that one; a test of the default leaves them as they are.
  const trying = testing?.own ? testing.model : null;
  const settled = trying ?? saved;
  const agent: BotAgent | typeof DEFAULT =
    (trying === null ? looking : null) ??
    (settled !== null
      ? botAgentOf(settled)
      : follow
        ? DEFAULT
        : defaultBrainAgent(detected).agent);
  const ofAgent = (m: string | null) =>
    m !== null && botAgentOf(m) === agent ? m : null;
  // What "Test again" tests: the model that is shown, or the default a bot follows.
  const inUse = agent === DEFAULT ? (follow?.model ?? null) : ofAgent(saved);
  const shown = ofAgent(settled);
  const list = agent === DEFAULT ? [] : modelsOf(agent, listed);
  const notListed = (m: string) =>
    agent !== DEFAULT && isGoneFrom(agent, m, listed);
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
    const problem = await onPick(model, own);
    if (problem === null) setAnswered(model);
    else
      setFailed({
        text: failure(model, problem),
        limit: problem === NO_PRICE,
        again: () => void test(model, own),
      });
    setLooking(null);
    setTesting(null);
  };
  const unfollow = async () => {
    setLooking(null);
    setFailed(null);
    if (!follow || saved === null) return;
    const problem = await follow.choose();
    if (problem !== null)
      setFailed({ text: problem, again: () => void unfollow() });
  };

  const line = (): Line => {
    if (testing !== null) return { tone: 'muted', text: 'Testing this model…' };
    // Also for a bot that follows a default on Codex: no other agent takes its place.
    const runsOn = agent === DEFAULT ? inUse && botAgentOf(inUse) : agent;
    if (runsOn === 'codex' && offHere('codex', detected) !== null)
      return {
        tone: 'warn',
        text: whyNoCodex(detected?.agents.codex ?? null)!,
      };
    // OpenCode's bots are held then: that goes before what the hold says.
    const isGone = shown !== null && notListed(shown);
    if (isGone && agent === 'opencode')
      return {
        tone: 'warn',
        text: 'OpenCode does not list this model any more. Choose another.',
      };
    // A list that is missing stops no run, so what holds the model is said first.
    const own = inUse && status?.(inUse, answered === inUse);
    if (own) return own;
    const ofList = agent === DEFAULT ? null : listSays(agent, listed);
    if (ofList) return ofList;
    if (agent !== DEFAULT && shown === null)
      return saved === null && !follow && looking === null
        ? { tone: 'muted', text: 'No agent chosen yet' }
        : {
            tone: 'muted',
            text: 'Nothing changes until a model you pick here answers.',
          };
    if (isGone)
      return {
        tone: 'warn',
        text: lostByCodexWords('bot'),
      };
    if (inUse === null) return { tone: 'muted', text: 'No agent chosen yet' };
    return { tone: 'green', text: 'Tested, ready' };
  };
  const said = line();
  const changeLimit: ReactNode = (
    <button
      type="button"
      className="link"
      onClick={() => go({ kind: 'cost', tab: 'limits' })}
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
            onFocus={wantCodex}
            onChange={(e) => {
              if (e.target.value === DEFAULT) return void unfollow();
              setFailed(null);
              setLooking(e.target.value as BotAgent);
            }}
          >
            {follow && (
              <option value={DEFAULT} disabled={follow.model === null}>
                {follow.label} (
                {follow.model
                  ? `${BOT_AGENT_LABELS[botAgentOf(follow.model)]}, ${botModelName(follow.model)}`
                  : 'none yet'}
                )
              </option>
            )}
            {WORKER_AGENTS.map((a) => {
              const off = offHere(a, detected);
              return (
                // One that cannot run here cannot be picked; the one in use stays shown.
                <option
                  key={a}
                  value={a}
                  disabled={off !== null && a !== agent}
                >
                  {BOT_AGENT_LABELS[a]}
                  {off && ` (${off})`}
                </option>
              );
            })}
          </select>
          {/* On a line of its own, as a narrow column cuts the select where the model is named. */}
          {agent === DEFAULT && follow?.model && (
            <span className="small bot-agent-now">
              Now {botModelLabel(follow.model)}.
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
                  {notListed(m) ? NOT_LISTED : ''}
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
