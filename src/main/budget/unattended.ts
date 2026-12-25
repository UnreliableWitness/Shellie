import type { Vendor } from '../../shared/budget';
import type { DayLimit } from '../../shared/dayLimit';
import type { BudgetView } from '../../shared/budgetView';
import {
  botModelOf,
  botsOf,
  buildLimitOf,
  computerLimitOf,
  mayBuild,
  type BotPage,
  type BotsAll,
} from '../../shared/bots';
import type { CostRecord } from '../../shared/ledger';
import {
  unattendedView,
  vendorOfModel,
  type DailyLimit,
  type UnattendedView,
} from '../../shared/unattended';
import type { Brake } from './brake';
import type { BuildOf } from './buildSessions';

type Project = {
  id: string;
  name: string;
  organizationUrl: string;
  project: string;
};

/** The budget all the models are paid from; null when they are not of one. */
const oneVendor = (models: (string | null)[]): Vendor | null => {
  const vendors = new Set(models.map(vendorOfModel));
  return vendors.size === 1 ? [...vendors][0]! : null;
};

/** The daily limits that hold unattended work on this computer. */
export async function dailyLimits(d: {
  brains: {
    id: string;
    name: string;
    /** Every model its work runs on. */
    models: (string | null)[];
    limit: DayLimit;
    /** The projects whose dreams count against it. */
    projects: Project[];
  }[];
  projects: Project[];
  bots: BotsAll;
  /** The bot pages of the project's brain. */
  pagesOf: (project: string) => Promise<BotPage[]>;
  buildOf?: BuildOf;
}): Promise<DailyLimit[]> {
  const isOf = (p: Project, r: { organization?: string; project?: string }) =>
    r.organization === p.organizationUrl && r.project === p.project;
  const limits: DailyLimit[] = d.brains.map((b) => ({
    name: `the ${b.name} brain`,
    limit: b.limit,
    vendor: oneVendor(b.models),
    counts: ({ attribution: a }) =>
      (a.level === 'brain' && a.brainId === b.id) ||
      (a.level === 'dream' && b.projects.some((p) => isOf(p, a))),
  }));
  for (const p of d.projects) {
    const s = botsOf(d.bots, p.id);
    if (!s.enabled) continue;
    const pages = (await d.pagesOf(p.id).catch(() => [])).filter(
      (b) => !s.off.includes(b.id),
    );
    const builders = pages.filter((b) => mayBuild(s, b)).map((b) => b.id);
    limits.push({
      name: `the bots of ${p.name}`,
      limit: s.limit,
      vendor: oneVendor(pages.map((b) => botModelOf(s, b.id))),
      bots: true,
      counts: ({ attribution: a }) => a.level === 'bot' && isOf(p, a),
    });
    // A build counts against its own limit only (`buildLimitOf`).
    for (const id of builders)
      limits.push({
        name: `the builds of ${pages.find((b) => b.id === id)!.name} in ${p.name}`,
        limit: buildLimitOf(s, id),
        vendor: vendorOfModel(botModelOf(s, id)),
        counts: (r) => {
          const build = d.buildOf?.(r);
          return build?.bot === id && build.project === p.id;
        },
      });
  }
  return limits;
}

/** What unattended work cost, will likely cost and can cost at most until the budget's period ends. */
export function createUnattended(d: {
  budget: { view(vendor: Vendor, monthOffset: number): BudgetView };
  brake: Brake;
  company: (vendor: Vendor) => boolean;
  records: () => Iterable<CostRecord>;
  bots: () => BotsAll;
  /** Made for one look: who builds changes while the app runs. */
  buildOf?: () => BuildOf;
  limits: (buildOf?: BuildOf) => Promise<DailyLimit[]>;
  now?: () => Date;
}): () => Promise<UnattendedView> {
  const of = (vendor: Vendor) => ({
    view: d.budget.view(vendor, 0),
    company: d.company(vendor),
    goesOn: d.brake.goesOn(vendor),
  });
  return async () => {
    const buildOf = d.buildOf?.();
    const limits = await d.limits(buildOf);
    return unattendedView({
      now: d.now?.() ?? new Date(),
      records: d.records(),
      ...(buildOf && { isBuild: (r) => buildOf(r) !== null }),
      budgets: { claude: of('claude'), copilot: of('copilot') },
      limits,
      botsTogether: computerLimitOf(d.bots()),
    });
  };
}
