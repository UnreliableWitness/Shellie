import { createHash } from 'node:crypto';
import path from 'node:path';
import { stringify } from 'yaml';
import {
  OntologyProposalSchema,
  OntologyRecordSchema,
  OWNED_KEYS,
  RELATION_WORDS,
  type OntologyModule,
  type OntologyProposal,
  type OntologyRecord,
} from '../../../shared/brainOntology';
import { readJson, readTextIfExists, writeJsonAtomic } from '../../fsRetry';

export const PROPOSAL_FILE = 'brain/ontology-proposal.json';
export const RECORD_FILE = 'brain/ontology.json';

export const EMPTY_RECORD: OntologyRecord = {
  format: 1,
  lastProposalAt: null,
  pagesAtLastProposal: 0,
  dismissedAt: null,
  offered: [],
  unsure: [],
  backfill: false,
  failed: [],
  failedAt: null,
  acceptedAt: null,
  proposeFailures: 0,
};

/** What a person chose for a candidate on the review: `same` means it is an existing type under another name. */
export type Decision = 'keep' | 'drop' | 'same';

export type ProposalRead =
  | { status: 'none' }
  | { status: 'ok'; proposal: OntologyProposal; id: string }
  | { status: 'invalid'; detail: string };

/**
 * A proposal's id: a hash of the file's text. The agent writes its `at`, which a new proposal may repeat; the id
 * changes with any change to the file.
 */
export const proposalId = (text: string) =>
  createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);

/** What a person reads about a proposal file that is there but cannot be used. */
export const PROPOSAL_UNREADABLE =
  'The proposal Shellie wrote cannot be read. Propose again.';

/** The waiting proposal: none, a valid one, or a file that is there but not usable (with one plain sentence). */
export async function readProposal(dir: string): Promise<ProposalRead> {
  const file = path.join(dir, PROPOSAL_FILE);
  const text = await readTextIfExists(file).catch(() => null);
  if (text === null) return { status: 'none' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { status: 'invalid', detail: PROPOSAL_UNREADABLE };
  }
  const r = OntologyProposalSchema.safeParse(raw);
  if (r.success)
    return { status: 'ok', proposal: r.data, id: proposalId(text) };
  // Why, for whoever looks into it; the person reads one plain sentence.
  console.warn(
    '[brain] ontology proposal unreadable at',
    r.error.issues[0]?.path.join('.') ?? '',
  );
  return { status: 'invalid', detail: PROPOSAL_UNREADABLE };
}

/** Shellie's record of proposals; a missing or unreadable file reads as nothing proposed yet. */
export async function readRecord(dir: string): Promise<OntologyRecord> {
  const r = OntologyRecordSchema.safeParse(
    await readJson(path.join(dir, RECORD_FILE)).catch(() => null),
  );
  return r.success ? r.data : EMPTY_RECORD;
}

const later = (a: string | null, b: string | null): string | null =>
  a === null ? b : b === null ? a : Date.parse(b) > Date.parse(a) ? b : a;

/**
 * A shared brain's merge of two records. When both sides started their lists at the same accept (`acceptedAt`):
 * offered, unsure (by page, an entry with a reason first) and failed are unions and the back-fill runs when either
 * side runs it. When not, those four come from the side with the later `acceptedAt` (null is the earliest): an older
 * module's offered pages would keep the newer one's kinds from them. Each time is the later one, and the page count
 * comes with the later proposal; the count of failed proposals is the larger. A side that does not parse loses to one that does; null when neither does.
 */
export function mergeRecord(
  ours: unknown,
  theirs: unknown,
): OntologyRecord | null {
  const o = OntologyRecordSchema.safeParse(ours);
  const t = OntologyRecordSchema.safeParse(theirs);
  if (!o.success || !t.success)
    return o.success ? o.data : t.success ? t.data : null;
  const a = o.data;
  const b = t.data;
  const unsure = new Map<string, OntologyRecord['unsure'][number]>();
  for (const u of [...a.unsure, ...b.unsure]) {
    const had = unsure.get(u.page);
    if (!had || (!had.reason && u.reason)) unsure.set(u.page, u);
  }
  const lastProposalAt = later(a.lastProposalAt, b.lastProposalAt);
  const acceptedAt = later(a.acceptedAt, b.acceptedAt);
  const newer =
    a.acceptedAt === b.acceptedAt ? null : acceptedAt === a.acceptedAt ? a : b;
  return {
    format: 1,
    lastProposalAt,
    pagesAtLastProposal:
      lastProposalAt === b.lastProposalAt && b.lastProposalAt !== null
        ? b.pagesAtLastProposal
        : a.pagesAtLastProposal,
    dismissedAt: later(a.dismissedAt, b.dismissedAt),
    offered: newer ? newer.offered : [...new Set([...a.offered, ...b.offered])],
    unsure: newer ? newer.unsure : [...unsure.values()],
    backfill: newer ? newer.backfill : a.backfill || b.backfill,
    failed: newer ? newer.failed : [...new Set([...a.failed, ...b.failed])],
    failedAt: later(a.failedAt, b.failedAt),
    acceptedAt,
    proposeFailures: Math.max(a.proposeFailures, b.proposeFailures),
  };
}

export async function writeRecord(
  dir: string,
  record: OntologyRecord,
): Promise<void> {
  await writeJsonAtomic(
    path.join(dir, RECORD_FILE),
    OntologyRecordSchema.parse(record),
  );
}

/** The names every other module of the brain defines (core included): a module of this brain never defines them again. */
export type KnownNames = {
  types: ReadonlySet<string>;
  relations: ReadonlySet<string>;
};
export type Skipped = { name: string; reason: string };

type Candidate = OntologyProposal['candidates'][number];

/**
 * The module an accepted proposal makes: the kept candidates become types and, with `existing`, join its types,
 * relations and questions, which stay as they are. Whatever would make the module invalid for the loader is left
 * out and named in `skipped` with the reason: a name another module or this one already defines, a duplicate name,
 * a record without a usable list, a type only allowed on kinds that were dropped, a relation naming a kind that is
 * not kept. A candidate not decided is dropped. An `in` list is never widened.
 */
export function moduleFromProposal(
  p: OntologyProposal,
  decisions: Record<string, Decision>,
  name: string,
  existing: OntologyModule | null,
  known: KnownNames,
): { module: OntologyModule; skipped: Skipped[] } {
  const skipped: Skipped[] = [];
  const skip = (n: string, reason: string) => skipped.push({ name: n, reason });
  const own = (o: object | undefined, key: string) =>
    o !== undefined && Object.hasOwn(o, key);
  const owned: readonly string[] = OWNED_KEYS;

  // Candidates that can be types at all.
  const seen = new Set<string>();
  const eligible = new Map<string, Candidate>();
  for (const c of p.candidates) {
    if (seen.has(c.name)) {
      skip(c.name, 'Another candidate of the proposal has the same name.');
      continue;
    }
    seen.add(c.name);
    if (decisions[c.name] !== 'keep') continue;
    if (c.name.trim() === '') skip(c.name, 'It has no name.');
    else if (known.types.has(c.name) || own(existing?.types, c.name))
      skip(c.name, 'A kind of that name is already there.');
    else if (c.kind === 'record' && (!c.list || owned.includes(c.list)))
      skip(
        c.name,
        c.list
          ? `Its list of items is called "${c.list}", a name Shellie keeps for itself.`
          : 'A kind of fact needs a name for its list of items.',
      );
    else eligible.set(c.name, c);
  }

  const usableType = (t: string) =>
    eligible.has(t) ||
    own(existing?.types, t) ||
    known.types.has(t) ||
    RELATION_WORDS.has(t);

  // A type only allowed on kinds that were all dropped goes too, and that can take others with it.
  for (let changed = true; changed;) {
    changed = false;
    for (const [n, c] of eligible) {
      if (c.kind === 'record' && c.in?.length && !c.in.some(usableType)) {
        skip(n, 'It is only allowed on kinds that were dropped.');
        eligible.delete(n);
        changed = true;
      }
    }
  }

  const relations = new Map(Object.entries(existing?.relations ?? {}));
  const seenRelations = new Set<string>();
  for (const r of p.relations) {
    if (seenRelations.has(r.name)) {
      skip(r.name, 'Another relation of the proposal has the same name.');
      continue;
    }
    seenRelations.add(r.name);
    if (
      known.relations.has(r.name) ||
      relations.has(r.name) ||
      owned.includes(r.name) ||
      r.name.trim() === ''
    ) {
      skip(r.name, 'A relation of that name is already there.');
      continue;
    }
    const to = r.to === 'text' ? ['text'] : r.to;
    if (r.from.length === 0 || to.length === 0) {
      skip(r.name, 'It names no kind at one end.');
      continue;
    }
    // `["text"]` is how an agent writes the word: in a module a list names types, so it becomes `to: text`.
    const toText = to.includes('text');
    if (toText && to.length > 1) {
      skip(r.name, 'It points at a free value and at kinds at once.');
      continue;
    }
    if (![...r.from, ...to].every(usableType)) {
      skip(r.name, 'It names a kind that is not kept.');
      continue;
    }
    relations.set(r.name, {
      from: r.from,
      to: toText ? 'text' : to,
      ...(r.cardinality ? { cardinality: r.cardinality } : {}),
    });
  }
  const isRelation = (n: string) => relations.has(n) || known.relations.has(n);

  const types = new Map(Object.entries(existing?.types ?? {}));
  for (const [n, c] of eligible) {
    const fields = Object.entries(c.fields ?? {}).filter(
      ([f]) => !owned.includes(f),
    );
    // `list` and `in` belong to records: a page type never carries them (the loader checks any list's key).
    const isRecord = c.kind === 'record';
    const inTypes = isRecord ? c.in?.filter(usableType) : undefined;
    const required = c.required?.filter(
      (r) => fields.some(([f]) => f === r) || isRelation(r),
    );
    const incoming = c.incoming?.filter(isRelation);
    types.set(n, {
      kind: c.kind,
      description: c.description,
      ...(c.icon ? { icon: c.icon } : {}),
      ...(isRecord && c.list ? { list: c.list } : {}),
      ...(inTypes?.length ? { in: inTypes } : {}),
      ...(fields.length ? { fields: Object.fromEntries(fields) } : {}),
      ...(required?.length ? { required } : {}),
      ...(incoming?.length ? { incoming } : {}),
    });
  }

  const questions = [...(existing?.questions ?? [])];
  for (const q of p.questions) {
    const rule = q.rule;
    if (!rule) continue;
    const type = types.get(rule.type);
    const typeOk = type !== undefined || known.types.has(rule.type);
    const target = 'missing' in rule ? rule.missing : rule.incoming;
    const targetOk =
      'missing' in rule
        ? isRelation(target) || own(type?.fields, target)
        : isRelation(target);
    if (typeOk && targetOk) questions.push({ text: q.text, rule });
    else skip(q.text, 'Its rule names something this ontology does not have.');
  }

  return {
    module: {
      module: existing?.module ?? name,
      version: existing ? existing.version + 1 : 1,
      types: Object.fromEntries(types),
      relations: Object.fromEntries(relations),
      ...(existing?.extend ? { extend: existing.extend } : {}),
      ...(questions.length ? { questions } : {}),
    },
    skipped,
  };
}

/** A module as `ontology/<name>.yaml` text: stable, with keys in the order a person reads them. */
export function moduleYaml(m: OntologyModule): string {
  const types = Object.fromEntries(
    Object.entries(m.types).map(([n, t]) => [
      n,
      {
        kind: t.kind,
        description: t.description,
        icon: t.icon,
        file: t.file,
        list: t.list,
        in: t.in,
        fields: t.fields,
        required: t.required,
        incoming: t.incoming,
      },
    ]),
  );
  const relations = Object.fromEntries(
    Object.entries(m.relations).map(([n, r]) => [
      n,
      { from: r.from, to: r.to, cardinality: r.cardinality },
    ]),
  );
  const doc: Record<string, unknown> = {
    module: m.module,
    version: m.version,
    types,
  };
  if (Object.keys(relations).length > 0) doc.relations = relations;
  if (m.extend && Object.keys(m.extend).length > 0)
    doc.extend = Object.fromEntries(
      Object.entries(m.extend).map(([n, e]) => [
        n,
        { fields: e.fields, required: e.required, incoming: e.incoming },
      ]),
    );
  if (m.questions?.length) doc.questions = m.questions;
  return stringify(doc, { lineWidth: 0 });
}
