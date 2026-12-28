import { clip, oneLine as flat } from '../../../shared/text';
import { rankDocs, relevantPages } from '../browse';
import { rankWords } from '../rank';
import { isWayPage, isWayPath } from '../../../shared/ways';
import { oneLine, pageSummaryOrEmpty, pageTitle } from '../indexPage';
import { readPages, type WikiPage } from '../pages';
import {
  waysByMoment,
  waysFor,
  waysText,
  type GivenWay,
  type MomentWays,
} from '../ways/offer';
import { withExamples } from '../ways/examples';
import { ruledBy } from '../ways/ruleFiles';
import { readWays } from '../ways/store';
import { loadOntology } from './modules';
import { validateOntology, type OntologyCheck } from './validate';

const RELATED_LIMITS = {
  records: 6,
  connections: 8,
  also: 3,
  value: 120,
  lines: 80,
  /** A record's key is cut at this many characters. */
  key: 40,
  /** At most this many entries of one record. */
  values: 6,
  /** An address, a type name or a relation name is cut at this many characters. */
  name: 200,
};

type Nodes = OntologyCheck['nodes'];
type Edges = OntologyCheck['edges'];
type Edge = Edges[number];
type Node = Nodes[string];

/** One plain line per value, cut for the list. */
const cut = (s: string): string => clip(oneLine(s), RELATED_LIMITS.value);
/** An address, a type or a relation name: on one line, cut; brackets kept (`#risks[0]`). */
const named = (s: string): string => clip(flat(s), RELATED_LIMITS.name);
const keyOf = (s: string): string => clip(flat(s), RELATED_LIMITS.key);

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

const INTRO = (p: string) =>
  `### How the brain's pages connect

Pages carry a kind and named connections in their front matter (the block between the \`---\` lines at the top). What each kind and connection means is in \`${p}ontology/*.yaml\`. In the front matter a connection's value is a page's path from the brain's folder, written \`wiki/name.md\`; \`#id\` after it points at one record on that page. To find everything that bears on a page, search the front matter under \`${p}wiki/\` for its path in that form.`;

const LIST_HEAD = `### Closest to this work

Found by the work's words, then by following the connections. Read \`x → page\` as "this page points at it" and \`x ← page\` as "that page points here". Only what the pages' front matter records is here: a missing connection does not mean there is none. On an \`also:\` line the arrows are read from the page on the line above.`;

/** Detail lines are given up from the end of the last start that still has any, until the list fits `max` lines. */
function fit(groups: { head: string; details: string[] }[], max: number) {
  const kept = groups.map((g) => [...g.details]);
  const lost = groups.map(() => 0);
  const size = () =>
    groups.length +
    kept.reduce((n, k, i) => n + k.length + (lost[i] > 0 ? 1 : 0), 0);
  while (size() > max) {
    const i = kept.findLastIndex((k) => k.length > 0);
    if (i < 0) break;
    kept[i].pop();
    lost[i] += 1;
  }
  return groups.flatMap((g, i) => [
    g.head,
    ...kept[i],
    ...(lost[i] > 0 ? [`  - … ${lost[i]} more lines left out`] : []),
  ]);
}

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
  const outOf = new Map<string, Edge[]>();
  for (const e of edges) {
    const list = outOf.get(e.from);
    if (list) list.push(e);
    else outOf.set(e.from, [e]);
  }
  const typed = (n: Node | undefined) => (n?.type ? ` (${named(n.type)})` : '');
  const at = (address: string) => `${P}${named(address)}`;
  const titleOf = (path: string) => {
    const p = byPath.get(path);
    return p ? pageTitle(p) : path;
  };
  const pageOf = (address: string) => nodes[address]?.page ?? address;

  /**
   * A record's entries in their own order, without `id`: a key that is a relation of an edge from the record as
   * `key → <targets>` (targets on the start page left out), any other text as `key: "value"`.
   */
  const valuesOf = (n: Node, start: string): string => {
    const out = outOf.get(n.address) ?? [];
    const entries: string[] = [];
    for (const [k, v] of Object.entries(n.data)) {
      if (k === 'id') continue;
      const rel = out.filter((e) => e.relation === k);
      if (rel.length > 0) {
        const targets = rel
          .filter((e) => pageOf(e.to) !== start)
          .map((e) => at(e.to));
        if (targets.length > 0)
          entries.push(`${keyOf(k)} → ${targets.join(', ')}`);
        continue;
      }
      const t = textOf(v);
      if (t !== null) entries.push(`${keyOf(k)}: ${JSON.stringify(t)}`);
    }
    const more = entries.length - L.values;
    return `${entries.slice(0, L.values).join(', ')}${more > 0 ? `, … ${more} more` : ''}`;
  };
  const end = (address: string, start: string): string => {
    const n = nodes[address];
    if (!n?.record)
      return `${at(address)}${typed(n)}: ${cut(titleOf(address))}`;
    const v = valuesOf(n, start);
    return `${at(address)}${typed(n)}${v ? `: ${v}` : ''}`;
  };
  /** Every line is one line: brain content never starts a line of its own. */
  const line = (indent: string, body: string) => `${indent}${flat(body)}`;

  const groups: { head: string; details: string[] }[] = [];
  for (const start of o.starts) {
    const page = byPath.get(start);
    if (!page) continue;
    const summary = pageSummaryOrEmpty(page);
    const details: string[] = [];
    groups.push({
      head: line(
        '- ',
        `${at(start)}${typed(nodes[start])}: ${cut(pageTitle(page))}${summary ? `. ${summary}` : ''}`,
      ),
      details,
    });

    const records = Object.values(nodes).filter(
      (n) => n.record && n.page === start,
    );
    for (const r of records.slice(0, L.records)) {
      const id = r.data.id !== undefined && r.label ? ` ${named(r.label)}` : '';
      const v = valuesOf(r, start);
      details.push(
        line('  - ', `${named(r.type ?? 'record')}${id}${v ? `: ${v}` : ''}`),
      );
    }
    if (records.length > L.records)
      details.push(
        `  - … ${records.length - L.records} more records on this page`,
      );

    const desc = (a: Edge, b: Edge) =>
      a.from < b.from ? 1 : a.from > b.from ? -1 : 0;
    const connections = [
      ...edges
        .filter((e) => e.from === start && pageOf(e.to) !== start)
        .map((e) => ({ e, arrow: '→', other: e.to })),
      ...edges
        .filter((e) => e.to === start && pageOf(e.from) !== start)
        .sort(desc)
        .map((e) => ({ e, arrow: '←', other: e.from })),
    ];
    for (const c of connections.slice(0, L.connections)) {
      details.push(
        line(
          '  - ',
          `${named(c.e.relation)} ${c.arrow} ${end(c.other, start)}`,
        ),
      );
      if (nodes[c.other]?.record) continue;
      // Not the page's own records, and not the start page: those are on the lines above.
      const away = (a: string) => pageOf(a) !== start && pageOf(a) !== c.other;
      const also = [
        ...edges
          .filter((e) => e.from === c.other && away(e.to))
          .map((e) => `${named(e.relation)} → ${at(e.to)}`),
        ...edges
          .filter((e) => e.to === c.other && away(e.from))
          .map((e) => `${named(e.relation)} ← ${at(e.from)}`),
      ];
      if (also.length === 0) continue;
      const more = also.length - L.also;
      details.push(
        line(
          '    - ',
          `also: ${also.slice(0, L.also).join('; ')}${more > 0 ? `; … ${more} more` : ''}`,
        ),
      );
    }
    if (connections.length > L.connections)
      details.push(
        line(
          '  - ',
          `… ${connections.length - L.connections} more connections: search the front matter under \`${P}wiki/\` for ${named(start)}`,
        ),
      );
  }

  const blocks: string[] = [];
  if (o.modules) blocks.push(INTRO(P));
  if (groups.length > 0)
    blocks.push(`${LIST_HEAD}\n\n${fit(groups, L.lines).join('\n')}`);
  return {
    text: blocks.length ? `${blocks.join('\n\n')}\n` : '',
    pages: groups.length,
  };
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

/** What an agent gets of the brain for its work. */
export type Related = {
  /** The pages closest to the work and what is connected to them. */
  text: string;
  /** How many starting pages `text` lists. */
  pages: number;
  /** The ways of working that fit (`waysText`), '' when none does. */
  ways: string;
  given: GivenWay[];
  /** The ways of each moment of the work, for the files beside a brief; none for a bot that only reads. */
  moments: MomentWays[];
};

export const NOTHING_RELATED: Related = {
  text: '',
  pages: 0,
  ways: '',
  given: [],
  moments: [],
};

/** What the brain has for work described by `texts`; never throws. */
export async function relatedFor(
  brainDir: string,
  texts: string[],
  prefix: string,
  /** `bot`: the text is for a bot (`waysText`). `dirs`: the work's checkouts, for the examples of ways and the rules made from them. `without`: pages that are not listed, nor named as connected. */
  o: {
    bot?: boolean;
    builds?: boolean;
    dirs?: readonly string[];
    without?: readonly string[];
  } = {},
): Promise<Related> {
  try {
    const [pages, allWays, loaded] = await Promise.all([
      readPages(brainDir),
      // Where a way was seen plays no part in which are given.
      readWays(brainDir, undefined, { seen: false }),
      // A module that cannot be read counts as no modules and no connections.
      loadOntology(brainDir).catch(() => null),
    ]);
    let modules = false;
    let nodes: Nodes = {};
    let edges: Edges = [];
    try {
      modules = loaded !== null && loaded.ontology.modules.length > 0;
      if (loaded && modules) {
        const check = validateOntology(loaded.ontology, loaded.problems, pages);
        nodes = check.nodes;
        edges = check.edges;
      }
    } catch {
      // As one that cannot be read.
    }
    // Ways are given apart: they take no place among the pages closest to the work, nor stand there as connected to
    // one, for a way that was removed is never told.
    const isOut = (page: string) => o.without?.includes(page) === true;
    const known = pages.filter((p) => !isWayPage(p) && !isOut(p.path));
    const own = new Set(known.map((p) => p.path));
    const ofWay = (address: string) => {
      const page = address.split('#')[0];
      return isOut(page) || (isWayPath(page) && !own.has(page));
    };
    edges = edges.filter((e) => !ofWay(e.from) && !ofWay(e.to));
    const starts = relevantPages(rankDocs(known), rankWords(texts));
    const dirs = o.bot ? [] : (o.dirs ?? []);
    const ruled = await ruledBy(dirs, allWays);
    const examples = async (of: GivenWay[]) =>
      (await withExamples(of, allWays, dirs)).map((w) => {
        const rule = ruled.get(w.page);
        return rule && !rule.file.includes('`') ? { ...w, rule } : w;
      });
    const given = await examples(waysFor(allWays, texts, o));
    return {
      ...build({ modules, nodes, edges, pages: known, starts, prefix }),
      ways: waysText(given, o),
      given,
      moments: o.bot
        ? []
        : await Promise.all(
            waysByMoment(allWays, texts, given, o).map(async (m) => ({
              ...m,
              ways: await examples(m.ways),
            })),
          ),
    };
  } catch (e) {
    console.error('[brain] related pages not made', e);
    return NOTHING_RELATED;
  }
}
