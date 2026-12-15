import { clip } from '../../../shared/text';
import { relevantPages, taskWords } from '../browse';
import { oneLine, pageSummary, pageTitle } from '../indexPage';
import { readPages, type WikiPage } from '../pages';
import { loadOntology } from './modules';
import { validateOntology, type OntologyCheck } from './validate';

export const RELATED_LIMITS = {
  records: 6,
  connections: 8,
  also: 3,
  value: 120,
  lines: 80,
};

type Nodes = OntologyCheck['nodes'];
type Edges = OntologyCheck['edges'];
type Node = Nodes[string];

/** One plain line per value, cut for the list. */
const cut = (s: string): string => clip(oneLine(s), RELATED_LIMITS.value);

/** A value that is a non-empty text, or a list of texts, as one line; else null. */
function textOf(v: unknown): string | null {
  const s =
    typeof v === 'string'
      ? v
      : Array.isArray(v) &&
          v.length > 0 &&
          v.every((x) => typeof x === 'string')
        ? v.join(', ')
        : null;
  if (s === null) return null;
  const line = cut(s);
  return line ? line : null;
}

/** `key: "value"` for each entry (without `id`) that holds text, in the item's own order. */
function valuesOf(data: Record<string, unknown>): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (k === 'id') continue;
    const t = textOf(v);
    if (t !== null) out.push(`${k}: ${JSON.stringify(t)}`);
  }
  return out.join(', ');
}

const INTRO = (p: string) =>
  `### How the brain's pages connect

Pages carry a kind and named connections in their front matter (the block between the \`---\` lines at the top). What each kind and connection means is in \`${p}ontology/*.yaml\`. A connection's value is a page's path; \`#id\` points at one record on that page. To find everything that bears on a page, search the front matter under \`${p}wiki/\` for its path.`;

const LIST_HEAD = `### Closest to this work

Found by the work's words, then by following the connections. Read \`x → page\` as "this page points at it" and \`x ← page\` as "that page points here". Only what the pages' front matter records is here: a missing connection does not mean there is none.`;

function build(o: {
  modules: boolean;
  nodes: Nodes;
  edges: Edges;
  pages: WikiPage[];
  starts: string[];
  prefix: string;
}): { text: string; pages: number } {
  const { nodes, edges, prefix: P } = o;
  const L = RELATED_LIMITS;
  const byPath = new Map(o.pages.map((p) => [p.path, p]));
  const typed = (n: Node | undefined) => (n?.type ? ` (${n.type})` : '');
  const titleOf = (path: string) => {
    const p = byPath.get(path);
    return p ? pageTitle(p) : path;
  };
  const pageEnd = (address: string) =>
    `${P}${address}${typed(nodes[address])}: ${cut(titleOf(address))}`;
  const end = (address: string): string => {
    const n = nodes[address];
    if (!n?.record) return pageEnd(address);
    const v = valuesOf(n.data);
    return `${P}${address}${typed(n)}${v ? `: ${v}` : ''}`;
  };
  const pageOf = (address: string) => nodes[address]?.page ?? address;

  const lines: string[] = [];
  const startAt: number[] = [];
  for (const start of o.starts) {
    const page = byPath.get(start);
    if (!page) continue;
    startAt.push(lines.length);
    const summary = pageSummary(page);
    lines.push(
      `- ${P}${start}${typed(nodes[start])}: ${cut(pageTitle(page))}${
        summary === '(no summary)' ? '' : `. ${summary}`
      }`,
    );

    const records = Object.values(nodes).filter(
      (n) => n.record && n.page === start,
    );
    for (const r of records.slice(0, L.records)) {
      const id = r.data.id !== undefined && r.label ? ` ${r.label}` : '';
      const v = valuesOf(r.data);
      lines.push(`  - ${r.type ?? 'record'}${id}${v ? `: ${v}` : ''}`);
    }
    if (records.length > L.records)
      lines.push(
        `  - … ${records.length - L.records} more records on this page`,
      );

    const connections = [
      ...edges
        .filter((e) => e.from === start && pageOf(e.to) !== start)
        .map((e) => ({ e, arrow: '→', other: e.to })),
      ...edges
        .filter((e) => e.to === start && pageOf(e.from) !== start)
        .map((e) => ({ e, arrow: '←', other: e.from })),
    ];
    for (const c of connections.slice(0, L.connections)) {
      lines.push(`  - ${c.e.relation} ${c.arrow} ${end(c.other)}`);
      if (nodes[c.other]?.record) continue;
      const also = [
        ...edges
          .filter((e) => e.from === c.other && pageOf(e.to) !== start)
          .map((e) => `${e.relation} → ${P}${e.to}`),
        ...edges
          .filter((e) => e.to === c.other && pageOf(e.from) !== start)
          .map((e) => `${e.relation} ← ${P}${e.from}`),
      ];
      if (also.length === 0) continue;
      const more = also.length - L.also;
      lines.push(
        `    - also: ${also.slice(0, L.also).join('; ')}${more > 0 ? `; … ${more} more` : ''}`,
      );
    }
    if (connections.length > L.connections)
      lines.push(
        `  - … ${connections.length - L.connections} more connections: search the front matter under \`${P}wiki/\` for ${start}`,
      );
  }

  let shown = lines;
  let pages = startAt.length;
  if (lines.length > L.lines) {
    shown = [
      ...lines.slice(0, L.lines - 1),
      `- … ${lines.length - (L.lines - 1)} more lines left out`,
    ];
    pages = startAt.filter((i) => i < L.lines - 1).length;
  }

  const blocks: string[] = [];
  if (o.modules) blocks.push(INTRO(P));
  if (startAt.length > 0) blocks.push(`${LIST_HEAD}\n\n${shown.join('\n')}`);
  return { text: blocks.length ? `${blocks.join('\n\n')}\n` : '', pages };
}

/** The text for an agent: '' when there is nothing to say. Pure. */
export function relatedText(o: {
  /** The brain has at least one module. */
  modules: boolean;
  nodes: OntologyCheck['nodes'];
  edges: OntologyCheck['edges'];
  pages: WikiPage[];
  /** The starting pages, closest first (`wiki/x.md`). */
  starts: string[];
  /** Put before every brain path: '' or a path ending in '/'. */
  prefix: string;
}): string {
  return build(o).text;
}

/** The text for work described by `texts`; never throws. `pages` is how many starting pages it lists. */
export async function relatedFor(
  brainDir: string,
  texts: string[],
  prefix: string,
): Promise<{ text: string; pages: number }> {
  try {
    const pages = await readPages(brainDir);
    let modules = false;
    let nodes: Nodes = {};
    let edges: Edges = [];
    try {
      const { ontology, problems } = await loadOntology(brainDir);
      modules = ontology.modules.length > 0;
      if (modules) {
        const check = validateOntology(ontology, problems, pages);
        nodes = check.nodes;
        edges = check.edges;
      }
    } catch {
      // A module that cannot be read counts as no modules and no connections.
    }
    const starts = relevantPages(
      pages.map((p) => ({
        path: p.path,
        title: pageTitle(p),
        summary: p.summary ?? p.firstLine ?? '',
      })),
      taskWords(texts),
    );
    return build({ modules, nodes, edges, pages, starts, prefix });
  } catch (e) {
    console.error('[brain] related pages not made', e);
    return { text: '', pages: 0 };
  }
}
