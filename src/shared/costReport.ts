import { agentTotalSeconds, type PeriodTime } from './time';

/** How the Cost page's report groups at the top; each row opens to the next level down to the task. */
export type CostGroupBy = 'customer' | 'project' | 'workItem' | 'task';

export type CostReportQuery = {
  /** ISO, inclusive. */
  from: string;
  /** ISO, exclusive. */
  to: string;
  groupBy: CostGroupBy;
  /** Leave out the records marked not billable. */
  billableOnly: boolean;
};

/** The Cost page's CSV files. */
export type CostExport = 'summary' | 'requests' | 'workItems';

/** What kind of work a request was: derived from its attribution, never stored. */
export type CostKind = 'person' | 'bot' | 'dream' | 'brain' | 'other';
export const COST_KINDS: CostKind[] = [
  'person',
  'bot',
  'dream',
  'brain',
  'other',
];
export const COST_KIND_LABEL: Record<CostKind, string> = {
  person: 'People’s tasks',
  bot: 'Bots',
  dream: 'Dreams',
  brain: 'Brain',
  other: 'Other AI use',
};

/** The seconds agents worked in runs that Shellie started without a tab, by kind. */
export type RunSeconds = Record<'bot' | 'dream' | 'brain', number> & {
  /** The part of them in which a person waited: a question to the brain. */
  asked: number;
};

/** All agent seconds of a line, in tabs and in runs: two agents working at once count twice. Null: not measured. */
export const allAgentSeconds = (
  time: PeriodTime | null,
  runs: RunSeconds | null,
): number | null =>
  time === null && runs === null
    ? null
    : (time ? agentTotalSeconds(time) : 0) +
      (runs ? runs.bot + runs.dream + runs.brain : 0);

/**
 * The part of `allAgentSeconds` that nobody attended: runs nobody waited for, and in a person's task the time that
 * person was not active in it.
 */
export const unattendedSeconds = (
  time: PeriodTime | null,
  runs: RunSeconds | null,
): number | null =>
  time === null && runs === null
    ? null
    : (time?.aloneSeconds ?? 0) +
      (runs ? runs.bot + runs.dream + runs.brain - runs.asked : 0);

/** One kind's part of the report's total. */
export type CostKindTotal = {
  kind: CostKind;
  costEur: number;
  requests: number;
  /** What its agents worked; null when not measured. */
  agentSeconds: number | null;
  /** The part of it that nobody attended. */
  unattendedSeconds: number | null;
  /** Bots: the runs (distinct sessions of billable requests, a build as one); dreams: the dreams. Null for the other kinds, and when none is known. */
  count: number | null;
};

export type CostReportRow = {
  key: string;
  label: string;
  /** Distinct Shellie tasks in the row. */
  tasks: number;
  requests: number;
  costEur: number;
  /** Requests in the row without a price. */
  unpriced: number;
  /**
   * The person's and the agents' time in the period, of the tasks in the row that still exist; null when the row
   * has none (a bot's run, a dream, the brain, a removed task): not measured, which is not zero.
   */
  time: PeriodTime | null;
  /** The time of the runs in the row; null without one: Shellie writes them down since 2026-12-25. */
  runs: RunSeconds | null;
  /** Hours booked by hand at Finish in the period, of the tasks in the row; absent when none booked. */
  bookedSeconds?: number;
  children: CostReportRow[];
  /** On a task row: its customer, project, work item and task names (the summary CSV). */
  path?: {
    customer: string;
    project: string;
    workItem: string;
    task: string;
    kind: CostKind;
  };
};

export type CostReport = {
  query: CostReportQuery;
  totals: {
    costEur: number;
    billableEur: number;
    /** Records marked not billable (own work). */
    ownWorkEur: number;
    requests: number;
    unpriced: { requests: number; models: string[] };
    /** The total by kind, in the order of `COST_KINDS`; a kind with no request the query takes is left out. */
    kinds: CostKindTotal[];
    /**
     * Records not linked to a customer: outside tasks, a repo only (also a task without a connection), and a dream
     * or a bot's run whose project is not known.
     */
    notLinkedEur: number;
    notLinkedRequests: number;
    notLinkedUnpriced: number;
    /** The time of every task the report counts; null when no task that still exists is in it. */
    time: PeriodTime | null;
    /** The time of every run the report counts, those of no customer too. */
    runs: RunSeconds | null;
    /** The part of it that is not linked to a customer. */
    notLinkedRuns: RunSeconds | null;
  };
  rows: CostReportRow[];
  /** Codex sessions of the period with use that cannot be counted (a Codex from before 0.153); absent for none. */
  codexUncounted?: number;
};
