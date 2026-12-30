import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import { readTextIfExists } from '../../fsRetry';
import type { GitClient } from '../../services/GitClient';
import {
  ModuleSchema,
  OWNED_KEYS,
  RELATION_WORDS,
  SHELLIE_MODULES,
  isShellieModule,
  type Ontology,
  type OntologyModule,
} from '../../../shared/brainOntology';

import { escapeRegExp } from '../../../shared/text';

export type OntologyProblem = { file: string; detail: string };

/** A `file` pattern on the page's path under `wiki/` without `.md`; `*` is any run without `/`. */
export function filePattern(pattern: string): (wikiRel: string) => boolean {
  const source = pattern
    .split('*')
    .map((part) => escapeRegExp(part))
    .join('[^/]*');
  const re = new RegExp(`^${source}$`);
  return (wikiRel) => re.test(wikiRel);
}

/** The type a page has: its `type:` when that names a type, else the type with the longest matching `file` pattern. */
export function typeOfPage(
  o: Ontology,
  page: { path: string; type: string | null },
): string | null {
  if (page.type !== null)
    return Object.hasOwn(o.types, page.type) ? page.type : null;
  const rel = page.path.replace(/^wiki\//, '').replace(/\.md$/, '');
  let best: { name: string; length: number } | null = null;
  for (const t of Object.values(o.types)) {
    if (t.kind !== 'page' || t.file === undefined) continue;
    if (!filePattern(t.file)(rel)) continue;
    if (best === null || t.file.length > best.length)
      best = { name: t.name, length: t.file.length };
  }
  return best?.name ?? null;
}

export async function ontologyFiles(brainDir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(path.join(brainDir, 'ontology'), {
      withFileTypes: true,
    });
    return entries
      .filter((e) => e.isFile() && e.name.endsWith('.yaml'))
      .map((e) => e.name)
      .sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

export async function readModule(
  brainDir: string,
  file: string,
): Promise<{ module: OntologyModule } | { problem: string }> {
  const text = await readTextIfExists(path.join(brainDir, file));
  if (text === null) return { problem: 'The file could not be read.' };
  let raw: unknown;
  try {
    raw = parse(text);
  } catch {
    return { problem: 'The file is not valid YAML.' };
  }
  const parsed = ModuleSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue.path.length > 0 ? ` at ${issue.path.join('.')}` : '';
    const keys =
      issue.code === 'unrecognized_keys'
        ? `, it does not know ${issue.keys.map((k) => `"${k}"`).join(', ')}`
        : '';
    return { problem: `The module has the wrong shape${where}${keys}.` };
  }
  return { module: parsed.data };
}

/** Reads every `ontology/*.yaml` of a brain into one ontology; what does not fit is a problem, not an exception. */
export async function loadOntology(
  brainDir: string,
): Promise<{ ontology: Ontology; problems: OntologyProblem[] }> {
  const problems: OntologyProblem[] = [];
  const modules: { file: string; module: OntologyModule }[] = [];
  for (const name of await ontologyFiles(brainDir)) {
    const file = `ontology/${name}`;
    const read = await readModule(brainDir, file);
    if ('problem' in read) problems.push({ file, detail: read.problem });
    else modules.push({ file, module: read.module });
  }
  return buildOntology(modules, problems);
}

/** Where a module file is read: Shellie's modules first, in `SHELLIE_MODULES` order, then the brain's own as given. */
const readRank = (file: string): number => {
  const i = (SHELLIE_MODULES as readonly string[]).indexOf(
    file.slice('ontology/'.length, -'.yaml'.length),
  );
  return i === -1 ? SHELLIE_MODULES.length : i;
};

/** A name the brain's module defines again: Shellie's own names say so, any other is defined in the earlier module. */
const definedTwice = (
  what: 'kind' | 'relation',
  name: string,
  earlier: string,
  module: string,
): string =>
  isShellieModule(earlier) && !isShellieModule(module)
    ? `"${name}" is one of Shellie's own ${what}s. Give yours another name.`
    : `The ${what === 'kind' ? 'type' : 'relation'} "${name}" is already defined in ${earlier}.`;

/** Refused when a module file has a change not committed: the next commit would take it in as its own. */
export async function refuseEdited(
  git: Pick<GitClient, 'run'>,
  dir: string,
  file: string,
): Promise<void> {
  const edited = await git.run(dir, [
    '--literal-pathspecs',
    'status',
    '--porcelain',
    '--',
    file,
  ]);
  if (edited.trim())
    throw new Error(
      `${file} has a change that is not committed; keep or undo it first.`,
    );
}

/**
 * The first problem the brain's modules have now and had not in `before`, in any module (another may name a type a
 * new text defines): one that was there already is the person's to fix.
 */
export async function newProblem(
  before: OntologyProblem[],
  dir: string,
): Promise<OntologyProblem | undefined> {
  const key = (p: OntologyProblem) => `${p.file}\n${p.detail}`;
  const known = new Set(before.map(key));
  return (await loadOntology(dir)).problems.find((p) => !known.has(key(p)));
}

/**
 * Modules, already read, as one ontology: a name is defined once, and every name a module uses must exist. Shellie's
 * modules are read first, so a name the brain's own module defines again is a problem of the brain's module and
 * Shellie's definition is used. `problems` are those found while reading; the ones found here are added after them.
 * A draft of a module is judged with this, without being written.
 */
export function buildOntology(
  given: { file: string; module: OntologyModule }[],
  problems: OntologyProblem[] = [],
): { ontology: Ontology; problems: OntologyProblem[] } {
  const modules = [...given].sort(
    (a, b) => readRank(a.file) - readRank(b.file),
  );
  const ontology: Ontology = {
    modules: [],
    types: {},
    relations: {},
    questions: [],
  };
  const refs: { file: string; names: string[]; what: string }[] = [];

  for (const { file, module: m } of modules) {
    const problem = (detail: string) => problems.push({ file, detail });
    const name = file.slice('ontology/'.length);
    const stem = name.slice(0, -'.yaml'.length);
    if (m.module !== stem) {
      problem(`The module is called "${m.module}" but its file is "${stem}".`);
      continue;
    }
    ontology.modules.push({ name: m.module, version: m.version, file });

    for (const [tName, t] of Object.entries(m.types)) {
      if (Object.hasOwn(ontology.types, tName)) {
        problem(
          definedTwice('kind', tName, ontology.types[tName].module, m.module),
        );
        continue;
      }
      if (t.kind === 'record' && t.list === undefined) {
        problem(`The record type "${tName}" has no list.`);
        continue;
      }
      if (
        t.list !== undefined &&
        (OWNED_KEYS as readonly string[]).includes(t.list)
      ) {
        problem(`The list "${t.list}" of "${tName}" is a key Shellie owns.`);
        continue;
      }
      ontology.types[tName] = { ...t, name: tName, module: m.module };
      if (t.in) refs.push({ file, names: t.in, what: `"in" of "${tName}"` });
    }
    for (const [rName, r] of Object.entries(m.relations)) {
      if (Object.hasOwn(ontology.relations, rName)) {
        problem(
          definedTwice(
            'relation',
            rName,
            ontology.relations[rName].module,
            m.module,
          ),
        );
        continue;
      }
      // `to: [text]` is the word written as a list, as a person or an agent may: it means `to: text`.
      const toText = Array.isArray(r.to) && r.to.includes('text');
      if (toText && r.to.length > 1) {
        problem(
          `The relation "${rName}" mixes text with kinds; use one or the other.`,
        );
        continue;
      }
      ontology.relations[rName] = {
        ...r,
        ...(toText ? { to: 'text' as const } : {}),
        name: rName,
        module: m.module,
      };
      for (const end of [r.from, toText ? 'text' : r.to])
        if (Array.isArray(end))
          refs.push({ file, names: end, what: `relation "${rName}"` });
    }
    for (const q of m.questions ?? [])
      ontology.questions.push({ ...q, module: m.module });
  }

  // Modules may use each other's types, so unknown names are judged once every module is in.
  for (const ref of refs)
    for (const n of ref.names)
      if (!Object.hasOwn(ontology.types, n) && !RELATION_WORDS.has(n))
        problems.push({
          file: ref.file,
          detail: `The ${ref.what} names the unknown type "${n}".`,
        });
  // `required` and `incoming` name fields and relations; one that is neither can never be checked.
  for (const t of Object.values(ontology.types)) {
    const file = `ontology/${t.module}.yaml`;
    const isRelation = (n: string) => Object.hasOwn(ontology.relations, n);
    for (const n of t.required ?? [])
      if (!isRelation(n) && !Object.hasOwn(t.fields ?? {}, n))
        problems.push({
          file,
          detail: `The "required" of "${t.name}" names "${n}", which is neither a field of it nor a relation.`,
        });
    for (const n of t.incoming ?? [])
      if (!isRelation(n))
        problems.push({
          file,
          detail: `The "incoming" of "${t.name}" names "${n}", which is not a relation.`,
        });
  }
  // What a module adds to a kind of another one, once every kind and relation is in. Only additions: what cannot be
  // added is a problem of the adding file, and the kind keeps what it had.
  for (const { file, module: m } of modules) {
    if (!ontology.modules.some((x) => x.file === file)) continue;
    const problem = (detail: string) => problems.push({ file, detail });
    const isRelation = (n: string) => Object.hasOwn(ontology.relations, n);
    for (const [tName, e] of Object.entries(m.extend ?? {})) {
      const t = Object.hasOwn(ontology.types, tName)
        ? ontology.types[tName]
        : undefined;
      if (t === undefined) {
        problem(`The "extend" names the unknown type "${tName}".`);
        continue;
      }
      if (t.module === m.module) {
        problem(
          `"${tName}" is described in this module; add to it there, not under "extend".`,
        );
        continue;
      }
      const fields = { ...t.fields };
      const added = new Set<string>();
      for (const [f, spec] of Object.entries(e.fields ?? {})) {
        if (Object.hasOwn(fields, f))
          problem(
            `"${tName}" already has the field "${f}"; an "extend" only adds.`,
          );
        else if ((OWNED_KEYS as readonly string[]).includes(f))
          problem(
            `The field "${f}" added to "${tName}" is a key Shellie owns.`,
          );
        else {
          fields[f] = spec;
          added.add(f);
        }
      }
      const required = [...(t.required ?? [])];
      const had = required.length + (t.incoming ?? []).length;
      for (const n of e.required ?? [])
        if (!isRelation(n) && !added.has(n))
          problem(
            `The "extend" of "${tName}" asks for "${n}", which is neither a field it adds nor a relation.`,
          );
        else if (!required.includes(n)) required.push(n);
      const incoming = [...(t.incoming ?? [])];
      for (const n of e.incoming ?? [])
        if (!isRelation(n))
          problem(
            `The "extend" of "${tName}" names "${n}" as incoming, which is not a relation.`,
          );
        else if (!incoming.includes(n)) incoming.push(n);
      // Nothing could be added: the kind is as it was, and is not marked.
      if (added.size === 0 && required.length + incoming.length === had)
        continue;
      ontology.types[tName] = {
        ...t,
        ...(Object.keys(fields).length > 0 ? { fields } : {}),
        ...(required.length > 0 ? { required } : {}),
        ...(incoming.length > 0 ? { incoming } : {}),
        extendedBy: [...(t.extendedBy ?? []), m.module],
      };
    }
  }
  return { ontology, problems };
}

/** Whether the brain has a module of its own: one other than Shellie's. */
export const hasOwnModule = async (brainDir: string): Promise<boolean> =>
  (await loadOntology(brainDir)).ontology.modules.some(
    (m) => !isShellieModule(m.name),
  );
