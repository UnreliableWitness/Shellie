import type { ProjectViewRepository } from '../../../../shared/projectView';
import { RELATIONS } from '../../../../shared/projectPages';
import type { Relation } from './partWords';

export type Link = { from: string; relation: Relation; to: string };

/** The links the picture draws for one part: who points at it (`ins`) and whom it points at (`outs`). */
export function linksOf(
  repos: readonly ProjectViewRepository[],
  path: string,
): { ins: Link[]; outs: Link[] } {
  const inView = new Set(repos.map((r) => r.path));
  const seen = new Set<string>();
  const ins: Link[] = [];
  const outs: Link[] = [];
  for (const r of repos) {
    if (!r.facts) continue;
    for (const relation of RELATIONS) {
      const targets = r.facts[relation] ?? [];
      for (const to of targets) {
        if (to === r.path || !inView.has(to)) continue;
        if (r.path !== path && to !== path) continue;
        const key = `${r.path}|${relation}|${to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const link = { from: r.path, relation, to };
        (to === path ? ins : outs).push(link);
      }
    }
  }
  return { ins, outs };
}
