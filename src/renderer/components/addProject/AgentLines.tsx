import { useState, type ReactNode } from 'react';
import {
  AGENT_LABELS,
  AGENT_PICK_ORDER,
  type AgentId,
} from '../../../shared/agents';
import { agentStand } from '../../../shared/setup';
import { api, tryInvoke } from '../../api';
import { useStore } from '../../store';
import { NO_WAY } from '../setup/setupWords';
import { SetUpPage } from './SetUpPage';
import type { Computer } from './useComputer';

const ABOUT: Record<AgentId, string> = {
  claude: 'By Anthropic, with a Claude account.',
  copilot: 'By GitHub, with a Copilot plan.',
  codex: 'By OpenAI, with a ChatGPT account.',
  opencode: 'Open source, with a provider you choose.',
};
const ORDER: AgentId[] = ['claude', 'copilot', 'codex', 'opencode'];

/** The page where the person chooses a coding agent. None is chosen for them, unless one is on this computer. */
export function AgentLines({
  computer,
  map,
  onDone,
}: {
  computer: Computer;
  map: ReactNode;
  /** Back to setting up: an install goes on there. */
  onDone: () => void;
}) {
  const notify = useStore((s) => s.notify);
  const check = (id: AgentId) =>
    computer.report?.checks.find((c) => c.id === id);
  const isHere = (id: AgentId) =>
    !['missing', 'unknown'].includes(agentStand(check(id)));
  const [picked, setPicked] = useState<AgentId | null>(
    () => AGENT_PICK_ORDER.find(isHere) ?? null,
  );
  const fix = picked ? computer.fixOf(picked) : undefined;
  const ready = picked !== null && agentStand(check(picked)) === 'ready';
  const byHand = fix && fix.ways.length === 0 ? fix.manualUrl : null;
  const use = () => {
    if (!picked) return;
    computer.choose(picked);
    if (!ready) computer.install(picked);
    onDone();
  };
  return (
    <SetUpPage
      title="Which coding agent should do the work?"
      sub="Shellie works with an agent you have an account for. Its maker may charge for it."
      at={1}
      map={map}
      actions={
        <>
          {byHand ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                computer.choose(picked!);
                void tryInvoke(
                  () => api().invoke('shell:openExternal', byHand),
                  notify,
                );
              }}
            >
              Open download page ↗
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!picked || (!ready && !fix)}
              onClick={use}
            >
              {!picked
                ? 'Install'
                : ready
                  ? `Use ${AGENT_LABELS[picked]}`
                  : isHere(picked)
                    ? `Sign in to ${AGENT_LABELS[picked]}`
                    : `Install ${AGENT_LABELS[picked]}`}
            </button>
          )}
          {byHand && (
            <button
              type="button"
              className="btn"
              disabled={computer.checking}
              onClick={computer.again}
            >
              {computer.checking ? 'Checking…' : 'Check again'}
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => {
              computer.decideLater();
              onDone();
            }}
          >
            Decide later
          </button>
        </>
      }
    >
      <ul className="card choice-rows" aria-label="Coding agents">
        {ORDER.map((id) => (
          <li
            key={id}
            className="choice-row"
            data-picked={picked === id || undefined}
          >
            <label className="grow">
              <input
                type="radio"
                name="agent"
                checked={picked === id}
                onChange={() => setPicked(id)}
              />
              <span>
                <strong>{AGENT_LABELS[id]}</strong>
                <br />
                <span className="muted">
                  {ABOUT[id]}
                  {isHere(id) && ' It is on this computer already.'}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {byHand && <p className="muted">{NO_WAY}</p>}
      <p className="muted">One is enough. You can add others later.</p>
    </SetUpPage>
  );
}
