import path from 'node:path';
import { stringify } from 'yaml';
import {
  OntologyProposalSchema,
  OntologyRecordSchema,
  type OntologyModule,
  type OntologyProposal,
  type OntologyRecord,
} from '../../../shared/brainOntology';
import { readJson, writeJsonAtomic } from '../../fsRetry';

export const PROPOSAL_FILE = 'brain/ontology-proposal.json';
export const RECORD_FILE = 'brain/ontology.json';

export const EMPTY_RECORD: OntologyRecord = {
  format: 1,
  lastProposalAt: null,
  pagesAtLastProposal: 0,
  dismissedAt: null,
  offered: [],
  unsure: [],
};

/** What a person chose for a candidate on the review: `same` means it is an existing type under another name. */
export type Decision = 'keep' | 'drop' | 'same';

/** The waiting proposal, or null when there is none or the file is not a valid proposal. */
export async function readProposal(
  dir: string,
): Promise<OntologyProposal | null> {
  const r = OntologyProposalSchema.safeParse(
    await readJson(path.join(dir, PROPOSAL_FILE)).catch(() => null),
  );
  return r.success ? r.data : null;
}

/** Shellie's record of proposals; a missing or unreadable file reads as nothing proposed yet. */
export async function readRecord(dir: string): Promise<OntologyRecord> {
  const r = OntologyRecordSchema.safeParse(
    await readJson(path.join(dir, RECORD_FILE)).catch(() => null),
  );
  return r.success ? r.data : EMPTY_RECORD;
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

const WORDS = ['page', 'record', 'any', 'text'];

/**
 * The module an accepted proposal makes: the kept candidates become types and, with `existing`, join its types,
 * relations and questions, which stay as they are (a name the module already has is not overwritten).
 * A candidate not decided is dropped. A relation is kept when every type it names is a kept candidate, a type of
 * `existing` or one in `known` (the types of the brain's other modules); one naming a dropped or `same` candidate
 * goes. A question is kept when its rule's type is kept or existing.
 */
export function moduleFromProposal(
  p: OntologyProposal,
  decisions: Record<string, Decision>,
  name: string,
  existing: OntologyModule | null,
  known: ReadonlySet<string> = new Set(),
): OntologyModule {
  const candidates = new Set(p.candidates.map((c) => c.name));
  const taken = new Set(Object.keys(existing?.types ?? {}));
  const kept = new Set(
    p.candidates
      .filter((c) => decisions[c.name] === 'keep' && !taken.has(c.name))
      .map((c) => c.name),
  );
  const usable = (type: string) =>
    candidates.has(type)
      ? kept.has(type) || taken.has(type)
      : taken.has(type) || known.has(type) || WORDS.includes(type);

  const relations: OntologyModule['relations'] = {
    ...existing?.relations,
  };
  for (const r of p.relations) {
    if (Object.hasOwn(relations, r.name)) continue;
    const to = r.to === 'text' ? [] : r.to;
    if (![...r.from, ...to].every(usable)) continue;
    relations[r.name] = {
      from: r.from,
      to: r.to,
      ...(r.cardinality ? { cardinality: r.cardinality } : {}),
    };
  }

  const types: OntologyModule['types'] = { ...existing?.types };
  for (const c of p.candidates) {
    if (!kept.has(c.name)) continue;
    const inTypes = c.in?.filter(usable);
    const incoming = c.incoming?.filter((r) => Object.hasOwn(relations, r));
    const required = c.required?.filter(
      (r) => Object.hasOwn(c.fields ?? {}, r) || Object.hasOwn(relations, r),
    );
    types[c.name] = {
      kind: c.kind,
      description: c.description,
      ...(c.icon ? { icon: c.icon } : {}),
      ...(c.list ? { list: c.list } : {}),
      ...(inTypes?.length ? { in: inTypes } : {}),
      ...(c.fields ? { fields: c.fields } : {}),
      ...(required?.length ? { required } : {}),
      ...(incoming?.length ? { incoming } : {}),
    };
  }

  const questions = [
    ...(existing?.questions ?? []),
    ...p.questions.flatMap((q) =>
      q.rule && (kept.has(q.rule.type) || taken.has(q.rule.type))
        ? [{ text: q.text, rule: q.rule }]
        : [],
    ),
  ];

  return {
    module: existing?.module ?? name,
    version: existing ? existing.version + 1 : 1,
    types,
    relations,
    ...(questions.length ? { questions } : {}),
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
  if (m.questions?.length) doc.questions = m.questions;
  return stringify(doc, { lineWidth: 0 });
}
