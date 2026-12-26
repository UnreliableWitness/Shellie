import type { BudgetTokens, BudgetTool, StoredVendor } from './budget';

/** Where a request's cost belongs. `organization` is the connection's organizationUrl. */
export type Attribution =
  | {
      level: 'task';
      taskId: string;
      organization: string;
      project: string;
      workItemId: number | null;
      workItemTitle: string | null;
      workItemType: string | null;
      repo: string;
    }
  | {
      level: 'repo';
      organization: string | null;
      project: string | null;
      repo: string;
    }
  | {
      level: 'brain';
      brainId: string;
      organization: string;
      project: string;
    }
  | {
      /**
       * Dreaming (an agent working on a hidden worktree on its own): never a task's or a brain's cost. It is its
       * project's cost and billable, like a bot's run (owner, 2026-12-12), and never sent to the cost server. `repo`
       * is '' for an unknown repo id. The organization and project are there (together) when the repo's connection
       * is known, the dream id when the request ran in a dream's worktree; a record stored before 2026-12-12 has
       * neither until the ledger's sweep fills them.
       */
      level: 'dream';
      repo: string;
      organization?: string;
      project?: string;
      dreamId?: string;
    }
  | {
      /**
       * A bot's run (unattended, on the colleague's own subscription): billable, like a task's AI cost, and sent to a
       * connected cost server as the server knows it (`serverRecord`: on its work item, or as the project's overhead
       * for a pull request or a build). `bot` is '' and the item null for a run not known yet; the organization and
       * project are '' when the connection is gone (neither is sent).
       */
      level: 'bot';
      organization: string;
      project: string;
      bot: string;
      workItemId: number | null;
      workItemTitle: string | null;
    }
  | { level: 'none' };

/**
 * A dream as the cost report knows it. A dream's id (`<date>-<n>`) is unique in its repo only: two repos dreaming
 * on one day share one, so the repo's name goes with it.
 */
export const dreamKey = (repo: string, dreamId: string): string =>
  `${repo}/${dreamId}`;

/** One AI request: tokens, list-price cost and who/what it belongs to. */
export type CostRecord = BudgetTokens & {
  id: string;
  tool: BudgetTool;
  provider: string;
  /** As stored and sent; the budget it counts against is `vendorOf`. */
  vendor: StoredVendor;
  model: string;
  modelLabel: string;
  at: string;
  fast: boolean;
  costUsd: number | null;
  costEur: number | null;
  rateId: string | null;
  billable: boolean;
  attribution: Attribution;
  developer: string | null;
  shellieVersion: string;
};

/** Attribution only goes up: none, repo, task (a brain, a dream and a bot rank with task). */
export const LEVEL_RANK = {
  none: 0,
  repo: 1,
  task: 2,
  brain: 2,
  dream: 2,
  bot: 2,
} as const;
