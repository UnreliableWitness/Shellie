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

export type CostReportRow = {
  key: string;
  label: string;
  /** Distinct Shellie tasks in the row. */
  tasks: number;
  requests: number;
  costEur: number;
  /** Requests in the row without a price. */
  unpriced: number;
  children: CostReportRow[];
  /** On a task row: its customer, project, work item and task names (the summary CSV). */
  path?: { customer: string; project: string; workItem: string; task: string };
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
    /** Records not linked to a customer: outside tasks, a repo only, dreams. */
    notLinkedEur: number;
    notLinkedRequests: number;
    notLinkedUnpriced: number;
  };
  rows: CostReportRow[];
};
