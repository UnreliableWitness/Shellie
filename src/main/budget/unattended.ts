import { newTokensOf, type Vendor } from '../../shared/budget';
import { dayLimit, type DayLimit } from '../../shared/dayLimit';
import type { BudgetView } from '../../shared/budgetView';
import {
  AUDIT_LIMIT_DEFAULT,
  auditLimitOf,
  AUDITOR_ID,
  botModelOf,
  botsOf,
  buildLimitOf,
  computerLimitOf,
  mayBuild,
  ownLimitOf,
  runsOn,
  waitingForTick,
  type BotPage,
  type BotsAll,
} from '../../shared/bots';
import type { Attribution, CostRecord } from '../../shared/ledger';
import type { LimitOf, LimitRow } from '../../shared/limitsView';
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
  usual?: LimitRow['usual'];
};

/** The daily limits that hold unattended work on this computer; with `all` also each bot's own and the one over all bots, for the Limits page. */
export async function dailyLimits(
  d: {
    /** This computer: the Security auditor has a limit only where it runs. */
    installId: string;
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
    tokensOf: newTokensOf,
    counts: ({ attribution: a }) =>
      (a.level === 'brain' && a.brainId === b.id) ||
      (a.level === 'dream' && b.projects.some((p) => isOf(p, a))),
  }));
  /** By project: the bots in its brain, each with whether it is an auditor. */
  const audits = new Map<string, Map<string, boolean>>();
  const isAudit = (a: Extract<Attribution, { level: 'bot' }>): boolean => {
    const project = d.projects.find((p) => isOf(p, a));
    // One that is no longer in the brain has only its id to go by, for what it used here.
    return (
      (project && audits.get(project.id)?.get(a.bot)) ?? a.bot === AUDITOR_ID
    );
  };
  /** What a bot used that the limits over more bots count. The scheduler and `projectCalls` keep an audit out of them. */
  const isShared = (
    a: Attribution,
  ): a is Extract<Attribution, { level: 'bot' }> =>
    a.level === 'bot' && !isAudit(a);
  const allModels: (string | null)[] = [];
  let any = false;
  for (const p of d.projects) {
    const s = botsOf(d.bots, p.id);
    if (!s.enabled) continue;
    any = true;
    const all = await d.pagesOf(p.id).catch(() => []);
    audits.set(p.id, new Map(all.map((b) => [b.id, b.kind === 'auditor'])));
    const pages = all.filter((b) => !s.off.includes(b.id));
    /** What its work runs on: its model, and the second one while a budget holds that. */
    const modelsOf = (b: BotPage) => [
      botModelOf(s, b.id),
      ...(s.seconds?.[b.id] ? [s.seconds[b.id]!] : []),
    ];
    const models = pages.filter((b) => b.kind !== 'auditor').flatMap(modelsOf);
    allModels.push(...models);
    limits.push({
      what: { of: 'bots', project: p.id },
      name: `the bots of ${p.name}`,
      short: `Bots of ${p.name}`,
      limit: s.limit,
      models,
      vendor: oneVendor(models),
      bots: true,
      counts: ({ attribution: a }) => isShared(a) && isOf(p, a),
    });
    for (const b of pages) {
      const model = botModelOf(s, b.id);
      const ofBot = {
        what: { of: 'bot', project: p.id, bot: b.id } as const,
        name: `${b.name} in ${p.name}`,
        short: b.name,
        models: modelsOf(b),
        vendor: oneVendor(modelsOf(b)),
        counts: ({ attribution: a }: CostRecord) =>
          a.level === 'bot' && isOf(p, a) && a.bot === b.id,
      };
      if (b.kind === 'auditor') {
        // Until its OK it spends nothing; the Limits page has it already, to be set before that.
        if (
          runsOn(b, d.installId) &&
          (o.all || waitingForTick(s, [b]).length === 0)
        )
          limits.push({
            ...ofBot,
            limit: auditLimitOf(s, b.id),
            usual: {
              limit: dayLimit(AUDIT_LIMIT_DEFAULT, null),
              isSet: ownLimitOf(s, b.id) !== null,
            },
          });
        continue;
      }
      // The brake holds a bot by its project's limit and the computer's, not by its own.
      if (o.all)
        limits.push({
          ...ofBot,
          limit: ownLimitOf(s, b.id) ?? { kind: 'none' },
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
      counts: ({ attribution: a }) => isShared(a),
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
