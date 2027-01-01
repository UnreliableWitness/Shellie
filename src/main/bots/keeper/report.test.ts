import { describe, expect, it } from 'vitest';
import {
  checkKeeperReport,
  isWikiPage,
  sectionOf,
  type KeeperWorld,
} from './report';

const PAGE = `# Orders

Intro copies nothing.

## Reordering

Reordering copies every line of the past order.

## Cancelling ##

Later.
`;
const world: KeeperWorld = {
  page: (p) => (p === 'wiki/orders.md' ? PAGE : null),
  prs: [8],
  fileLines: (repo, file) =>
    repo === 'api' && file === 'src/reorder.ts' ? 90 : null,
  item: [
    { by: null, text: 'Customers want to reorder a past order.' },
    {
      by: 'Tom',
      text: 'We agreed: only lines that are still\norderable are copied.',
    },
  ],
};
const good = {
  result: 'proposal',
  page: 'wiki/orders.md',
  section: 'Whatever the model says',
  before: 'copies every line of the past order',
  after: 'copies only the lines that are still orderable',
  why: 'Decided in the item and built in the pull request.',
  evidence: [
    { kind: 'item', quote: 'only lines that are still orderable are copied' },
    { kind: 'pr', id: 8 },
    { kind: 'file', repo: 'api', file: 'src/reorder.ts', lines: [40, 88] },
  ],
};
const failed = (over: object) =>
  (checkKeeperReport({ ...good, ...over }, world) as { failed: string }).failed;

describe('what the keeper hands back, checked', () => {
  it('a proposal that points at what is there stands, its section read from the page', () => {
    expect(checkKeeperReport(good, world)).toEqual({
      result: 'proposal',
      page: 'wiki/orders.md',
      section: 'Reordering',
      before: good.before,
      after: good.after,
      why: good.why,
      evidence: [
        {
          kind: 'item',
          by: 'Tom',
          quote: 'only lines that are still orderable are copied',
        },
        { kind: 'pr', id: 8 },
        { kind: 'file', repo: 'api', file: 'src/reorder.ts', lines: [40, 88] },
      ],
      dropped: 0,
    });
  });

  it('nothing to add, and a question', () => {
    expect(checkKeeperReport({ result: 'nothing', page: 'x' }, world)).toEqual({
      result: 'nothing',
    });
    expect(
      checkKeeperReport(
        { result: 'question', question: ' Why only\norderable lines? ' },
        world,
      ),
    ).toEqual({ result: 'question', question: 'Why only orderable lines?' });
    expect(failed({ result: 'question', question: '' })).toBe(
      'no readable question',
    );
  });

  it('refuses a page outside the wiki', () => {
    for (const page of [
      'bots/triage.md',
      'wiki/../bots/triage.md',
      '/etc/hosts',
      'wiki/orders.json',
      'wiki/',
      '',
    ])
      expect(failed({ page })).toBe('a page that is not in the wiki');
    expect(isWikiPage('wiki/sub/Order flow v2.md')).toBe(true);
  });

  it("refuses one of Shellie's project or repository pages, by path or by the page's type", () => {
    const repo =
      '---\ntype: shellieRepository\n---\ncopies every line of the past order\n';
    const shellie = (page: string, text: string | null) =>
      (
        checkKeeperReport(
          { ...good, page },
          { ...world, page: (p) => (p === page ? text : null) },
        ) as { failed: string }
      ).failed;
    const words = "one of Shellie's own pages";
    expect(shellie('wiki/shellie-repo-api.md', repo)).toBe(words);
    expect(shellie('wiki/component-api.md', repo)).toBe(words);
    // A new page that would say it is one.
    expect(failed({ page: 'wiki/new.md', before: '', after: repo })).toBe(
      words,
    );
  });

  it('refuses the page of a way of working, there or new, and no other page with such a name', () => {
    const way =
      '---\ntype: shellieWay\n---\ncopies every line of the past order\n';
    const own = way.replace('type: shellieWay', 'title: Way of working');
    const at = (page: string, text: string | null, over: object = {}) =>
      checkKeeperReport(
        { ...good, page, ...over },
        { ...world, page: (p) => (p === page ? text : null) },
      );
    const refused = { failed: 'the page of a way of working' };
    expect(at('wiki/way-ask.md', way)).toEqual(refused);
    expect(at('wiki/Way-ask.md', way)).toEqual(refused);
    expect(
      at('wiki/way-new.md', null, {
        before: '',
        after: way.replace('---\ncopies', 'set: pinned\n---\ncopies'),
      }),
    ).toEqual(refused);
    // The brain's own page, made a way.
    expect(
      at('wiki/way-of-working.md', own, {
        before: 'title: Way of working',
        after: 'type: shellieWay',
      }),
    ).toEqual(refused);
    expect(at('wiki/way-of-working.md', own)).toMatchObject({
      result: 'proposal',
    });
    expect(
      at('wiki/way-new.md', null, { before: '', after: own }),
    ).toMatchObject({ result: 'proposal' });
  });

  it('refuses a page with the name of a file that tells an agent what to do', () => {
    const at = (page: string, text: string | null, over: object = {}) =>
      checkKeeperReport(
        { ...good, page, ...over },
        { ...world, page: (p) => (p === page ? text : null) },
      );
    const refused = { failed: 'a page with a name that agents keep' };
    const text = 'copies every line of the past order\n';
    expect(at('wiki/CLAUDE.md', text)).toEqual(refused);
    expect(
      at('wiki/a/agents.md', null, { before: '', after: 'New\n' }),
    ).toEqual(refused);
    expect(at('wiki/claude-code.md', text)).toMatchObject({
      result: 'proposal',
    });
  });

  it('refuses text that is not in the page, or is there twice', () => {
    expect(failed({ before: 'copies some lines' })).toBe(
      'text that is not in the page',
    );
    expect(failed({ before: 'copies' })).toBe(
      'text that is in the page more than once',
    );
    expect(failed({ page: 'wiki/gone.md' })).toBe('a page that is not there');
  });

  it('a new page only where there is none', () => {
    expect(failed({ before: '' })).toBe('a new page that is already there');
    expect(
      checkKeeperReport(
        { ...good, page: 'wiki/reorder.md', before: '', after: '# Reorder' },
        world,
      ),
    ).toMatchObject({ result: 'proposal', section: null, before: '' });
  });

  it('refuses a change that changes nothing, is too long, or has no short reason', () => {
    expect(failed({ after: good.before })).toBe(
      'a proposal that changes nothing',
    );
    expect(failed({ after: '  ' })).toBe('a proposal that changes nothing');
    expect(failed({ after: 'x'.repeat(4001) })).toBe('too long a change');
    // The whole page as `before` would replace the page.
    expect(failed({ before: 'y'.repeat(2001) })).toBe('too long a change');
    expect(failed({ why: '' })).toBe('no short reason');
    expect(failed({ why: 'y'.repeat(301) })).toBe('no short reason');
  });

  it('drops evidence that is not there, and refuses a proposal left with none', () => {
    const r = checkKeeperReport(
      {
        ...good,
        evidence: [
          { kind: 'pr', id: 99 },
          { kind: 'file', repo: 'api', file: 'src/gone.ts' },
          { kind: 'item', quote: 'the team loves this bot very much' },
          { kind: 'item', quote: 'short' },
          {
            kind: 'file',
            repo: 'api',
            file: 'src/reorder.ts',
            lines: [80, 99],
          },
          'nonsense',
        ],
      },
      world,
    );
    expect(r).toMatchObject({
      evidence: [{ kind: 'file', repo: 'api', file: 'src/reorder.ts' }],
      dropped: 5,
    });
    expect(failed({ evidence: [{ kind: 'pr', id: 99 }] })).toBe(
      'no evidence that is there',
    );
    expect(failed({ evidence: 'none' })).toBe('no evidence that is there');
  });

  it('anything else is no report', () => {
    expect(checkKeeperReport(null, world)).toEqual({ failed: 'no report' });
    expect(checkKeeperReport({ result: 'done' }, world)).toEqual({
      failed: 'no result',
    });
  });
});

describe('the heading a passage is under', () => {
  it('is the nearest one above it', () => {
    expect(sectionOf(PAGE, 'Intro copies')).toBe('Orders');
    expect(sectionOf(PAGE, 'Later.')).toBe('Cancelling');
    expect(sectionOf('No heading.\n\n# After', 'No heading')).toBeNull();
  });
});
