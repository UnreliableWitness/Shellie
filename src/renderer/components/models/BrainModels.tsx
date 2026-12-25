import { useId, useState } from 'react';
import {
  botAgentOf,
  botModelLabel,
  botModelName,
  brainModelString,
  CLAUDE_BOT_MODELS,
} from '../../../shared/agentModel';
import { agentReady, type BrainView } from '../../../shared/brain';
import {
  BRAIN_WORK,
  BRAIN_WORK_LABELS,
  chosenWorkModel,
  standardWorkModel,
  workModel,
  type BrainWork,
} from '../../../shared/brainWork';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { track } from '../../telemetry';
import { failure, ModelChoice, useAgents } from './ModelChoice';

const nameOf = (model: string | null): string =>
  model ? botModelName(model) : 'OpenCode’s default';

/** What a brain runs on, as a person reads it. */
export const brainRunsOn = (brain: Pick<BrainView, 'options'>): string => {
  const m = brainModelString(brain.options);
  return m ? botModelLabel(m) : 'OpenCode, its default model';
};

/** Tests and keeps a brain's model for a kind of work (null: its own); resolves to why not, or null. */
async function keep(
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
}: {
  brain: BrainView;
  work: BrainWork;
  /** OpenCode's models; null when they could not be read, undefined while they are. */
  listed: string[] | null | undefined;
}) {
  const id = useId();
  const o = brain.options;
  const [testing, setTesting] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const chosen = chosenWorkModel(o, work);
  const standard = standardWorkModel(o, work);
  const list = o.agent === 'claude' ? CLAUDE_BOT_MODELS : (listed ?? []);
  const value = testing ?? chosen ?? '';
  const models = value && !list.includes(value) ? [value, ...list] : list;
  const pick = async (model: string | null) => {
    setProblem(null);
    setTesting(model);
    const why = await keep(brain, work, model);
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
            ? `As the brain (${nameOf(standard)})`
            : `Standard (${nameOf(standard)})`}
        </option>
        {models.map((m) => (
          <option key={m} value={m}>
            {botModelName(m)}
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

/** A brain's agent and model, and under it a model for each kind of work, folded until one differs. */
export function BrainModels({ brain }: { brain: BrainView }) {
  const { listed } = useAgents();
  const o = brain.options;
  const own = BRAIN_WORK.filter((w) => chosenWorkModel(o, w) !== null);
  return (
    <>
      <ModelChoice
        label={`Agent and model of ${brain.name}`}
        saved={brainModelString(o)}
        at={o.agent}
        none="OpenCode uses its own default model. Choose one here, so dreams can run too."
        status={(_model, answered) =>
          !agentReady(brain)
            ? {
                tone: 'warn',
                text: 'Update this brain’s skills first: they are too old for this agent.',
              }
            : answered
              ? null
              : {
                  tone: 'muted',
                  text: 'For its dreams, and all work that has no model of its own below.',
                }
        }
        onPick={(model) => keep(brain, null, model)}
      />
      <details className="work-models" open={own.length > 0 || undefined}>
        <summary>A model for each kind of work</summary>
        {BRAIN_WORK.map((w) => (
          <WorkRow
            key={`${w} ${o.agent}`}
            brain={brain}
            work={w}
            listed={listed}
          />
        ))}
        {botAgentOf(workModel(o, 'pictures')) === 'opencode' && (
          <p className="muted small">
            Pictures are read only by models that can see images.
          </p>
        )}
      </details>
    </>
  );
}
