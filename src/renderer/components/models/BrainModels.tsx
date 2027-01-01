import { useId, useState } from 'react';
import {
  botAgentOf,
  botModelLabel,
  botModelName,
  brainModelString,
} from '../../../shared/agentModel';
import {
  UNKNOWN_AGENT,
  type BrainAgent,
  type BrainView,
} from '../../../shared/brain';
import {
  BRAIN_WORK,
  BRAIN_WORK_LABELS,
  chosenWorkModel,
  paidWorkModel,
  standardWorkModel,
  type BrainWork,
} from '../../../shared/brainWork';
import type { AgentsDetected } from '../../../shared/agents';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { track } from '../../telemetry';
import {
  failure,
  isLostByCodex,
  listSaysHere,
  lostByCodexWords,
  modelsOf,
  NOT_LISTED,
} from './ModelChoice';
import type { Listed } from './useAgents';

/** What an agent runs on while the brain names no model, as a person reads it. */
const NO_MODEL: Record<BrainAgent, { runsOn: string; name: string }> = {
  claude: { runsOn: 'Claude Code', name: 'Claude Code’s default' },
  opencode: {
    runsOn: 'OpenCode, its default model',
    name: 'OpenCode’s default',
  },
  codex: {
    runsOn: 'Codex, the first model it lists',
    name: 'the first model Codex lists',
  },
};

/** What a brain runs on, as a person reads it. */
export const brainRunsOn = (brain: Pick<BrainView, 'options'>): string => {
  if (brain.options.newerAgent) return UNKNOWN_AGENT;
  const m = brainModelString(brain.options);
  return m ? botModelLabel(m) : NO_MODEL[brain.options.agent].runsOn;
};

/** Tests and keeps a brain's model for a kind of work (null: its own); resolves to why not, or null. */
export async function keepBrainModel(
  brain: BrainView,
  work: BrainWork | null,
  model: string | null,
): Promise<string | null> {
  let problem: string | null = null;
  try {
    const r = await api().invoke('brain:model', brain.id, work, model);
    if (!r.ok) problem = r.message;
  } catch (e) {
    problem = errorMessage(e);
  }
  track('brain.model', {
    work: work ?? 'all',
    agent: model ? botAgentOf(model) : brain.options.agent,
    standard: model === null,
    ok: problem === null,
  });
  return problem;
}

function WorkRow({
  brain,
  work,
  listed,
  detected,
}: {
  brain: BrainView;
  work: BrainWork;
  listed: Listed;
  detected: AgentsDetected | null;
}) {
  const id = useId();
  const o = brain.options;
  const [testing, setTesting] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const chosen = chosenWorkModel(o, work);
  const standard = standardWorkModel(o, work);
  const standardName = standard
    ? botModelName(standard)
    : NO_MODEL[o.agent].name;
  const list = modelsOf(o.agent, listed);
  const value = testing ?? chosen ?? '';
  const models = value && !list.includes(value) ? [value, ...list] : list;
  const pick = async (model: string | null) => {
    setProblem(null);
    setTesting(model);
    const why = await keepBrainModel(brain, work, model);
    setTesting(null);
    if (why !== null) setProblem(model ? failure(model, why) : why);
  };
  return (
    <div className="work-model">
      <label htmlFor={id}>{BRAIN_WORK_LABELS[work]}</label>
      <select
        id={id}
        className="field"
        value={value}
        disabled={testing !== null}
        onChange={(e) => void pick(e.target.value || null)}
      >
        <option value="">
          {standard === brainModelString(o)
            ? `As the brain (${standardName})`
            : `Standard (${standardName})`}
        </option>
        {models.map((m) => (
          <option key={m} value={m}>
            {botModelName(m)}
            {isLostByCodex(m, listed, detected) ? NOT_LISTED : ''}
          </option>
        ))}
      </select>
      {testing !== null ? (
        <span role="status" className="muted small">
          Testing this model…
        </span>
      ) : problem !== null ? (
        <span role="alert" className="small text-red">
          Not changed: {problem}
        </span>
      ) : null}
    </div>
  );
}

/** A model for each kind of a brain's work, folded until one differs. */
export function BrainWorkModels({
  brain,
  listed,
  detected,
}: {
  brain: BrainView;
  listed: Listed;
  /** The agents on this computer; null while they are looked for. */
  detected: AgentsDetected | null;
}) {
  const o = brain.options;
  // Each kind runs on a model of the brain's agent, so there is nothing to choose before that is known.
  if (o.newerAgent) return null;
  const own = BRAIN_WORK.filter((w) => chosenWorkModel(o, w) !== null);
  const ofList =
    o.agent === 'codex' ? listSaysHere(o.agent, listed, detected) : null;
  const isLost = own.some((w) =>
    isLostByCodex(chosenWorkModel(o, w)!, listed, detected),
  );
  return (
    <details className="work-models" open={own.length > 0 || undefined}>
      <summary>A model for each kind of work</summary>
      {BRAIN_WORK.map((w) => (
        <WorkRow
          key={`${w} ${o.agent}`}
          brain={brain}
          work={w}
          listed={listed}
          detected={detected}
        />
      ))}
      {ofList && (
        <p
          className={ofList.tone === 'warn' ? 'text-warn small' : 'muted small'}
        >
          {ofList.text}
        </p>
      )}
      {isLost && <p className="text-warn small">{lostByCodexWords('brain')}</p>}
      {botAgentOf(paidWorkModel(o, 'pictures')) === 'opencode' && (
        <p className="muted small">
          Pictures are read only by models that can see images.
        </p>
      )}
    </details>
  );
}
