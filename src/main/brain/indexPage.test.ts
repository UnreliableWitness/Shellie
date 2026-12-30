import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SOURCES_RULE } from '../../shared/brainSources';
import { writeAzureConfig } from './azure/config';
import {
  indexIntro,
  indexWithSources,
  linkPath,
  pageSummary,
  pageSummaryOrEmpty,
  rebuildIndex,
  renderIndex,
} from './indexPage';
import { parsePage } from './pages';

const page = (rel: string, fm: string, body = '') =>
  parsePage(`wiki/${rel}`, `---\n${fm}\n---\n\n${body}`);

describe('renderIndex', () => {
  it('lists top-level pages by type then name, dated ones newest first, and subfolders in sections', () => {
    const pages = [
      page('meeting-2026-11-01-kickoff.md', 'title: Kickoff\nsummary: First.'),
      page(
        'scope-platform.md',
        'title: "Scope: platform"\nsummary: What we build.',
      ),
      page('digests/2026-w44.md', 'title: W44\nsummary: Week 44.'),
      page('glossary.md', 'title: Glossary\nsummary: Terms.'),
      page('decision-2026-11-03-db.md', 'title: DB\nsummary: Postgres.'),
      page('digests/2026-w45.md', 'title: W45\nsummary: Week 45.'),
      page('account.md', 'title: Acme\nsummary: Who they are.'),
      page('meeting-2026-11-03-demo.md', 'title: Demo\nsummary: Second.'),
      page('component-api.md', 'title: API\nsummary: The API.'),
      page('notes.md', 'title: Notes\nsummary: Loose.'),
      page('decision-2026-11-02-cloud.md', 'title: Cloud\nsummary: Azure.'),
    ];
    expect(renderIndex('Acme brain', [], pages)).toBe(
      [
        '# Acme brain',
        '',
        '- [Acme](wiki/account.md): Who they are.',
        '- [Scope: platform](wiki/scope-platform.md): What we build.',
        '- [API](wiki/component-api.md): The API.',
        '- [Glossary](wiki/glossary.md): Terms.',
        '- [DB](wiki/decision-2026-11-03-db.md): Postgres.',
        '- [Cloud](wiki/decision-2026-11-02-cloud.md): Azure.',
        '- [Demo](wiki/meeting-2026-11-03-demo.md): Second.',
        '- [Kickoff](wiki/meeting-2026-11-01-kickoff.md): First.',
        '- [Notes](wiki/notes.md): Loose.',
        '',
        '## digests',
        '',
        '- [W45](wiki/digests/2026-w45.md): Week 45.',
        '- [W44](wiki/digests/2026-w44.md): Week 44.',
        '',
      ].join('\n'),
    );
  });

  it('falls back to the heading, the file name and the first line, one line each, clipped', () => {
    const long = 'x'.repeat(200);
    const pages = [
      page(
        'a.md',
        'last_updated: 2026-11-01',
        '# From heading\n\nFirst\nline.\n',
      ),
      parsePage('wiki/b-name.md', 'no frontmatter at all\n'),
      page('c.md', `title: "Multi\\n  line [t]"\nsummary: "${long}"`),
    ];
    const out = renderIndex('T', [], pages);
    expect(out).toContain('- [From heading](wiki/a.md): First');
    expect(out).toContain('- [b-name](wiki/b-name.md): no frontmatter at all');
    expect(out).toContain(`- [Multi line t](wiki/c.md): ${'x'.repeat(159)}…`);
  });

  it('lists no way of working, whatever its state', () => {
    const way = (name: string, more = '') =>
      page(
        `way-${name}.md`,
        `title: Habit ${name}\nsummary: s\ntype: shellieWay${more}`,
      );
    const ways = [
      way('a'),
      way('b', '\nset: pinned'),
      way('c', '\nset: removed'),
    ];
    const notes = page('notes.md', 'title: Notes\nsummary: Loose.');
    expect(renderIndex('T', [], [notes, ...ways])).toBe(
      renderIndex('T', [], [notes]),
    );
    expect(renderIndex('T', [], ways)).toBe('# T\n\n(no pages yet)\n');
  });

  it("lists a brain's own page that only has a way's name", () => {
    const own = page('way-of-working.md', 'title: Way of working\nsummary: s');
    expect(renderIndex('T', [], [own])).toContain(
      '- [Way of working](wiki/way-of-working.md): s',
    );
  });

  it('keeps an intro and says when there are no pages', () => {
    expect(renderIndex('T', ['Welcome.', '', 'Two lines.'], [])).toBe(
      '# T\n\nWelcome.\n\nTwo lines.\n\n(no pages yet)\n',
    );
  });
});

describe('renderIndex with Azure facts', () => {
  const pages = [page('account.md', 'title: Acme\nsummary: Who.')];
  it('adds the Azure section after the pages, one line per environment', () => {
    const out = renderIndex('T', [], pages, [
      {
        name: 'prod',
        overview: 'sources/azure/prod/overview.md',
        resources: 12,
        notRefreshed: false,
        live: true,
      },
      {
        name: 'test [eu]',
        overview: 'sources/azure/test-eu/overview.md',
        resources: 1,
        notRefreshed: true,
        live: true,
      },
      {
        name: 'old',
        overview: 'sources/azure/old/overview.md',
        resources: 3,
        notRefreshed: false,
        live: false,
      },
    ]);
    expect(out).toBe(
      [
        '# T',
        '',
        '- [Acme](wiki/account.md): Who.',
        '',
        '## Azure (read from Azure, not written by anyone)',
        '',
        '- [prod](sources/azure/prod/overview.md): 12 resources',
        '- [test eu](sources/azure/test-eu/overview.md): 1 resource, not refreshed',
        '- [old](sources/azure/old/overview.md): no longer read',
        '',
      ].join('\n'),
    );
  });
  it('is byte-equal to the pages-only index without environments', () => {
    expect(renderIndex('T', ['Hi.'], pages, [])).toBe(
      renderIndex('T', ['Hi.'], pages),
    );
    expect(renderIndex('T', [], [], [])).toBe('# T\n\n(no pages yet)\n');
  });
});

describe('indexIntro', () => {
  it('keeps the title and the text before the first list item or section', () => {
    expect(
      indexIntro(
        '# Acme brain\n\nWelcome to the brain.\n\n- [A](wiki/a.md): old\n\n## Old section\n',
      ),
    ).toEqual({ title: 'Acme brain', intro: ['Welcome to the brain.'] });
    expect(indexIntro('# T\n\n(no pages yet)\n')).toEqual({
      title: 'T',
      intro: [],
    });
    expect(indexIntro('no heading\n- x')).toEqual({ title: null, intro: [] });
    expect(indexIntro(null)).toEqual({ title: null, intro: [] });
  });
});

describe('rebuildIndex', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-index-'));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const read = () => fs.readFile(path.join(dir, 'index.md'), 'utf8');

  it('writes index.md from the pages, keeps the old intro, and is idempotent', async () => {
    await fs.mkdir(path.join(dir, 'wiki'));
    await fs.writeFile(
      path.join(dir, 'index.md'),
      '# Acme brain\n\nIntro kept.\n\n- [Stale](wiki/gone.md): old\n',
    );
    await fs.writeFile(
      path.join(dir, 'wiki', 'account.md'),
      '---\ntitle: Acme\nsummary: Who.\n---\n',
    );
    expect(await rebuildIndex(dir, 'Other')).toBe(true);
    expect(await read()).toBe(
      '# Acme brain\n\nIntro kept.\n\n- [Acme](wiki/account.md): Who.\n',
    );
    expect(await rebuildIndex(dir, 'Other')).toBe(false);
  });

  it('creates a missing index.md with the brain name, and leaves a brain without wiki/ alone', async () => {
    expect(await rebuildIndex(dir, 'Acme')).toBe(false);
    await expect(read()).rejects.toThrow();
    await fs.mkdir(path.join(dir, 'wiki'));
    expect(await rebuildIndex(dir, 'Acme')).toBe(true);
    expect(await read()).toBe('# Acme brain\n\n(no pages yet)\n');
  });

  it('lists the environments from their overviews, and keeps the intro on the next rebuild', async () => {
    await fs.mkdir(path.join(dir, 'wiki'));
    const env = async (slug: string, text: string) => {
      await fs.mkdir(path.join(dir, 'sources', 'azure', slug), {
        recursive: true,
      });
      await fs.writeFile(
        path.join(dir, 'sources', 'azure', slug, 'overview.md'),
        text,
      );
    };
    await writeAzureConfig(dir, {
      environments: ['Prod', 'Dev', 'Odd'].map((name) => ({
        name,
        subscriptionId: '00000000-0000-0000-0000-000000000000',
        subscriptionName: 'Main',
        resourceGroups: ['rg'],
      })),
    });
    await env(
      'prod',
      '# Azure: Prod\n\nRead on 2026-12-12 09:05 UTC\n\n## Resources\n\n### microsoft.app/containerapps\n\n- [ca-a](containerapps-ca-a.md)\n- [ca-b](containerapps-ca-b.md)\n',
    );
    await env(
      'dev',
      '# Azure: Dev\n\nNot refreshed on 2026-12-12: not signed in to Azure\nRead on 2026-12-11 17:00 UTC\n\n## Resources\n\nNo resources.\n',
    );
    // Not an overview Shellie wrote: left out.
    await env('odd', 'something else\n');
    await fs.writeFile(path.join(dir, 'index.md'), '# Acme brain\n\nIntro.\n');
    expect(await rebuildIndex(dir, 'Acme')).toBe(true);
    expect(await read()).toBe(
      '# Acme brain\n\nIntro.\n\n(no pages yet)\n\n## Azure (read from Azure, not written by anyone)\n\n- [Dev](sources/azure/dev/overview.md): 0 resources, not refreshed\n- [Prod](sources/azure/prod/overview.md): 2 resources\n',
    );
    expect(await rebuildIndex(dir, 'Acme')).toBe(false);
  });

  it('lists each source once its skills send agents there, an unknown folder too, and never Shellie’s own records', async () => {
    const put = async (rel: string, text = 'x\n') => {
      await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await fs.writeFile(path.join(dir, rel), text);
    };
    await put('wiki/a.md', '---\ntitle: A\nsummary: A page.\n---\n');
    await put('sources/wiki/Home.md');
    await put('sources/tickets/one.md');
    await put('sources/way-uses/u.md');
    await put('index.md', '# Acme brain\n\nIntro.\n');
    await rebuildIndex(dir, 'Acme');
    const before = await read();
    expect(before).not.toContain('## Sources');
    // What an agent gets has the list already.
    const given = await indexWithSources(dir, before);
    expect(given.match(/^- \*\*.*?\*\*/gm)).toEqual([
      '- **The team’s wiki**',
      '- **tickets**',
    ]);

    await put('SCHEMA.md', `- ${SOURCES_RULE}.\n`);
    // Only looking at the brain writes no list of its own: colleagues would all commit it.
    expect(await rebuildIndex(dir, 'Acme', { forPages: true })).toBe(false);
    expect(await rebuildIndex(dir, 'Acme')).toBe(true);
    const after = await read();
    expect(after).toBe(given);
    expect(await indexWithSources(dir, after)).toBe(after);
    expect(await rebuildIndex(dir, 'Acme')).toBe(false);
  });

  it('gives an index with the old Azure list the list of sources in its place', async () => {
    await fs.mkdir(path.join(dir, 'sources/azure/dev'), { recursive: true });
    await fs.writeFile(
      path.join(dir, 'sources/azure/dev/overview.md'),
      '# Azure: Dev\n\nRead on 2026-12-12 09:05 UTC\n\n## Resources\n\n### t\n\n- [a](a.md)\n',
    );
    const given = await indexWithSources(
      dir,
      '# Acme brain\n\n- [A](wiki/a.md): A\n\n## Azure (read from Azure, not written by anyone)\n\n- [Dev](x): old\n',
    );
    expect(given).not.toContain('not written by anyone');
    expect(given).toContain('- [A](wiki/a.md): A\n\n## Sources\n');
    expect(given).toMatch(
      /- \*\*Azure\*\*.*\n {2}- \[Dev\]\(sources\/azure\/dev\/overview\.md\)/,
    );
  });

  it('lists an environment no longer in brain/azure.json as no longer read', async () => {
    await fs.mkdir(path.join(dir, 'wiki'));
    for (const [slug, name] of [
      ['dev', 'Dev'],
      ['qa', 'QA'],
    ]) {
      await fs.mkdir(path.join(dir, 'sources', 'azure', slug), {
        recursive: true,
      });
      await fs.writeFile(
        path.join(dir, 'sources', 'azure', slug, 'overview.md'),
        `# Azure: ${name}\n\nRead on 2026-12-12 09:05 UTC\n\n## Resources\n\n### t\n\n- [a](a.md)\n`,
      );
    }
    await writeAzureConfig(dir, {
      environments: [
        {
          name: 'Dev',
          subscriptionId: '00000000-0000-0000-0000-000000000000',
          subscriptionName: 'Main',
          resourceGroups: ['rg'],
        },
      ],
    });
    await rebuildIndex(dir, 'Acme');
    expect(await read()).toContain(
      '- [Dev](sources/azure/dev/overview.md): 1 resource\n- [QA](sources/azure/qa/overview.md): no longer read\n',
    );
  });

  it('treats a CRLF index.md with the same content as current', async () => {
    await fs.mkdir(path.join(dir, 'wiki'));
    await fs.writeFile(
      path.join(dir, 'index.md'),
      '# T\r\n\r\n(no pages yet)\r\n',
    );
    expect(await rebuildIndex(dir, 'T')).toBe(false);
  });
});

describe('renderIndex after review', () => {
  it('reduces links in titles and summaries to text and drops brackets and backslashes', () => {
    const pages = [
      page(
        'account.md',
        'title: "Acme [x\\\\]"\nsummary: "See [scope](scope-a.md) and ![pic](../sources/d-assets/p.png)."',
      ),
      page(
        'scope-a.md',
        'title: S',
        'Agreed in the [kickoff](../sources/k.md#p3).\n',
      ),
    ];
    const out = renderIndex('T', [], pages);
    expect(out).toContain('- [Acme x](wiki/account.md): See scope and pic.');
    expect(out).toContain('- [S](wiki/scope-a.md): Agreed in the kickoff.');
    expect(out).not.toContain('](scope-a.md)');
  });

  it('encodes link paths the checker and markdown can read', () => {
    const pages = [
      page('c#1.md', 'title: C\nsummary: s'),
      page('q?.md', 'title: Q\nsummary: s'),
      page('Meeting notes.md', 'title: M\nsummary: s'),
      page('a(b.md', 'title: A\nsummary: s'),
      page('100%.md', 'title: P\nsummary: s'),
    ];
    const out = renderIndex('T', [], pages);
    expect(out).toContain('(wiki/c%231.md)');
    expect(out).toContain('(wiki/q%3F.md)');
    expect(out).toContain('(<wiki/Meeting notes.md>)');
    expect(out).toContain('(<wiki/a(b.md>)');
    expect(out).toContain('(wiki/100%25.md)');
    expect(linkPath('wiki/<x>.md')).toBe('wiki/%3Cx%3E.md');
  });

  it('indexIntro stops at numbered lists, tables, any heading and links into wiki/', () => {
    expect(
      indexIntro(
        '# T\n\nIntro.\n\n1. [A](wiki/a.md): n\n\n### Scope\n- [Old](wiki/gone.md)\n',
      ).intro,
    ).toEqual(['Intro.']);
    expect(indexIntro('# T\n\n| [A](wiki/a.md) | s |\n').intro).toEqual([]);
    expect(indexIntro('# T\n\nSee [A](wiki/a.md) first.\n').intro).toEqual([]);
    expect(indexIntro('# T\n\n+ item\n').intro).toEqual([]);
  });
});

describe('summaries after the second review', () => {
  it('reduces links with parentheses in the target and reference links to text', () => {
    const p = page(
      'a.md',
      'title: A\nsummary: "See [f](f(1).md) and [r][ref]."',
    );
    expect(renderIndex('T', [], [p])).toContain(
      '- [A](wiki/a.md): See f and r.',
    );
  });
});

describe('pageSummaryOrEmpty', () => {
  it('is the summary the index shows, and empty where the index says there is none', () => {
    const p = page('a.md', 'title: A\nsummary: "One [link](x.md)\\nline."');
    expect(pageSummaryOrEmpty(p)).toBe('One link line.');
    expect(pageSummary(p)).toBe('One link line.');
    const none = page('b.md', 'title: B\nsummary: "   "');
    expect(pageSummaryOrEmpty(none)).toBe('');
    expect(pageSummary(none)).toBe('(no summary)');
  });
});

describe("renderIndex with Shellie's own pages", () => {
  it('lists what runs under a heading of its own: the services first, then the systems they use', () => {
    const pages = [
      page(
        'shellie-system-orders-db.md',
        'title: orders-db\nsummary: A database.\ntype: shellieSystem',
      ),
      page(
        'shellie-service-shop.md',
        'title: shop\nsummary: Runs in dev.\ntype: shellieService',
      ),
      page('subject-billing.md', 'title: Billing\nsummary: Money.'),
    ];
    expect(renderIndex('T', [], pages)).toBe(
      [
        '# T',
        '',
        '- [Billing](wiki/subject-billing.md): Money.',
        '',
        '## What runs (measured by Application Insights, not written by anyone)',
        '',
        '- [shop](wiki/shellie-service-shop.md): Runs in dev.',
        '- [orders-db](wiki/shellie-system-orders-db.md): A database.',
        '',
      ].join('\n'),
    );
  });

  it('lists the project and repository pages, by their type, under their own heading and nowhere else', () => {
    const pages = [
      page(
        'shellie-repo-web.md',
        'title: Web\nsummary: The site.\ntype: shellieRepository',
      ),
      page('subject-billing.md', 'title: Billing\nsummary: Money.'),
      page(
        'shellie-repo-api.md',
        'title: API\nsummary: The API.\ntype: shellieRepository',
      ),
      page(
        'shellie-project.md',
        'title: Acme\nsummary: The project.\ntype: shellieProject',
      ),
      // A brain's own page of such a name, without Shellie's type, is an ordinary page.
      page('repo-legacy.md', 'title: Legacy\nsummary: Old notes.'),
    ];
    expect(renderIndex('T', [], pages)).toBe(
      [
        '# T',
        '',
        '- [Billing](wiki/subject-billing.md): Money.',
        '- [Legacy](wiki/repo-legacy.md): Old notes.',
        '',
        '## Project and repositories (changed by a person, through Shellie)',
        '',
        '- [Acme](wiki/shellie-project.md): The project.',
        '- [API](wiki/shellie-repo-api.md): The API.',
        '- [Web](wiki/shellie-repo-web.md): The site.',
        '',
      ].join('\n'),
    );
  });

  it('with only those pages is not empty', () => {
    expect(
      renderIndex(
        'T',
        [],
        [
          page(
            'shellie-project.md',
            'title: Acme\nsummary: P.\ntype: shellieProject',
          ),
        ],
      ),
    ).not.toContain('(no pages yet)');
  });
});
