import type { Vendor } from '../../shared/budget';
import type { DayLimit } from '../../shared/dayLimit';
import type { BudgetView } from '../../shared/budgetView';
import {
  botModelOf,
  botsOf,
  buildLimitOf,
  computerLimitOf,
  mayBuild,
  ownLimitOf,
  type BotPage,
  type BotsAll,
} from '../../shared/bots';
import type { CostRecord } from '../../shared/ledger';
import type { LimitOf } from '../../shared/limitsView';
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

/** A daily limit with what the Limits page shows of it. */
export type ListedLimit = DailyLimit & {
  what: LimitOf;
  /** Its name on the Limits page. */
  short: string;
  /** Every model its work runs on. */
  models: (string | null)[];
};

/** The daily limits that hold unattended work on this computer; with `all` also each bot's own and the one over all bots, for the Limits page. */
export async function dailyLimits(
  d: {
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
  },
  o: { all?: boolean } = {},
): Promise<ListedLimit[]> {
  const isOf = (p: Project, r: { organization?: string; project?: string }) =>
    r.organization === p.organizationUrl && r.project === p.project;
  const limits: ListedLimit[] = d.brains.map((b) => ({
    what: { of: 'brain', brainId: b.id },
    name: `the ${b.name} brain`,
    short: `Brain ${b.name}`,
    limit: b.limit,
    models: b.models,
    vendor: oneVendor(b.models),
    counts: ({ attribution: a }) =>
      (a.level === 'brain' && a.brainId === b.id) ||
      (a.level === 'dream' && b.projects.some((p) => isOf(p, a))),
  }));
  const allModels: (string | null)[] = [];
  let any = false;
  for (const p of d.projects) {
    const s = botsOf(d.bots, p.id);
    if (!s.enabled) continue;
    any = true;
    const pages = (await d.pagesOf(p.id).catch(() => [])).filter(
      (b) => !s.off.includes(b.id),
    );
    /** What its work runs on: its model, and the second one while a budget holds that. */
    const modelsOf = (b: BotPage) => [
      botModelOf(s, b.id),
      ...(s.seconds?.[b.id] ? [s.seconds[b.id]!] : []),
    ];
    const models = pages.flatMap(modelsOf);
    allModels.push(...models);
    limits.push({
      what: { of: 'bots', project: p.id },
      name: `the bots of ${p.name}`,
      short: `Bots of ${p.name}`,
      limit: s.limit,
      models,
      vendor: oneVendor(models),
      bots: true,
      counts: ({ attribution: a }) => a.level === 'bot' && isOf(p, a),
    });
    for (const b of pages) {
      const model = botModelOf(s, b.id);
      // The brake holds a bot by its project's limit and the computer's, not by its own.
      if (o.all)
        limits.push({
          what: { of: 'bot', project: p.id, bot: b.id },
          name: `${b.name} in ${p.name}`,
          short: b.name,
          limit: ownLimitOf(s, b.id) ?? { kind: 'none' },
          models: modelsOf(b),
          vendor: oneVendor(modelsOf(b)),
          counts: ({ attribution: a }) =>
            a.level === 'bot' && isOf(p, a) && a.bot === b.id,
        });
      // A build counts against its own limit only (`buildLimitOf`).
      if (mayBuild(s, b))
        limits.push({
          what: { of: 'builds', project: p.id, bot: b.id },
          name: `the builds of ${b.name} in ${p.name}`,
          short: `${b.name}, builds`,
          limit: buildLimitOf(s, b.id),
          models: [model],
          vendor: vendorOfModel(model),
          counts: (r) => {
            const build = d.buildOf?.(r);
            return build?.bot === b.id && build.project === p.id;
          },
        });
    }
  }
  if (o.all && any)
    limits.push({
      what: { of: 'computer' },
      name: 'the bots of all projects together',
      short: 'Bots of all projects together',
      limit: computerLimitOf(d.bots),
      models: allModels,
      vendor: oneVendor(allModels),
      counts: ({ attribution: a }) => a.level === 'bot',
    });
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
      budgets: {
        claude: of('claude'),
        copilot: of('copilot'),
        openai: of('openai'),
        other: of('other'),
      },
      limits,
      botsTogether: computerLimitOf(d.bots()),
    });
  };
}
