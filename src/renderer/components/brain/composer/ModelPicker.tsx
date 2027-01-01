import type { BrainAgent, BrainView } from '../../../../shared/brain';
import {
  claudeWorkModel,
  codexWorkModel,
  opencodeWorkModel,
} from '../../../../shared/brainWork';
import { noCodexList } from '../../models/ModelChoice';
import { useModelsOf } from '../../models/taskModels';
import { useDetected } from '../../models/useAgents';

const CLAUDE: { id: string; label: string }[] = [
  { id: 'haiku', label: 'Haiku' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'opus', label: 'Opus' },
];

const DEFAULT = '';

/** The model name a Capture with value shows (Activity rows too): Opus, or an OpenCode `provider/model` as is. */
export const modelLabel = (model: string) =>
  CLAUDE.find((m) => m.id === model)?.label ?? model;

/** What can be chosen on each agent, the brain's own first. */
const OPTIONS: Record<
  BrainAgent,
  (brain: BrainView, listed: string[]) => { id: string; label: string }[]
> = {
  claude: (brain) => {
    const own = claudeWorkModel(brain.options, 'reading');
    return [
      { id: DEFAULT, label: `${modelLabel(own)} (brain default)` },
      ...CLAUDE.filter((m) => m.id !== own),
    ];
  },
  opencode: (brain, listed) => {
    const own = opencodeWorkModel(brain.options, 'reading');
    return [
      {
        id: DEFAULT,
        label: own
          ? `${own} (brain default)`
          : 'OpenCode default (brain default)',
      },
      ...listed.filter((m) => m !== own).map((m) => ({ id: m, label: m })),
    ];
  },
  codex: (brain, listed) => {
    const own = codexWorkModel(brain.options, 'reading');
    return [
      {
        id: DEFAULT,
        label: `${own ?? 'The first model Codex lists'} (brain default)`,
      },
      ...listed.filter((m) => m !== own).map((m) => ({ id: m, label: m })),
    ];
  },
};

/**
 * Capture with: the model for this one add. The model it reads with is listed first-class as "(brain default)" and
 * stands for null; on OpenCode and Codex the others are the models the agent lists.
 */
export function ModelPicker({
  brain,
  value,
  onChange,
  disabled,
}: {
  brain: BrainView;
  value: string | null;
  onChange(model: string | null): void;
  disabled?: boolean;
}) {
  const { agent } = brain.options;
  const listed = useModelsOf(agent);
  const { detected } = useDetected();
  const noList = noCodexList(agent, listed, detected);

  const options = OPTIONS[agent](brain, listed ?? []);
  // A chosen model the list does not hold (yet) still shows.
  if (value && !options.some((o) => o.id === value))
    options.push({ id: value, label: modelLabel(value) });

  return (
    <>
      <label className="brain-composer-pick">
        <span>Capture with</span>
        <select
          className="field brain-pill"
          aria-label="Capture with"
          value={value ?? DEFAULT}
          disabled={disabled}
          onChange={(e) =>
            onChange(e.target.value === DEFAULT ? null : e.target.value)
          }
        >
          {options.map((o) => (
            <option key={o.id || 'default'} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      {noList && <span className="text-warn small">{noList}</span>}
    </>
  );
}
