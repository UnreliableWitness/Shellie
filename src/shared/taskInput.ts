import { renderBranch } from './naming';
import type { Environment } from './secrets';
import type { AgentMoved } from './roomToday';
import type { AgentModels } from './taskOrder';
import type { SetupTabs } from './terminals';
import type { CreateTaskInput, WorkItemRef } from './types';

/** What New task sends for a work item, or a name without one, with nothing changed: the repository's own base, branch, copies and commands. */
export function defaultTaskInput(o: {
  repoId: string;
  config: { base: string; branch: string; setup: string[] };
  workItem: WorkItemRef | null;
  /** What the task is, without a work item. */
  name?: string;
  /** That name is Shellie's, and the branch follows it. */
  proposed?: boolean;
  tabs: SetupTabs;
  environment: Environment;
  moved?: AgentMoved | null;
  models?: AgentModels;
}): CreateTaskInput {
  const { repoId, config, workItem, name = '' } = o;
  return {
    repoId,
    baseRef: `origin/${config.base}`,
    name,
    ...(o.proposed ? { proposed: { branch: true } } : {}),
    workItem,
    branch: renderBranch(config.branch, { workItem, name }),
    copy: true,
    commands: config.setup,
    ...o.tabs,
    environment: o.environment,
    ...(o.moved ? { agentMoved: o.moved } : {}),
    ...(o.models && Object.keys(o.models).length > 0
      ? { agentModels: o.models }
      : {}),
  };
}
