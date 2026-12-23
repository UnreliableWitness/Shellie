/**
 * Confluence's storage format as Markdown. The markup is rewritten to plain HTML for `htmlToMarkdown`, except what
 * that would damage (code, tables, link addresses): those are set aside, marked, and put back afterwards.
 */
import { DOMParser, type Element, type Node } from '@xmldom/xmldom';
import { htmlToMarkdown } from '../../../shared/htmlToMarkdown';

export type ConvertContext = {
  pageUrl: string;
  /** Where a link to a page goes: a relative path to its copy, or its address in Confluence. */
  linkTo: (title: string, spaceKey: string | null) => string;
  /** The link to an attachment of this page: its copy, or its address when it is not copied. */
  attachment: (filename: string) => string;
};

const ELEMENT = 1;
const TEXT = 3;
const CDATA = 4;
/** Around the number of a piece set aside: a private character, taken out of the page's own text. */
const MARK = '\uE000';
/** A merged cell wider than this is a mistake in the page. */
const MAX_SPAN = 100;

const PANELS: Record<string, string> = {
  info: 'Info',
  note: 'Note',
  tip: 'Tip',
  warning: 'Warning',
  panel: 'Panel',
};
/** Macros that only help to find the way in Confluence. */
const NAVIGATION = new Set(['toc', 'children', 'pagetree', 'anchor']);
const LAYOUT = new Set(['section', 'column']);
/** Elements that reach the HTML under their own name; of any other only the content does. */
const PLAIN = new Set(
  'p h1 h2 h3 h4 h5 h6 strong b em i s del code blockquote ul div'.split(' '),
);
const INLINE_PARENTS = new Set(
  'p h1 h2 h3 h4 h5 h6 strong b em i u s del span a code ac:link-body'.split(
    ' ',
  ),
);

/** A page's body, for `storageToMarkdown` and `attachmentsIn`. Throws when the markup cannot be parsed. */
export function parseStorage(storage: string): Element {
  const fail = (_level: string, message: string) => {
    throw new Error(message);
  };
  const doc = new DOMParser({
    onError: (level, message) => {
      if (level !== 'warning') fail(level, message);
    },
  }).parseFromString(
    `<root xmlns="http://www.w3.org/1999/xhtml" xmlns:ac="urn:ac" xmlns:ri="urn:ri">${storage}</root>`,
    // Named entities such as &eacute; are only known in XHTML.
    'application/xhtml+xml',
  );
  return doc.documentElement!;
}

const isElement = (n: Node): n is Element => n.nodeType === ELEMENT;
const elements = (n: Node): Element[] =>
  Array.from(n.childNodes).filter(isElement);
/** What an element holds, without the space between its parts. */
const content = (e: Element): Node[] =>
  Array.from(e.childNodes).filter(
    (n) => n.nodeType !== TEXT || (n.nodeValue ?? '').trim() !== '',
  );
const child = (e: Element, name: string) =>
  elements(e).find((c) => c.nodeName === name) ?? null;
const param = (macro: Element, name: string): string =>
  elements(macro)
    .find(
      (c) =>
        c.nodeName === 'ac:parameter' && c.getAttribute('ac:name') === name,
    )
    ?.textContent?.trim() ?? '';

const escapeHtml = (s: string) =>
  s
    .replaceAll(MARK, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** A link destination that stays one link when it has spaces or parentheses. */
const destination = (to: string) => (/[\s()]/.test(to) ? `<${to}>` : to);

function fenced(code: string, language = ''): string {
  const longest = Math.max(
    0,
    ...(code.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${/^[\w+#-]+$/.test(language) ? language : ''}\n${code}\n${fence}`;
}

export function storageToMarkdown(page: Element, ctx: ConvertContext): string {
  return new Converter(ctx).markdown(page);
}

/** File names of the page's own attachments that it shows or links. */
export function attachmentsIn(page: Element): string[] {
  const names = new Set<string>();
  const visit = (e: Element) => {
    if (e.nodeName === 'ri:attachment' && !child(e, 'ri:page')) {
      const name = e.getAttribute('ri:filename');
      if (name) names.add(name);
    }
    elements(e).forEach(visit);
  };
  visit(page);
  return [...names];
}

class Converter {
  constructor(
    private readonly ctx: ConvertContext,
    /** In a table cell everything has to fit on one line. */
    private readonly inCell = false,
  ) {}

  private readonly aside: string[] = [];

  /** The content of an element as Markdown. */
  markdown(e: Element): string {
    return htmlToMarkdown(this.content(e))
      .split('\n')
      .map((line) =>
        /^[>\s]*$/.test(line) ? line.trimEnd() : this.putBack(line),
      )
      .join('\n');
  }

  /**
   * The line with its pieces in it. What a piece's line starts with goes before its other lines too: a quote's `> `, or
   * a list item's indent.
   */
  private putBack(line: string): string {
    const marked = new RegExp(`${MARK}(\\d+)${MARK}`, 'g');
    return line.replace(marked, (_, n: string, at: number) => {
      const before = /^(?:>\s?|\s+|[-*]\s+|\d+\.\s+)*/.exec(
        line.slice(0, at),
      )![0];
      const indent = before.replace(/[^>\s]/g, ' ');
      return this.aside[Number(n)].replaceAll('\n', `\n${indent}`);
    });
  }

  private setAside(piece: string): string {
    return `${MARK}${this.aside.push(piece) - 1}${MARK}`;
  }

  private content(e: Element): string {
    return Array.from(e.childNodes)
      .map((n) => this.html(n))
      .join('');
  }

  private html(n: Node): string {
    if (n.nodeType === TEXT || n.nodeType === CDATA)
      return escapeHtml((n.nodeValue ?? '').replaceAll('\u00a0', ' '));
    if (!isElement(n)) return '';
    const name = n.nodeName;
    switch (name) {
      case 'ac:structured-macro':
      case 'ac:macro':
        return this.macro(n);
      case 'ac:link':
        return this.link(n);
      case 'ac:image':
        return this.image(n);
      case 'ac:emoticon':
        return escapeHtml(
          n.getAttribute('ac:emoji-fallback') ||
            n.getAttribute('ac:emoji-shortname') ||
            n.getAttribute('ac:name') ||
            '',
        );
      case 'ac:task-list':
        return `<ul>${this.content(n)}</ul>`;
      case 'ac:task':
        return this.task(n);
      case 'ac:adf-extension': {
        const fallback = child(n, 'ac:adf-fallback');
        return fallback
          ? this.content(fallback)
          : this.notCopied(n, 'editor block');
      }
      case 'sup':
      case 'sub': {
        const mark = name === 'sup' ? '^' : '_';
        const inner = this.content(n);
        return /^\w*$/.test(inner) ? mark + inner : `${mark}(${inner})`;
      }
      case 'ac:placeholder':
        return '';
      case 'ac:layout-cell':
        return `<div>${this.content(n)}</div>`;
      case 'time':
        return escapeHtml(n.getAttribute('datetime') ?? '');
      case 'br':
      case 'hr':
        return `<${name}>`;
      case 'a':
        return this.anchor(n.getAttribute('href') ?? '', this.content(n));
      case 'img':
        return this.picture(
          n.getAttribute('src') ?? '',
          n.getAttribute('alt') ?? '',
        );
      case 'ol': {
        const start = Number(n.getAttribute('start')) || 1;
        return `<ol start="${start}">${this.content(n)}</ol>`;
      }
      case 'li':
        return `<li>${this.leading(n)}</li>`;
      case 'pre':
        return this.code(n.textContent ?? '');
      case 'table':
        return `<p>${this.setAside(this.table(n))}</p>`;
      default: {
        const inner = this.content(n);
        return PLAIN.has(name) ? `<${name}>${inner}</${name}>` : inner;
      }
    }
  }

  /** An element's content with a first paragraph as bare text, so a list stays tight and a label can go before it. */
  private leading(e: Element): string {
    const [first, ...rest] = content(e);
    if (!first || first.nodeName !== 'p') return this.content(e);
    return (
      this.content(first as Element) + rest.map((n) => this.html(n)).join('')
    );
  }

  private macro(m: Element): string {
    const name = m.getAttribute('ac:name') ?? '';
    const rich = child(m, 'ac:rich-text-body');
    const plain = child(m, 'ac:plain-text-body');
    const title = param(m, 'title');
    if (NAVIGATION.has(name)) return '';
    if (name === 'status') return escapeHtml(title);
    if (name in PANELS) return this.panel(name, title, rich);
    if (LAYOUT.has(name)) return rich ? this.content(rich) : '';
    const heading = title ? `<p><strong>${escapeHtml(title)}</strong></p>` : '';
    if (name === 'expand') return heading + (rich ? this.content(rich) : '');
    if (name === 'code' || name === 'noformat')
      return (
        heading + this.code(plain?.textContent ?? '', param(m, 'language'))
      );
    return (
      (rich ? this.content(rich) : '') +
      (plain?.textContent ? this.code(plain.textContent) : '') +
      this.notCopied(m, `macro "${name}"`)
    );
  }

  private notCopied(e: Element, what: string): string {
    const line = this.anchor(
      this.ctx.pageUrl,
      escapeHtml(`Confluence ${what} is not copied: open the page`),
    );
    return INLINE_PARENTS.has(e.parentNode?.nodeName ?? '')
      ? line
      : `<p>${line}</p>`;
  }

  private panel(name: string, title: string, body: Element | null): string {
    const kind = PANELS[name];
    const label =
      name === 'panel' ? title || kind : title ? `${kind} (${title})` : kind;
    const strong = `<strong>${escapeHtml(label)}:</strong>`;
    if (!body) return `<blockquote><p>${strong}</p></blockquote>`;
    // The label shares a line with the first text, but not with a list, a table or code.
    const first = content(body)[0];
    const text =
      first && (!isElement(first) || INLINE_PARENTS.has(first.nodeName));
    return text
      ? `<blockquote><p>${strong} ${this.leading(body)}</p></blockquote>`
      : `<blockquote><p>${strong}</p>${this.content(body)}</blockquote>`;
  }

  private code(text: string, language = ''): string {
    const code = text.replaceAll('\r\n', '\n').replace(/\n$/, '');
    if (!this.inCell) return `<p>${this.setAside(fenced(code, language))}</p>`;
    return `<p>${code
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => this.setAside(`\`${line}\``))
      .join('<br>')}</p>`;
  }

  private task(t: Element): string {
    const done = child(t, 'ac:task-status')?.textContent?.trim() === 'complete';
    const body = child(t, 'ac:task-body');
    return `<li>[${done ? 'x' : ' '}] ${body ? this.leading(body) : ''}</li>`;
  }

  /** `inner` is HTML. The address is set aside: Markdown and HTML each have their own idea of escaping it. */
  private anchor(to: string, inner: string): string {
    if (!to) return inner;
    return `<a href="${this.setAside(destination(to))}">${inner || escapeHtml(to)}</a>`;
  }

  private picture(src: string, alt: string): string {
    if (!src) return '';
    return `<img alt="${escapeHtml(alt)}" src="${this.setAside(destination(src))}">`;
  }

  private link(l: Element): string {
    const rich = child(l, 'ac:link-body');
    const body = rich
      ? this.content(rich)
      : escapeHtml(child(l, 'ac:plain-text-link-body')?.textContent ?? '');
    if (child(l, 'ri:user')) return 'a person';
    const file = child(l, 'ri:attachment');
    const page = child(file ?? l, 'ri:page');
    const filename = file?.getAttribute('ri:filename') ?? '';
    if (file && !page)
      return this.anchor(
        this.ctx.attachment(filename),
        body || escapeHtml(filename),
      );
    if (page) return this.pageLink(page, body || escapeHtml(filename));
    if (body) return body;
    // A blog post, a space or a place on a page: at least its name.
    const to = elements(l)[0];
    const name =
      to?.getAttribute('ri:content-title') ||
      to?.getAttribute('ri:space-key') ||
      l.getAttribute('ac:anchor');
    return name
      ? escapeHtml(name)
      : this.anchor(this.ctx.pageUrl, 'a link in Confluence');
  }

  private pageLink(page: Element | null, body: string): string {
    const title = page?.getAttribute('ri:content-title');
    if (!title) return body;
    return this.anchor(
      this.ctx.linkTo(title, page?.getAttribute('ri:space-key') || null),
      body || escapeHtml(title),
    );
  }

  private image(i: Element): string {
    const alt = i.getAttribute('ac:alt') ?? '';
    const file = child(i, 'ri:attachment');
    const caption = child(i, 'ac:caption');
    const filename = file?.getAttribute('ri:filename') ?? '';
    const elsewhere = file && child(file, 'ri:page');
    const shown = elsewhere
      ? this.pageLink(elsewhere, escapeHtml(alt || filename))
      : this.picture(
          file
            ? this.ctx.attachment(filename)
            : (child(i, 'ri:url')?.getAttribute('ri:value') ?? ''),
          alt,
        );
    if (INLINE_PARENTS.has(i.parentNode?.nodeName ?? ''))
      return caption
        ? `${shown} ${escapeHtml(caption.textContent ?? '')}`
        : shown;
    return `<p>${shown}</p>${caption ? this.content(caption) : ''}`;
  }

  private table(t: Element): string {
    const rows: Element[] = [];
    for (const part of elements(t)) {
      if (part.nodeName === 'tr') rows.push(part);
      else rows.push(...elements(part).filter((r) => r.nodeName === 'tr'));
    }
    const grid: string[][] = [];
    const isCell = (c: Element) => c.nodeName === 'td' || c.nodeName === 'th';
    const headed =
      rows.length > 0 &&
      elements(rows[0])
        .filter(isCell)
        .every((c) => c.nodeName === 'th');
    for (const [y, row] of rows.entries()) {
      const line = (grid[y] ??= []);
      let x = 0;
      for (const cell of elements(row).filter(isCell)) {
        while (line[x] !== undefined) x++;
        const span = (name: string) =>
          Math.min(MAX_SPAN, Math.max(1, Number(cell.getAttribute(name)) || 1));
        const text = this.cell(cell);
        const down = Math.min(span('rowspan'), rows.length - y);
        for (let dy = 0; dy < down; dy++)
          for (let dx = 0; dx < span('colspan'); dx++)
            (grid[y + dy] ??= [])[x + dx] = '';
        line[x] =
          cell.nodeName === 'th' && !(headed && y === 0) && text
            ? `**${text}**`
            : text;
      }
    }
    const width = Math.max(0, ...grid.map((r) => r.length));
    const write = (r: string[]) =>
      `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`;
    const [head, ...body] = headed ? grid : [[], ...grid];
    if (!width) return '';
    return [
      write(head),
      write(Array.from({ length: width }, () => '---')),
      ...body.map(write),
    ].join('\n');
  }

  /** A cell on one line. */
  private cell(c: Element): string {
    return new Converter(this.ctx, true)
      .markdown(c)
      .split('\n')
      .map((line) => line.trimEnd().replace(/^#{1,6} (.*)$/, '**$1**'))
      .filter(Boolean)
      .join('<br>')
      .replaceAll('|', '\\|');
  }
}
