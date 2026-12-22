import {
  RELATIONS,
  type RepositoryFacts,
} from '../../../../shared/projectPages';
import type { ProjectViewRepository } from '../../../../shared/projectView';
import type { Relation } from './partWords';

/** One line of "How does it fit with the other parts?": a phrase and a part, each null until chosen. */
export type PartLine = { relation: Relation | null; to: string | null };

/**
 * What a person edits of a part: its facts and the line on what it is for. `lines` holds the relation lines once the
 * person touched them, in their order and with any not finished; the facts' relations always follow the finished ones.
 */
export type RepositoryDraft = {
  facts: RepositoryFacts;
  summary: string;
  lines?: PartLine[];
};

/** A part's facts as a draft, the way the view gave them. */
export const draftOf = (r: ProjectViewRepository): RepositoryDraft | null =>
  r.facts && { facts: r.facts, summary: r.summary };

/** A refusal Load again can help with: the page changed or went away while the person edited it. */
export const LOAD_AGAIN =
  /while you were editing|was removed|(open|load) it again/i;

const finished = (l: PartLine): l is { relation: Relation; to: string } =>
  l.relation !== null && l.to !== null;

/** The relation lines the form shows: the person's, else one per part each relation names, in the page's order. */
export const linesOf = (d: RepositoryDraft): PartLine[] =>
  d.lines ??
  RELATIONS.flatMap((relation) =>
    d.facts[relation].map((to) => ({ relation, to })),
  );

/** The draft with these lines: each relation lists the parts its finished lines name, the same line twice once. */
export function withLines(
  d: RepositoryDraft,
  lines: PartLine[],
): RepositoryDraft {
  const facts = { ...d.facts };
  for (const relation of RELATIONS) {
    const to = lines
      .filter(finished)
      .filter((l) => l.relation === relation)
      .map((l) => l.to);
    facts[relation] = [...new Set(to)];
  }
  return { ...d, facts, lines };
}

/** Whether a line lacks its phrase or its part: Save waits for it. */
export const hasUnfinishedLine = (d: RepositoryDraft): boolean =>
  linesOf(d).some((l) => !finished(l));

/** The draft as it counts for "changed": its facts, its line, and any line not finished. */
export const comparable = (d: RepositoryDraft) => ({
  facts: d.facts,
  summary: d.summary,
  open: linesOf(d).filter((l) => !finished(l)),
});

/** The draft with one more relation, as a line at the end; nothing when it has that one already. */
export function withRelation(
  d: RepositoryDraft,
  relation: Relation,
  to: string,
): RepositoryDraft {
  if (d.facts[relation].includes(to)) return d;
  return withLines(d, [...linesOf(d), { relation, to }]);
}
