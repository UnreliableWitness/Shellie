import {
  componentId,
  type SystemComponent,
  type SystemFlow,
  type SystemMap,
} from '../../shared/systemMap';
import { citedSources } from './check';
import { pageSummary, pageTitle } from './indexPage';
import type { WikiPage } from './pages';

/** The environments people name most, in the order they think of them; others follow by name. */
const ENV_ORDER = [
  'dev',
  'development',
  'test',
  'tst',
  'qa',
  'uat',
  'acceptance',
  'acc',
  'staging',
  'stage',
  'preprod',
  'production',
  'prod',
  'prd',
];
const envRank = (e: string) => {
  const i = ENV_ORDER.indexOf(e);
  return i < 0 ? ENV_ORDER.length : i;
};

const isComponent = (p: WikiPage) =>
  /^wiki\/component-[^/]+\.md$/i.test(p.path);

/**
 * The brain's system map, from its `component-*` pages: a page that says something of the system (a kind, a
 * parent, a flow, an environment), or that such a page belongs or sends to, is a part, nested by `part_of`, joined
 * by `flows`. The other component pages (a feature, a requirement, a design) are only counted: a brain's
 * components are often what is built, not what runs. What a header says that cannot hold (a parent or a flow's end that is no
 * page, a loop of parents, a field that could not be read) is a problem on that component and is left out of the
 * map: nothing here throws or loops on what an agent wrote.
 */
export function assembleSystemMap(pages: WikiPage[]): SystemMap {
  const byId = new Map<string, SystemComponent>();
  const system = new Map<string, NonNullable<WikiPage['system']>>();
  const found = new Map<string, WikiPage>();
  for (const p of pages) {
    if (!isComponent(p)) continue;
    const id = componentId(p.path);
    if (found.has(id)) continue;
    found.set(id, p);
    if (p.system) system.set(id, p.system);
  }
  // On the map: a page that says something of the system, and a page such a one belongs to or sends to.
  const on = new Set(system.keys());
  for (const s of system.values()) {
    if (s.partOf && found.has(s.partOf)) on.add(s.partOf);
    for (const f of s.flows) if (found.has(f.to)) on.add(f.to);
  }
  for (const [id, p] of found) {
    if (!on.has(id)) continue;
    byId.set(id, {
      id,
      page: p.path,
      title: pageTitle(p),
      summary: p.summary || p.firstLine ? pageSummary(p) : '',
      kind: p.system?.kind ?? null,
      known: p.system?.known ?? 'read',
      parent: null,
      children: [],
      depth: 0,
      // The brain's own sources, then the repository files the map pass read it from (`repo:…`, text, not a link).
      sources: [
        ...citedSources(p),
        ...(p.sources ?? []).filter((x) => x.startsWith('repo:')),
      ],
      environments: p.system?.environments ?? {},
      problems: [],
    });
  }

  // Parents: one that is a page and, followed upwards, never comes back.
  const wanted = new Map<string, string>();
  for (const [id, s] of system) if (s.partOf) wanted.set(id, s.partOf);
  for (const [id, to] of wanted) {
    const c = byId.get(id)!;
    if (to === id) c.problems.push('is part of itself');
    else if (!byId.has(to))
      c.problems.push(`is part of a page that is not there: ${to}`);
    else {
      let at: string | undefined = to;
      const seen = new Set([id]);
      while (at && !seen.has(at)) {
        seen.add(at);
        at = wanted.get(at);
      }
      if (at === id) c.problems.push('is part of something that is part of it');
      else c.parent = to;
    }
  }

  const byTitle = (a: SystemComponent, b: SystemComponent) =>
    a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }) ||
    (a.id < b.id ? -1 : 1);
  const components = [...byId.values()].sort(byTitle);
  for (const c of components)
    if (c.parent) byId.get(c.parent)!.children.push(c.id);
  const roots = components.filter((c) => !c.parent).map((c) => c.id);
  // Depth from the top down: no loop is left, so every component is reached once.
  const queue = [...roots];
  for (let i = 0; i < queue.length; i++) {
    const c = byId.get(queue[i])!;
    for (const child of c.children) {
      byId.get(child)!.depth = c.depth + 1;
      queue.push(child);
    }
  }

  const flows: SystemFlow[] = [];
  const envs = new Set<string>();
  for (const c of components) {
    const s = system.get(c.id);
    for (const e of Object.keys(c.environments)) envs.add(e);
    if (!s) continue;
    s.flows.forEach((f, i) => {
      if (f.to === c.id) c.problems.push('sends to itself');
      else if (!byId.has(f.to))
        c.problems.push(`sends to a page that is not there: ${f.to}`);
      else flows.push({ ...f, id: `${c.id}>${f.to}#${i}`, from: c.id });
    });
    for (const field of s.unread)
      c.problems.push(`could not read its ${field.replace('_', ' ')}`);
  }

  return {
    components,
    others: found.size - on.size,
    flows,
    environments: [...envs].sort(
      (a, b) => envRank(a) - envRank(b) || (a < b ? -1 : 1),
    ),
    roots,
  };
}
