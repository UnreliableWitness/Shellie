import { tokensOf } from '../../shared/budget';
import type { Used } from '../../shared/dayLimit';
import type { CostRecord } from '../../shared/ledger';
import type { BuildOf } from './buildSessions';
import type { LimitOf, LimitRow } from '../../shared/limitsView';
import type { ListedLimit } from './unattended';

const LOOK_BACK_MS = 28 * 86_400_000;

/** Every daily limit of this computer (`dailyLimits` with `all`), each with what it counted today. */
export async function limitRows(d: {
  limits: ListedLimit[];
  used: {
    brain: (brainId: string) => Used | Promise<Used>;
    bots: (project: string) => Used | Promise<Used>;
    bot: (project: string, bot: string) => Used;
    builds: (project: string, bot: string) => Used;
    computer: () => Used | Promise<Used>;
  };
  priced: (model: string) => boolean;
  records: () => Iterable<CostRecord>;
  buildOf?: BuildOf;
  now: number;
}): Promise<LimitRow[]> {
  const priced = (model: string | null) => model !== null && d.priced(model);
  const since = new Date(d.now - LOOK_BACK_MS).toISOString();
  const recent = [...d.records()].filter(
    (r) =>
      r.at >= since && (r.attribution.level !== 'task' || !!d.buildOf?.(r)),
  );
  const price = ({
    counts,
    tokensOf: counted = tokensOf,
  }: ListedLimit): number | null => {
    let eur = 0;
    let tokens = 0;
    for (const r of recent) {
      if (r.costEur === null || !counts(r)) continue;
      eur += r.costEur;
      tokens += counted(r);
    }
    return tokens > 0 && eur > 0 ? eur / tokens : null;
  };
  const usedOf = (w: LimitOf): Used | Promise<Used> => {
    switch (w.of) {
      case 'brain':
        return d.used.brain(w.brainId);
      case 'bots':
        return d.used.bots(w.project);
      case 'bot':
        return d.used.bot(w.project, w.bot);
      case 'builds':
        return d.used.builds(w.project, w.bot);
      case 'computer':
        return d.used.computer();
    }
  };
  const rows = d.limits.map(async (l) => ({
    what: l.what,
    name: l.short,
    limit: l.limit,
    ...(l.usual ? { usual: l.usual } : {}),
    used: await usedOf(l.what),
    eurPerToken: price(l),
    euros: l.models.every(priced),
  }));
  return Promise.all(rows);
}
