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
import { tokensOf } from '../../shared/budget';
import type { DayLimit, Used } from '../../shared/dayLimit';
import type { CostRecord } from '../../shared/ledger';
import type { BuildOf } from './buildSessions';
import type { LimitRow } from '../../shared/limitsView';

type Project = {
  id: string;
  name: string;
  organizationUrl: string;
  project: string;
};
const LOOK_BACK_MS = 28 * 86_400_000;

/** Every daily limit of this computer, each with what it counted today. */
export async function limitRows(d: {
  brains: {
    id: string;
    name: string;
    /** Every model its work runs on. */
    models: (string | null)[];
    limit: DayLimit;
    used: Used;
    projects: Project[];
  }[];
  projects: Project[];
  bots: BotsAll;
  pagesOf: (project: string) => Promise<BotPage[]>;
  used: {
    bots: (project: string) => Used;
    bot: (project: string, bot: string) => Used;
    builds: (project: string, bot: string) => Used;
    computer: () => Used;
  };
  priced: (model: string) => boolean;
  records: () => Iterable<CostRecord>;
  buildOf?: BuildOf;
  now: number;
}): Promise<LimitRow[]> {
  const priced = (model: string | null) => model !== null && d.priced(model);
  const isOf = (p: Project, a: { organization?: string; project?: string }) =>
    a.organization === p.organizationUrl && a.project === p.project;
  const since = new Date(d.now - LOOK_BACK_MS).toISOString();
  const recent = [...d.records()].filter(
    (r) =>
      r.at >= since && (r.attribution.level !== 'task' || !!d.buildOf?.(r)),
  );
  const price = (counts: (r: CostRecord) => boolean): number | null => {
    let eur = 0;
    let tokens = 0;
    for (const r of recent) {
      if (r.costEur === null || !counts(r)) continue;
      eur += r.costEur;
      tokens += tokensOf(r);
    }
    return tokens > 0 && eur > 0 ? eur / tokens : null;
  };

  const rows: LimitRow[] = d.brains.map((b) => ({
    what: { of: 'brain', brainId: b.id },
    name: `Brain ${b.name}`,
    limit: b.limit,
    used: b.used,
    eurPerToken: price(
      ({ attribution: a }) =>
        (a.level === 'brain' && a.brainId === b.id) ||
        (a.level === 'dream' && b.projects.some((p) => isOf(p, a))),
    ),
    euros: b.models.every(priced),
  }));
  let everyPriced = true;
  let any = false;
  for (const p of d.projects) {
    const s = botsOf(d.bots, p.id);
    if (!s.enabled) continue;
    any = true;
    const pages = (await d.pagesOf(p.id).catch(() => [])).filter(
      (b) => !s.off.includes(b.id),
    );
    const all = pages.every((b) => priced(botModelOf(s, b.id)));
    if (!all) everyPriced = false;
    rows.push({
      what: { of: 'bots', project: p.id },
      name: `Bots of ${p.name}`,
      limit: s.limit,
      used: d.used.bots(p.id),
      eurPerToken: price(
        ({ attribution: a }) => a.level === 'bot' && isOf(p, a),
      ),
      euros: all,
    });
    for (const b of pages) {
      const row = {
        eurPerToken: price(
          ({ attribution: a }) =>
            a.level === 'bot' && isOf(p, a) && a.bot === b.id,
        ),
        euros: priced(botModelOf(s, b.id)),
      };
      rows.push({
        ...row,
        what: { of: 'bot', project: p.id, bot: b.id },
        name: b.name,
        limit: ownLimitOf(s, b.id) ?? { kind: 'none' },
        used: d.used.bot(p.id, b.id),
      });
      if (mayBuild(s, b))
        rows.push({
          euros: row.euros,
          eurPerToken: price((r) => {
            const build = d.buildOf?.(r);
            return build?.bot === b.id && build.project === p.id;
          }),
          what: { of: 'builds', project: p.id, bot: b.id },
          name: `${b.name}, builds`,
          limit: buildLimitOf(s, b.id),
          used: d.used.builds(p.id, b.id),
        });
    }
  }
  if (any)
    rows.push({
      what: { of: 'computer' },
      name: 'Bots of all projects together',
      limit: computerLimitOf(d.bots),
      used: d.used.computer(),
      eurPerToken: price(({ attribution: a }) => a.level === 'bot'),
      euros: everyPriced,
    });
  return rows;
}
