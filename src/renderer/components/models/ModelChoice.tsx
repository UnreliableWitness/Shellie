import { useEffect, useId, useState, type ReactNode } from 'react';
import type { AgentsDetected } from '../../../shared/agents';
import {
  BOT_AGENT_LABELS,
  BOT_AGENTS,
  botAgentOf,
  botModelLabel,
  botModelName,
  CLAUDE_BOT_MODELS,
  NO_PRICE,
  type BotAgent,
} from '../../../shared/bots';
import { api } from '../../api';
import { defaultBrainAgent } from '../../brainAgent';
import { useStore } from '../../store';

/** The choice of Agent that follows another one. */
const DEFAULT = 'default';

/** OpenCode's own list (undefined while reading, null when it could not be read) and the agents on this computer. */
export function useAgents(): {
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

/** The models a person can pick for an agent. */
export function modelsOf(
  agent: BotAgent,
  listed: string[] | null | undefined,
): string[] {
  switch (agent) {
    case 'claude':
      return CLAUDE_BOT_MODELS;
    case 'opencode':
      return listed ?? [];
    case 'codex':
      return [];
  }
}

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
  const { listed, detected } = useAgents();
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
    if (agent === 'opencode' && listed === undefined)
      return { tone: 'muted', text: 'Reading OpenCode’s models…' };
    if (agent === 'opencode' && listed === null)
      return { tone: 'warn', text: 'OpenCode’s models could not be read' };
    if (agent !== DEFAULT && shown === null)
      return saved === null && !follow && looking === null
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
    const own = status?.(inUse, answered === inUse);
    return own ?? { tone: 'green', text: 'Tested, ready' };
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
            {/* Codex is not offered yet: Task 8 of the plan for bots on Codex lifts this. */}
            {BOT_AGENTS.filter((a) => a !== 'codex').map((a) => {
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
