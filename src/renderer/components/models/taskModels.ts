import { useCallback, useEffect, useState } from 'react';
import type { AgentId } from '../../../shared/agents';
import { errorMessage } from '../../../shared/errors';
import { CLAUDE_TASK_MODELS, taskModelName } from '../../../shared/taskOrder';
import { api } from '../../api';
import type { Option } from '../order/StepEditor';

/** The value of "its own choice" in a row of models. */
export const OWN_CHOICE = '';

/** The models a task's agent can be given; undefined while read, null when the list cannot be read. */
type TaskModels = Partial<Record<AgentId, string[] | null>>;

/** `listed`: OpenCode's, which the page reads for more than tasks. */
export function useTaskModels(listed: string[] | null | undefined): TaskModels {
  return {
    claude: CLAUDE_TASK_MODELS,
    codex: useModelsOf('codex'),
    opencode: listed,
  };
}

/**
 * One agent's, read while its card is open. `fresh`: another value reads them again. Codex without a list is asked again
 * when the person comes back: they may have opened it.
 */
export function useModelsOf(
  id: AgentId,
  fresh?: string,
): string[] | null | undefined {
  const [read, setRead] = useState<{
    id: AgentId;
    models: string[] | null;
  } | null>(null);
  // What was read of another agent is not this one's.
  const models = read?.id === id ? read.models : undefined;
  const [asked, setAsked] = useState(0);
  const isMissing = id === 'codex' && models === null;
  useEffect(() => {
    if (!isMissing) return;
    const again = () => setAsked((n) => n + 1);
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [isMissing]);
  useEffect(() => {
    const channel =
      id === 'codex'
        ? 'agents:codexModels'
        : id === 'opencode'
          ? 'agents:opencodeModels'
          : null;
    if (!channel) return;
    let live = true;
    api()
      .invoke(channel)
      .then(
        (m) => live && setRead({ id, models: m }),
        () => live && setRead({ id, models: null }),
      );
    return () => {
      live = false;
    };
  }, [id, fresh, asked]);
  return id === 'claude' ? CLAUDE_TASK_MODELS : models;
}

/** The models to choose from, its own choice first. One in use that is not listed any more stays shown. */
export function modelOptions(
  agent: AgentId,
  list: string[] | null | undefined,
  model: string | null,
): Option[] {
  const known = list ?? [];
  return [
    { value: OWN_CHOICE, label: 'Its own choice' },
    ...(model && !known.includes(model) ? [model, ...known] : known).map(
      (m) => ({ value: m, label: taskModelName(agent, m) }),
    ),
  ];
}

/** The newest choice per agent: a slow answer to an older one changes nothing, also when its row was closed. */
const newest = new Map<AgentId, number>();

/** Tries a model with one short question before it is kept. Its own choice needs no question. */
export function useModelTest(): {
  /** The model that is asked now. */
  testing: string | null;
  /** The last word on a model: kept, or why not. */
  said: { ok: boolean; text: string } | null;
  forget: () => void;
  /** `keep` runs once it answered; false when it did not, or could not be saved. */
  test: (
    agent: AgentId,
    model: string,
    keep: () => Promise<boolean>,
  ) => Promise<boolean>;
} {
  const [testing, setTesting] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const forget = useCallback(() => setSaid(null), []);
  const test = async (
    agent: AgentId,
    model: string,
    keep: () => Promise<boolean>,
  ) => {
    if (testing !== null) return false;
    setSaid(null);
    const mine = (newest.get(agent) ?? 0) + 1;
    newest.set(agent, mine);
    if (model === OWN_CHOICE) return keep();
    const name = taskModelName(agent, model);
    setTesting(name);
    const why = await api()
      .invoke('agents:testModel', agent, model)
      .then((r) => (r.ok ? null : r.message), errorMessage);
    const kept = why === null && newest.get(agent) === mine && (await keep());
    setTesting(null);
    if (why !== null)
      setSaid({
        ok: false,
        text: `Not changed. ${name} was tried: ${why.trim().replace(/\.$/, '')}.`,
      });
    else if (kept) setSaid({ ok: true, text: `${name} answered.` });
    return kept;
  };
  return { testing, said, forget, test };
}
