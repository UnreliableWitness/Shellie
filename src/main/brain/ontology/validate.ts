import type { Ontology, OntologyRelation } from '../../../shared/brainOntology';
import type { WikiPage } from '../pages';
import { typeOfPage } from './modules';

export type OntologyIssue = {
  page: string;
  /** The record's `id`, else `<list>[<index>]`; null for the page itself. */
  record: string | null;
  detail: string;
  /** The field or relation the issue is about (`role`, `callsRepository`); absent for the page or module as a whole. */
  about?: string;
};

export type TypeCount = {
  type: string;
  count: number;
  pages: string[];
  /** Instances with at least one issue of their own. */
  missing: number;
  /** Page path -> the count and missing of this type on that page. */
  byPage: Record<string, { count: number; missing: number }>;
};

/** A page or a record, as the ontology addresses it. */
export type OntologyNode = {
  /** `wiki/x.md`, `wiki/x.md#id`, or `wiki/x.md#<list>[<index>]` for a record without an id. */
  address: string;
  /** The page it is (or is on). */
  page: string;
  type: string | null;
  record: boolean;
  /** The record's id, else `<list>[<index>]`; null for a page. */
  label: string | null;
  /** The front matter (page) or the list item (record). */
  data: Record<string, unknown>;
};

export type OntologyEdge = { relation: string; from: string; to: string };

export type OntologyCheck = {
  issues: OntologyIssue[];
  counts: Record<string, TypeCount>;
  /** Rule answers keyed by JSON.stringify(rule); `failing` holds instance addresses. */
  answers: Record<string, { total: number; failing: string[] }>;
  /** Type name -> distinct details of the issues on that type's instances, in the order found. */
  kindIssues: Record<string, string[]>;
  /** The type pairs a relation is used between, from values that passed the relation's own check. */
  used: { relation: string; from: string; to: string }[];
  /** Every page and record by address; for a repeated address the first one. */
  nodes: Record<string, OntologyNode>;
  /** The relations that resolved: the target exists, both ends are allowed. Once each. */
  edges: OntologyEdge[];
};

/** One thing the ontology can type: a page, or an item of a record list on a page. */
type Instance = {
  /** `wiki/x.md`, `wiki/x.md#id`, or `wiki/x.md#<list>[<index>]` for a record without an id. */
  address: string;
  page: WikiPage;
  isRecord: boolean;
  /** The type's name, or null for an untyped page. */
  type: string | null;
  /** The record's id, else `<list>[<index>]`; null for a page. */
  label: string | null;
  /** The front matter (page) or the list item (record). */
  data: Record<string, unknown>;
  bad: boolean;
};

type RecordList = {
  type: string;
  list: string;
  page: WikiPage;
  /** Items that are records (mappings), with their position in the list. */
  items: { index: number; item: Record<string, unknown> }[];
};

const isMapping = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const has = (obj: object, key: string): boolean => Object.hasOwn(obj, key);

/** A value that says something: not absent, not an empty text, not an empty list. */
function present(v: unknown): boolean {
  if (v === undefined || v === null) return false;
  if (typeof v === 'string') return v.trim() !== '';
  // One level only: a self-referencing anchor in the YAML makes a circular value.
  if (Array.isArray(v))
    return v.some(
      (x) =>
        x !== undefined &&
        x !== null &&
        (typeof x !== 'string' || x.trim() !== ''),
    );
  return true;
}

/** A front matter value by its own key, so a name such as `toString` is not found on the prototype. */
const get = (data: Record<string, unknown>, key: string): unknown =>
  has(data, key) ? data[key] : undefined;

/** A value for a message: the text itself, else its kind. */
const show = (v: unknown): string =>
  typeof v === 'string'
    ? JSON.stringify(v)
    : `a ${Array.isArray(v) ? 'list' : typeof v}`;

/** A relation's values as written (one text or a list of texts), or null when it is anything else. */
function relationValues(v: unknown): string[] | null {
  if (typeof v === 'string') return v.trim() === '' ? [] : [v.trim()];
  if (Array.isArray(v) && v.every((x) => typeof x === 'string'))
    return (v as string[]).map((x) => x.trim()).filter((x) => x !== '');
  return null;
}

/** Checks a brain's pages against its ontology. Pure: module problems are passed in and reported on their files. */
export function validateOntology(
  o: Ontology,
  problems: { file: string; detail: string }[],
  pages: WikiPage[],
): OntologyCheck {
  const issues: OntologyIssue[] = problems.map((p) => ({
    page: p.file,
    record: null,
    detail: p.detail,
  }));
  const instances: Instance[] = [];
  const byAddress = new Map<string, Instance>();
  const pageByPath = new Map<string, Instance>();
  const lists: RecordList[] = [];
  const kindIssues = new Map<string, string[]>();
  const used = new Map<string, OntologyCheck['used'][number]>();
  const nodes: Record<string, OntologyNode> = {};
  const edges = new Map<string, OntologyEdge>();
  const addNode = (inst: Instance) => {
    if (has(nodes, inst.address)) return;
    nodes[inst.address] = {
      address: inst.address,
      page: inst.page.path,
      type: inst.type,
      record: inst.isRecord,
      label: inst.label,
      data: inst.data,
    };
  };
  const recordTypes = Object.values(o.types).filter((t) => t.kind === 'record');

  const issue = (
    inst: Instance,
    page: string,
    detail: string,
    record: string | null = inst.label,
    about?: string,
  ) => {
    inst.bad = true;
    issues.push({ page, record, detail, ...(about ? { about } : {}) });
    if (inst.type !== null) {
      const list = kindIssues.get(inst.type) ?? [];
      if (!list.includes(detail)) list.push(detail);
      kindIssues.set(inst.type, list);
    }
  };

  // Pass 1: every instance and its address, so a relation can be resolved whatever the page order.
  for (const page of pages) {
    const data = page.data ?? {};
    let type = typeOfPage(o, page);
    if (page.type !== null && type === null) {
      issues.push({
        page: page.path,
        record: null,
        detail: `The type "${page.type}" is not declared by any module.`,
      });
    } else if (type !== null && o.types[type].kind !== 'page') {
      issues.push({
        page: page.path,
        record: null,
        detail: `The type "${type}" is a record type, not a page type.`,
      });
      type = null;
    }
    const inst: Instance = {
      address: page.path,
      page,
      isRecord: false,
      type,
      label: null,
      data,
      bad: false,
    };
    instances.push(inst);
    addNode(inst);
    byAddress.set(page.path, inst);
    pageByPath.set(page.path, inst);

    const ids = new Set<string>();
    for (const t of recordTypes) {
      const list = t.list as string;
      if (!has(data, list)) continue;
      const raw = data[list];
      const own: RecordList = { type: t.name, list, page, items: [] };
      lists.push(own);
      if (!Array.isArray(raw)) {
        issue(inst, page.path, `The list "${list}" is not a list of records.`);
        continue;
      }
      raw.forEach((item, index) => {
        if (!isMapping(item)) {
          issue(
            inst,
            page.path,
            `The entry of "${list}" is not a record.`,
            `${list}[${index}]`,
          );
          return;
        }
        own.items.push({ index, item });
        const position = `${list}[${index}]`;
        const idBad = has(item, 'id') && typeof item.id !== 'string';
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        const rec: Instance = {
          address: `${page.path}#${id || position}`,
          page,
          isRecord: true,
          type: t.name,
          label: id || position,
          data: item,
          bad: false,
        };
        instances.push(rec);
        addNode(rec);
        if (idBad)
          issue(
            rec,
            page.path,
            `The id of a record in "${list}" must be text.`,
          );
        if (id === '') return;
        if (ids.has(id)) {
          issue(
            rec,
            page.path,
            `The record id "${id}" is used more than once on this page.`,
          );
          return;
        }
        ids.add(id);
        byAddress.set(rec.address, rec);
      });
    }
  }

  const relationsOf = (data: Record<string, unknown>) =>
    Object.keys(data).filter((k) => has(o.relations, k));

  // Which instances each relation points at, from values that passed the relation's own check.
  const targeted = new Map<string, Set<string>>();

  const endpointAllows = (
    end: OntologyRelation['from'] | OntologyRelation['to'],
    inst: Instance,
  ): boolean => {
    if (end === 'any' || end === 'text') return true;
    if (end === 'page') return !inst.isRecord;
    if (end === 'record') return inst.isRecord;
    return inst.type !== null && end.includes(inst.type);
  };

  const describe = (inst: Instance): string =>
    inst.type !== null
      ? `of type "${inst.type}"`
      : inst.isRecord
        ? 'that is a record'
        : 'without a type';

  const checkRelation = (inst: Instance, name: string) => {
    const rel = o.relations[name];
    const where = inst.page.path;
    const raw = get(inst.data, name);
    const values = relationValues(raw);
    if (values === null) {
      issue(
        inst,
        where,
        `The relation "${name}" is not a text or a list of texts.`,
        inst.label,
        name,
      );
      return;
    }
    if (values.length === 0) return;
    const fromOk = endpointAllows(rel.from, inst);
    if (!fromOk)
      issue(
        inst,
        where,
        `The relation "${name}" cannot start from something ${describe(inst)}.`,
        inst.label,
        name,
      );
    if (rel.cardinality === 'one' && values.length > 1)
      issue(
        inst,
        where,
        `The relation "${name}" takes one value, not several.`,
        inst.label,
        name,
      );
    if (rel.to === 'text') return;
    for (const v of values) {
      const target = byAddress.get(v);
      if (!target) {
        issue(
          inst,
          where,
          `The relation "${name}" points at "${v}", which does not exist.`,
          inst.label,
          name,
        );
      } else if (endpointAllows(rel.to, target)) {
        if (fromOk) {
          let set = targeted.get(name);
          if (!set) targeted.set(name, (set = new Set()));
          set.add(target.address);
          const edge = {
            relation: name,
            from: inst.address,
            to: target.address,
          };
          edges.set(JSON.stringify(edge), edge);
          if (inst.type !== null && target.type !== null) {
            const key = JSON.stringify([name, inst.type, target.type]);
            if (!used.has(key))
              used.set(key, {
                relation: name,
                from: inst.type,
                to: target.type,
              });
          }
        }
      } else {
        issue(
          inst,
          where,
          `The relation "${name}" points at "${v}", which is ${describe(target)} and not allowed there.`,
          inst.label,
          name,
        );
      }
    }
  };

  // Pass 2: each instance against its type.
  const incomingFailing = (inst: Instance, relation: string): boolean =>
    !targeted.get(relation)?.has(inst.address);

  for (const inst of instances)
    for (const key of relationsOf(inst.data)) checkRelation(inst, key);

  for (const inst of instances) {
    const where = inst.page.path;
    if (inst.type === null) continue;
    const t = o.types[inst.type];
    for (const [field, spec] of Object.entries(t.fields ?? {})) {
      const value = get(inst.data, field);
      if (!present(value)) {
        if (spec.required)
          issue(
            inst,
            where,
            `The field "${field}" is required for "${t.name}" and missing.`,
            inst.label,
            field,
          );
        continue;
      }
      if (
        spec.values &&
        !(typeof value === 'string' && spec.values.includes(value))
      )
        issue(
          inst,
          where,
          `The field "${field}" is ${show(value)}, which is not one of ${spec.values.join(', ')}.`,
          inst.label,
          field,
        );
    }
    for (const name of t.required ?? []) {
      // An entry naming neither a field nor a relation is a problem on the module file, not here.
      if (!has(t.fields ?? {}, name) && !has(o.relations, name)) continue;
      if (t.fields && has(t.fields, name) && t.fields[name].required) continue;
      if (!present(get(inst.data, name)))
        issue(
          inst,
          where,
          `"${name}" is required for "${t.name}" and missing.`,
          inst.label,
          name,
        );
    }
    for (const name of t.incoming ?? []) {
      if (!has(o.relations, name)) continue;
      if (incomingFailing(inst, name))
        issue(
          inst,
          where,
          `Nothing points at it with "${name}", which "${t.name}" needs.`,
        );
    }
  }

  // Record lists on pages that may not carry them.
  for (const l of lists) {
    const t = o.types[l.type];
    if (!t.in) continue;
    const page = pageByPath.get(l.page.path) as Instance;
    if (page.type === null || !t.in.includes(page.type))
      issue(
        page,
        l.page.path,
        `The list "${l.list}" (${t.name}) is not allowed on a page ${describe(page)}.`,
      );
  }

  // Counts.
  const counts: Record<string, TypeCount> = {};
  for (const t of Object.values(o.types))
    counts[t.name] = {
      type: t.name,
      count: 0,
      pages: [],
      missing: 0,
      byPage: {},
    };
  for (const inst of instances) {
    if (inst.type === null) continue;
    const c = counts[inst.type];
    const path = inst.page.path;
    c.count++;
    if (inst.bad) c.missing++;
    const bp = (c.byPage[path] ??= { count: 0, missing: 0 });
    if (bp.count === 0) c.pages.push(path);
    bp.count++;
    if (inst.bad) bp.missing++;
  }

  // Answers to the modules' questions.
  const answers: OntologyCheck['answers'] = {};
  for (const q of o.questions) {
    const key = JSON.stringify(q.rule);
    if (has(answers, key)) continue;
    const of = instances.filter((i) => i.type === q.rule.type);
    const failing = of.filter((i) =>
      'missing' in q.rule
        ? !present(get(i.data, q.rule.missing))
        : incomingFailing(i, q.rule.incoming),
    );
    answers[key] = { total: of.length, failing: failing.map((i) => i.address) };
  }

  return {
    issues,
    counts,
    answers,
    kindIssues: Object.fromEntries(kindIssues),
    used: [...used.values()],
    nodes,
    edges: [...edges.values()],
  };
}
