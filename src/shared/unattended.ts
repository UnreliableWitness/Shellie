/** What Shellie does without a person asking (bots, dreams, the brain's own jobs): what it cost, may cost, and what stops it. */

import type { Vendor } from './budget';
import { tokensOf, VENDORS, vendorOf, type BudgetTokens } from './budget';
import { PLAN_VENDOR, type PlanLimit, planLimitOf } from './planLimit';
import type { DayLimit } from './dayLimit';
import type { BudgetView } from './budgetView';
import { botAgentOf } from './bots';
import type { CostRecord } from './ledger';
import { dayKey } from './time';

/** The budget a run on this model is paid from; null when it is not known. */
export function vendorOfModel(model: string | null): Vendor | null {
  if (!model) return null;
  const agent = botAgentOf(model);
  switch (agent) {
    case 'claude':
    case 'codex':
      return PLAN_VENDOR[agent];
    case 'opencode':
      return vendorOf({ tool: 'opencode', provider: model.split('/')[0]! });
  }
}

/** The limit of the person's plan that stops a run on this model; OpenCode does not run on one. */
export const planLimitOfModel = (
  limits: readonly PlanLimit[] | undefined,
  model: string | null,
): PlanLimit | null =>
  model ? planLimitOf(limits, { agent: botAgentOf(model), model }) : null;

/**
 * Why unattended work may not start: its monthly budget is used up, or today's share of it, or its agent reached the
 * limit of the person's own plan (`plan`), whatever the budget says.
 */
export const BUDGET_STOPS = ['month', 'today', 'plan'] as const;
export type BudgetStop = (typeof BUDGET_STOPS)[number];

/** A monthly budget that is used up. */
export type UsedUpBudget = {
  vendor: Vendor;
  budgetEur: number;
  spentEur: number;
  /** Of what was spent, by unattended work. */
  unattendedEur: number;
  /** The day a new period begins ('YYYY-MM-DD'). */
  nextDay: string;
  /** The company's cost server set it: a person cannot let the work go on. */
  company: boolean;
  /** A person let the work go on until `nextDay`. */
  goesOn: boolean;
};

export type UnattendedView = {
  usedUp: UsedUpBudget[];
  /** Spent by unattended work since `from`. */
  spentEur: number;
  from: string;
  /** Last day of the period the figures are about. */
  until: string;
  /** What it will likely spend after today; null with too little use to say. */
  aboutEur: number | null;
  /** What it can spend at most from now on; null when something has no limit in euros. */
  atMostEur: number | null;
  /** What `atMostEur` misses: each has no limit, or one that cannot be worked out in euros. */
  noLimit: { name: string; why: 'none' | 'no-price' }[];
};

/** A daily limit that holds unattended work. */
export type DailyLimit = {
  name: string;
  limit: { kind: 'none' } | DayLimit;
  /** The records that count against it. */
  counts: (r: CostRecord) => boolean;
  /** What it counts of such a record; left out: all of it. */
  tokensOf?: (t: BudgetTokens) => number;
  /** The budget all its work is paid from; null when there is none, or more than one. */
  vendor: Vendor | null;
  /** Held by the limit over all projects' bots too. */
  bots?: true;
};

const LOOK_BACK_DAYS = 28;
/** Fewer days with use than this say nothing about the days to come. */
const MIN_DAYS = 4;

const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return dayKey(d);
};
const daysBetween = (a: string, b: string): number =>
  Math.round(
    (Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000,
  );
const isUnattended = (r: CostRecord): boolean =>
  r.attribution.level === 'brain' ||
  r.attribution.level === 'dream' ||
  r.attribution.level === 'bot';

export function unattendedView(o: {
  now: Date;
  records: Iterable<CostRecord>;
  /** Each budget in its current period. */
  budgets: Record<
    Vendor,
    { view: BudgetView; company: boolean; goesOn: boolean }
  >;
  limits: DailyLimit[];
  /** A request of a build: the ledger has it under the build's task. */
  isBuild?: (r: CostRecord) => boolean;
  /** The limit over all projects' bots. */
  botsTogether: DayLimit;
}): UnattendedView {
  const today = dayKey(o.now);
  // One period for the figures: that of the budget that is set, Claude's first.
  const period =
    VENDORS.map((v) => o.budgets[v].view).find((v) => v.budgetEur !== null) ??
    o.budgets.claude.view;
  const back = addDays(today, -LOOK_BACK_DAYS);
  const starts = VENDORS.map((v) => o.budgets[v].view.startDay);
  const earliest = [back, period.startDay, ...starts].sort()[0]!;
  // Compared as text first, a day early for the time zone: most records are older.
  const floor = addDays(earliest, -1);

  const rows: { r: CostRecord; day: string }[] = [];
  let older = false;
  for (const r of o.records) {
    if (r.at < floor) {
      older ||= isUnattended(r);
      continue;
    }
    if (!isUnattended(r) && !o.isBuild?.(r)) continue;
    const day = dayKey(new Date(r.at));
    if (day < back) older = true;
    if (day >= earliest) rows.push({ r, day });
  }
  const sum = (test: (x: { r: CostRecord; day: string }) => boolean): number =>
    rows.reduce((n, x) => (test(x) ? n + (x.r.costEur ?? 0) : n), 0);

  const usedUp = VENDORS.flatMap((vendor): UsedUpBudget[] => {
    const { view, company, goesOn } = o.budgets[vendor];
    if (view.status !== 'over' || view.budgetEur === null) return [];
    return [
      {
        vendor,
        budgetEur: view.budgetEur,
        spentEur: view.spentEur,
        unattendedEur: sum(
          (x) => vendorOf(x.r) === vendor && x.day >= view.startDay,
        ),
        nextDay: addDays(view.endDay, 1),
        company,
        goesOn: goesOn && !company,
      },
    ];
  });

  /** What a budget still lets through until the period ends; no end to it when it does not stop anything. */
  const leftOf = (vendor: Vendor | null): number => {
    if (vendor === null) return Infinity;
    const { view, company, goesOn } = o.budgets[vendor];
    if (view.budgetEur === null || (goesOn && !company)) return Infinity;
    // It begins again before the period of these figures ends.
    if (view.endDay < period.endDay) return Infinity;
    return Math.max(0, view.budgetEur - view.spentEur);
  };
  const capped = (byVendor: Map<Vendor | null, number>): number =>
    [...byVendor].reduce((n, [v, eur]) => n + Math.min(eur, leftOf(v)), 0);
  const daysAfter = Math.max(0, daysBetween(today, period.endDay));

  // About: the days before today, each as heavy as the next.
  const past = rows.filter(
    (x) => x.day >= back && x.day < today && x.r.costEur !== null,
  );
  const used = [...new Set(past.map((x) => x.day))].sort();
  let aboutEur: number | null = null;
  if (used.length >= MIN_DAYS) {
    const over = older ? LOOK_BACK_DAYS : daysBetween(used[0]!, today);
    const by = new Map<Vendor | null, number>();
    for (const { r } of past)
      by.set(
        vendorOf(r),
        (by.get(vendorOf(r)) ?? 0) + ((r.costEur ?? 0) / over) * daysAfter,
      );
    aboutEur = capped(by);
  }

  // At most: what is left of today's limits, and all of every day after it.
  const noLimit: UnattendedView['noLimit'] = [];
  /** Euros from now to the end of the period under a limit; null when that cannot be said. */
  const ahead = (
    limit: DailyLimit['limit'],
    counts: (r: CostRecord) => boolean,
    counted = tokensOf,
  ): number | null => {
    if (limit.kind === 'none') return null;
    const own = rows.filter((x) => counts(x.r));
    let perDay = limit.perDay;
    if (limit.kind === 'tokens') {
      const priced = own.filter((x) => x.day >= back && x.r.costEur !== null);
      const all = priced.reduce((n, x) => n + counted(x.r), 0);
      if (all === 0 || own.some((x) => x.day >= back && x.r.costEur === null))
        return null;
      const cost = priced.reduce((n, x) => n + (x.r.costEur ?? 0), 0);
      perDay = (limit.perDay * cost) / all;
    }
    const usedToday = own.reduce(
      (n, x) => (x.day === today ? n + (x.r.costEur ?? 0) : n),
      0,
    );
    return Math.max(0, perDay - usedToday) + perDay * daysAfter;
  };
  const most = new Map<Vendor | null, number>();
  const add = (vendor: Vendor | null, eur: number) =>
    most.set(vendor, (most.get(vendor) ?? 0) + eur);
  const missing = (l: DailyLimit) =>
    noLimit.push({
      name: l.name,
      why: l.limit.kind === 'none' ? 'none' : 'no-price',
    });
  for (const l of o.limits.filter((x) => !x.bots)) {
    const eur = ahead(l.limit, l.counts, l.tokensOf);
    if (eur === null) missing(l);
    else add(l.vendor, eur);
  }
  const bots = o.limits.filter((x) => x.bots);
  if (bots.length > 0) {
    const each = bots.map((l) => ({ l, eur: ahead(l.limit, l.counts) }));
    const together = ahead(o.botsTogether, (r) =>
      bots.some((l) => l.counts(r)),
    );
    const open = each.filter((x) => x.eur === null);
    const total = each.reduce((n, x) => n + (x.eur ?? 0), 0);
    if (together !== null && (open.length > 0 || together < total)) {
      const vendors = new Set(bots.map((l) => l.vendor));
      add(vendors.size === 1 ? [...vendors][0]! : null, together);
    } else {
      for (const { l, eur } of each)
        if (eur === null) missing(l);
        else add(l.vendor, eur);
    }
  }
  const atMostEur = noLimit.length > 0 ? null : capped(most);
  return {
    usedUp,
    spentEur: sum((x) => x.day >= period.startDay),
    from: period.startDay,
    until: period.endDay,
    aboutEur:
      aboutEur !== null && atMostEur !== null
        ? Math.min(aboutEur, atMostEur)
        : aboutEur,
    atMostEur,
    noLimit,
  };
}
