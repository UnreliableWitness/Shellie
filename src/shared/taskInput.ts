import { renderBranch } from './naming';
import type { Environment } from './secrets';
import type { CreateTaskInput, WorkItemRef } from './types';

/** What New task sends for a work item with nothing changed: the repository's own base, branch, copies and commands. */
export function defaultTaskInput(o: {
  repoId: string;
  config: { base: string; branch: string; setup: string[] };
  workItem: WorkItemRef;
  tabs: Pick<
    CreateTaskInput,
    'startClaude' | 'openShell' | 'openCopilot' | 'openOpencode'
  >;
  environment: Environment;
}): CreateTaskInput {
  const { repoId, config, workItem } = o;
  return {
    repoId,
    baseRef: `origin/${config.base}`,
    name: '',
    workItem,
    branch: renderBranch(config.branch, { workItem, name: '' }),
    copy: true,
    commands: config.setup,
    ...o.tabs,
    environment: o.environment,
  };
}
