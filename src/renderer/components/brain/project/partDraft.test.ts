import { describe, expect, it } from 'vitest';
import { repoFacts } from '../../../test-helpers/projectViewFixture';
import {
  comparable,
  hasUnfinishedLine,
  linesOf,
  withLines,
  withRelation,
  type RepositoryDraft,
} from './partDraft';

const WEB = 'wiki/shellie-repo-web.md';
const KIT = 'wiki/shellie-repo-kit.md';

const draft = (
  over: Partial<RepositoryDraft['facts']> = {},
): RepositoryDraft => ({
  facts: repoFacts(over),
  summary: 'The shop backend.',
});

describe('the relation lines of a part’s form', () => {
  it('reads the page’s relations as lines, one per part named', () => {
    expect(
      linesOf(
        draft({
          callsRepository: [WEB],
          usesRepositoryAsReference: [KIT, WEB],
        }),
      ),
    ).toEqual([
      { relation: 'callsRepository', to: WEB },
      { relation: 'usesRepositoryAsReference', to: KIT },
      { relation: 'usesRepositoryAsReference', to: WEB },
    ]);
  });

  it('writes the lines back as relations, the same line twice as one', () => {
    const d = withLines(draft(), [
      { relation: 'dependsOnRepository', to: WEB },
      { relation: 'dependsOnRepository', to: WEB },
      { relation: 'callsRepository', to: KIT },
    ]);
    expect(d.facts.dependsOnRepository).toEqual([WEB]);
    expect(d.facts.callsRepository).toEqual([KIT]);
    expect(d.facts.usesRepositoryAsReference).toEqual([]);
    // The lines stay as the person laid them, both copies too.
    expect(linesOf(d)).toHaveLength(3);
  });

  it('leaves a line not finished out of the relations, and says one is there', () => {
    const d = withLines(draft({ callsRepository: [WEB] }), [
      { relation: 'callsRepository', to: WEB },
      { relation: 'dependsOnRepository', to: null },
    ]);
    expect(d.facts.dependsOnRepository).toEqual([]);
    expect(hasUnfinishedLine(d)).toBe(true);
    expect(hasUnfinishedLine(draft())).toBe(false);
  });

  it('a line added and removed again leaves the draft as it was', () => {
    const start = draft({ callsRepository: [WEB, KIT] });
    const added = withLines(start, [
      ...linesOf(start),
      { relation: 'dependsOnRepository', to: KIT },
    ]);
    expect(comparable(added)).not.toEqual(comparable(start));
    const back = withLines(added, linesOf(added).slice(0, 2));
    expect(back.facts).toEqual(start.facts);
    expect(comparable(back)).toEqual(comparable(start));
    // A line not finished is a change of its own.
    expect(
      comparable(
        withLines(start, [...linesOf(start), { relation: null, to: null }]),
      ),
    ).not.toEqual(comparable(start));
  });

  it('adds one relation as a line, once', () => {
    const d = withRelation(draft(), 'usesRepositoryAsReference', KIT);
    expect(d.facts.usesRepositoryAsReference).toEqual([KIT]);
    expect(withRelation(d, 'usesRepositoryAsReference', KIT).facts).toEqual(
      d.facts,
    );
    const withOpen = withLines(draft(), [{ relation: null, to: null }]);
    expect(linesOf(withRelation(withOpen, 'callsRepository', WEB))).toEqual([
      { relation: null, to: null },
      { relation: 'callsRepository', to: WEB },
    ]);
  });
});
