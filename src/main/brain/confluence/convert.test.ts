import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  attachmentsIn,
  parseStorage,
  storageToMarkdown,
  type ConvertContext,
} from './convert';

const PAGE = 'https://acme.atlassian.net/wiki/spaces/HB/pages/10';
const ctx: ConvertContext = {
  pageUrl: PAGE,
  linkTo: (title, space) => (space ? `${space}/${title}` : `${title}.md`),
  attachment: (name) => `.attachments/${name}`,
};
const md = (storage: string) => storageToMarkdown(parseStorage(storage), ctx);
const macro = (name: string, body = '', params: Record<string, string> = {}) =>
  `<ac:structured-macro ac:name="${name}">${Object.entries(params)
    .map(([k, v]) => `<ac:parameter ac:name="${k}">${v}</ac:parameter>`)
    .join('')}${body}</ac:structured-macro>`;
const rich = (html: string) => `<ac:rich-text-body>${html}</ac:rich-text-body>`;
const plain = (text: string) =>
  `<ac:plain-text-body><![CDATA[${text}]]></ac:plain-text-body>`;
const notCopied = (name: string) =>
  `[Confluence macro "${name}" is not copied: open the page](${PAGE})`;

describe('storageToMarkdown', () => {
  it('keeps text, headings and lists', () => {
    expect(
      md(
        '<h2>Plan</h2><p>A <strong>web</strong> <em>part</em></p><ul><li><p>Web</p><ul><li><p>React</p></li></ul></li><li><p>API</p></li></ul><ol start="1"><li><p>First</p></li><li><p>Second</p></li></ol>',
      ),
    ).toBe(
      '## Plan\n\nA **web** _part_\n\n- Web\n  - React\n- API\n\n1. First\n2. Second',
    );
  });

  it('reads named entities', () => {
    expect(md('<p>&eacute;&nbsp;&mdash;</p>')).toBe('é —');
  });

  it('gives nothing for an empty page', () => {
    expect(md('')).toBe('');
  });

  it('throws on markup it cannot parse', () => {
    expect(() => md('<p>open')).toThrow();
    expect(() => md('<p>a</b></p>')).toThrow();
  });

  describe('code', () => {
    it('keeps it as it is, with its language', () => {
      const code = 'const a = 1 < 2 && "x";\n\n// ]] keeps\nexport default a;';
      expect(md(macro('code', plain(code), { language: 'typescript' }))).toBe(
        `\`\`\`typescript\n${code}\n\`\`\``,
      );
    });
    it('keeps blank lines and indentation', () => {
      expect(md(macro('code', plain('a\n\n\n\n  b')))).toBe(
        '```\na\n\n\n\n  b\n```',
      );
    });
    it('gets a longer fence when it holds one', () => {
      expect(md(macro('code', plain('```\nx\n```')))).toBe(
        '````\n```\nx\n```\n````',
      );
    });
    it('shows its title', () => {
      expect(md(macro('code', plain('a'), { title: 'pay.ts' }))).toBe(
        '**pay.ts**\n\n```\na\n```',
      );
    });
    it('stays inside its list item and its panel', () => {
      expect(
        md(`<ul><li><p>Run</p>${macro('code', plain('a\nb'))}</li></ul>`),
      ).toBe('- Run\n\n  ```\n  a\n  b\n  ```');
      expect(md(macro('info', rich(macro('code', plain('a\nb')))))).toBe(
        '> **Info:**\n>\n> ```\n> a\n> b\n> ```',
      );
    });
  });

  it.each([
    ['info', 'Info'],
    ['note', 'Note'],
    ['tip', 'Tip'],
    ['warning', 'Warning'],
    ['panel', 'Panel'],
  ])('makes a quote of a %s panel', (name, label) => {
    expect(md(macro(name, rich('<p>Careful.</p>')))).toBe(
      `> **${label}:** Careful.`,
    );
  });

  it('starts a titled panel with its title', () => {
    expect(
      md(
        macro(
          'panel',
          rich(
            '<p>A panel with a <a href="https://example.com/?a=1&amp;b=2">link</a>.</p>',
          ),
          { title: 'Custom' },
        ),
      ),
    ).toBe(
      '> **Custom:** A panel with a [link](https://example.com/?a=1&b=2).',
    );
    expect(md(macro('info', rich('<p>x</p>'), { title: 'Read' }))).toBe(
      '> **Info (Read):** x',
    );
  });

  it('opens an expand', () => {
    expect(
      md(macro('expand', rich('<p>Hidden text.</p>'), { title: 'More' })),
    ).toBe('**More**\n\nHidden text.');
  });

  it('keeps tasks, status, dates, people and emoji readable', () => {
    expect(
      md(
        '<ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>Write tests</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-status>complete</ac:task-status><ac:task-body>Draw plan</ac:task-body></ac:task></ac:task-list>',
      ),
    ).toBe('- [ ] Write tests\n- [x] Draw plan');
    expect(
      md(
        `<p>${macro('status', '', { title: 'IN PROGRESS', colour: 'Blue' })} by <ac:link><ri:user ri:account-id="1" /></ac:link> on <time datetime="2026-12-23" /> <ac:emoticon ac:name="smile" ac:emoji-fallback="🙂" /></p>`,
      ),
    ).toBe('IN PROGRESS by a person on 2026-12-23 🙂');
  });

  it('puts layout columns one after another', () => {
    expect(
      md(
        '<ac:layout><ac:layout-section ac:type="two_equal"><ac:layout-cell><p>Left column.</p></ac:layout-cell><ac:layout-cell><p>Right column.</p></ac:layout-cell></ac:layout-section></ac:layout>',
      ),
    ).toBe('Left column.\n\nRight column.');
  });

  it('leaves navigation out', () => {
    expect(md(`${macro('toc')}<p>a</p>${macro('children')}`)).toBe('a');
  });

  it('says which macros are not copied, and keeps their text', () => {
    expect(md(macro('jira', '', { key: 'ABC-1' }))).toBe(notCopied('jira'));
    expect(md(macro('excerpt', rich('<p>With text.</p>')))).toBe(
      `With text.\n\n${notCopied('excerpt')}`,
    );
    expect(md(macro('mermaid', plain('graph TD')))).toBe(
      `\`\`\`\ngraph TD\n\`\`\`\n\n${notCopied('mermaid')}`,
    );
    expect(md(`<p>See ${macro('jira')} now</p>`)).toBe(
      `See ${notCopied('jira')} now`,
    );
  });

  it('shows pictures', () => {
    expect(
      md(
        '<ac:image ac:alt="Shellie"><ri:attachment ri:filename="one.png" /></ac:image>',
      ),
    ).toBe('![Shellie](.attachments/one.png)');
    expect(
      md(
        '<ac:image><ri:url ri:value="https://x.example/a.png" /><ac:caption><p>The shop</p></ac:caption></ac:image>',
      ),
    ).toBe('![](https://x.example/a.png)\n\nThe shop');
  });

  it('links pages and attachments', () => {
    expect(
      md(
        '<p><ac:link><ri:page ri:content-title="Plan &amp; go" /><ac:link-body>the <em>plan</em></ac:link-body></ac:link></p>',
      ),
    ).toBe('[the _plan_](<Plan & go.md>)');
    expect(
      md(
        '<p><ac:link><ri:page ri:space-key="OPS" ri:content-title="Run" /></ac:link></p>',
      ),
    ).toBe('[Run](OPS/Run)');
    expect(
      md(
        '<p><ac:link><ri:attachment ri:filename="a (1).png" /><ac:plain-text-link-body><![CDATA[the file]]></ac:plain-text-link-body></ac:link></p>',
      ),
    ).toBe('[the file](<.attachments/a (1).png>)');
  });

  it("sends another page's attachment to that page", () => {
    const other =
      '<ac:image><ri:attachment ri:filename="x.png"><ri:page ri:content-title="Other" /></ri:attachment></ac:image>';
    expect(md(other)).toBe('[x.png](Other.md)');
    expect(attachmentsIn(parseStorage(other))).toEqual([]);
  });

  it('keeps the text of a link it cannot place', () => {
    expect(
      md(
        '<p><ac:link ac:anchor="top"><ac:link-body>up</ac:link-body></ac:link></p>',
      ),
    ).toBe('up');
  });

  it('never loses a link that has no text of its own', () => {
    const see = (inner: string, anchor = '') =>
      md(`<p>See <ac:link${anchor}>${inner}</ac:link>.</p>`);
    expect(see('<ri:blog-post ri:content-title="News" />')).toBe('See News.');
    expect(see('<ri:space ri:space-key="OPS" />')).toBe('See OPS.');
    expect(see('', ' ac:anchor="Setup"')).toBe('See Setup.');
    expect(see('<ri:content-entity ri:content-id="5" />')).toBe(
      `See [a link in Confluence](${PAGE}).`,
    );
  });

  it('keeps bare text in a panel, captions, and raised and lowered text', () => {
    expect(md(macro('info', rich('First <p>second</p>')))).toBe(
      '> **Info:** First\n>\n> second',
    );
    expect(
      md(
        '<p>See <ac:image><ri:url ri:value="https://x.example/a.png" /><ac:caption><p>The shop</p></ac:caption></ac:image></p>',
      ),
    ).toBe('See ![](https://x.example/a.png) The shop');
    expect(md('<p>10<sup>6</sup> H<sub>2</sub>O x<sup>n+1</sup></p>')).toBe(
      '10^6 H_2O x^(n+1)',
    );
  });

  it('is not confused by its own marks in a page', () => {
    expect(md('<p>a&#xE000;5&#xE000;b</p>')).toBe('a5b');
  });

  it('writes an editor block once, from its fallback', () => {
    expect(
      md(
        '<ac:adf-extension><ac:adf-node type="decision-list"><ac:adf-node type="decision-item"><ac:adf-attribute key="state">DECIDED</ac:adf-attribute><ac:adf-content>we decided</ac:adf-content></ac:adf-node></ac:adf-node><ac:adf-fallback><ul><li>we decided</li></ul></ac:adf-fallback></ac:adf-extension>',
      ),
    ).toBe('- we decided');
  });

  describe('tables', () => {
    const table = (...rows: string[]) =>
      md(
        `<table><colgroup><col /></colgroup><tbody>${rows.map((r) => `<tr>${r}</tr>`).join('')}</tbody></table>`,
      );
    const head = '<th><p>Name</p></th><th><p>Port</p></th>';

    it('keeps its columns whatever a cell holds', () => {
      expect(
        table(
          head,
          '<td><p>API</p></td><td><p>8080 | tcp</p></td>',
          '<td><p>a</p><p>b</p></td><td><ul><li>x</li><li>y</li></ul></td>',
          `<td>${macro('code', plain('p | q\nr'))}</td><td></td>`,
          `<td><h3>Big</h3></td><td>${macro('jira')}</td>`,
        ),
      ).toBe(
        [
          '| Name | Port |',
          '| --- | --- |',
          '| API | 8080 \\| tcp |',
          '| a<br>b | - x<br>- y |',
          '| `p \\| q`<br>`r` |  |',
          `| **Big** | ${notCopied('jira')} |`,
        ].join('\n'),
      );
    });

    it('fills up merged cells', () => {
      expect(
        table(
          head,
          '<td colspan="2"><p>Wide</p></td>',
          '<td rowspan="2">Tall</td><td>1</td>',
          '<td>2</td>',
        ),
      ).toBe(
        '| Name | Port |\n| --- | --- |\n| Wide |  |\n| Tall | 1 |\n|  | 2 |',
      );
    });

    it('gets an empty heading when it has none', () => {
      expect(table('<th>a</th><td>1</td>', '<th>b</th><td>2</td>')).toBe(
        '|  |  |\n| --- | --- |\n| **a** | 1 |\n| **b** | 2 |',
      );
    });

    it('stays a table between other text', () => {
      expect(
        md(
          `<p>before</p><table><tbody><tr>${head}</tr></tbody></table><p>after</p>`,
        ),
      ).toBe('before\n\n| Name | Port |\n| --- | --- |\n\nafter');
    });
  });

  it.each(['every-macro', 'editor'])('converts the real page %s', (name) => {
    const out = md(
      readFileSync(path.join(__dirname, 'fixtures', `${name}.xml`), 'utf8'),
    );
    expect(out).not.toMatch(/\b(ac|ri):|<\/?(p|div|span|table)\b/);
    expect(out).not.toMatch(/[\uE000-\uF8FF]/);
    expect(out).toMatchSnapshot();
  });
});

describe('attachmentsIn', () => {
  it('names what a page shows and links, once', () => {
    const ref = '<ri:attachment ri:filename="one &amp; two.png" />';
    expect(
      attachmentsIn(
        parseStorage(
          `<ac:image>${ref}</ac:image><p><ac:link>${ref}</ac:link><ac:link><ri:attachment ri:filename="b.pdf" /></ac:link></p>`,
        ),
      ),
    ).toEqual(['one & two.png', 'b.pdf']);
  });
});
