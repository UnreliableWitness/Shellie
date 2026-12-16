import type {
  Ontology,
  OntologyModule,
  OntologyRelation,
  OntologyType,
} from './brainOntology';

/**
 * A module of the ontology as plain sentences, and back. The YAML file stays the source: the sentences are a way to
 * read and write it. Every shape is read one way only; a line that fits none is a problem with a hint, never a guess.
 * No name of a kind is known here: they all come from the module or the text.
 */

export type SentenceProblem = { line: number; text: string; hint: string };

type Card = 'one' | 'many';
type End = string[] | 'page' | 'record' | 'any' | 'text';

const PREPOSITIONS = new Set([
  'by',
  'of',
  'in',
  'to',
  'on',
  'for',
  'about',
  'with',
  'from',
  'at',
]);

/** `fieldMapping` as `field mapping`. */
export const nameWords = (name: string): string =>
  name
    .replace(/([A-Z])/g, ' $1')
    .toLowerCase()
    .trim();

/** `field mapping` as `fieldMapping`. */
export const wordsName = (words: string): string =>
  words
    .trim()
    .split(/\s+/)
    .map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('');

export function plural(words: string): string {
  if (/(s|x|z|ch|sh)$/.test(words)) return `${words}es`;
  if (/[^aeiou]y$/.test(words)) return `${words.slice(0, -1)}ies`;
  return `${words}s`;
}

/** The relation as the middle of a sentence: `decidedBy` is "is decided by", `supersedes` is "supersedes". */
export function relationPhrase(name: string): string {
  const words = nameWords(name);
  const parts = words.split(' ');
  const first = parts[0];
  if (first.endsWith('ed') || PREPOSITIONS.has(parts[parts.length - 1]))
    return first.endsWith('s') && !first.endsWith('ss') && parts.length > 1
      ? words
      : `is ${words}`;
  if (first.endsWith('s')) return words;
  return `has as ${words}`;
}

const phraseName = (phrase: string): string =>
  wordsName(phrase.replace(/^(is|are) /, '').replace(/^has as /, ''));

const article = (words: string) => (/^[aeiou]/.test(words) ? 'an' : 'a');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const orList = (items: string[]): string =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
const andList = (items: string[]): string =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

const COUNTS: { words: string; card: Card; required: boolean }[] = [
  { words: 'exactly one', card: 'one', required: true },
  { words: 'at most one', card: 'one', required: false },
  { words: 'one or more', card: 'many', required: true },
  { words: 'any number of', card: 'many', required: false },
];
const countWords = (card: Card, required: boolean) =>
  COUNTS.find((c) => c.card === card && c.required === required)!.words;

const WORD_ENDS = { page: 'page', record: 'fact', any: 'thing' } as const;
const RESERVED = [
  'page',
  'fact',
  'thing',
  'text value',
  'record',
  'any',
  'text',
];

const cardOf = (r: { cardinality?: Card }): Card => r.cardinality ?? 'many';
const endOf = (to: OntologyRelation['to']): End =>
  Array.isArray(to) && to.includes('text') && to.length === 1 ? 'text' : to;

function targetWords(to: End, card: Card): string {
  const many = card === 'many';
  if (to === 'text') return many ? 'text values' : 'text value';
  if (!Array.isArray(to)) return many ? plural(WORD_ENDS[to]) : WORD_ENDS[to];
  return orList(to.map((k) => (many ? plural(nameWords(k)) : nameWords(k))));
}

const relationSentence = (
  subject: string,
  name: string,
  card: Card,
  required: boolean,
  to: End,
) =>
  `${subject} ${relationPhrase(name)} ${countWords(card, required)} ${targetWords(to, card)}.`;

/** Every module merged with no checks: for wording, not for judging. */
export function ontologyOf(
  modules: OntologyModule[],
  base?: Ontology,
): Ontology {
  const o: Ontology = {
    modules: [...(base?.modules ?? [])],
    types: { ...base?.types },
    relations: { ...base?.relations },
    questions: [...(base?.questions ?? [])],
  };
  for (const m of modules) {
    o.modules.push({
      name: m.module,
      version: m.version,
      file: `ontology/${m.module}.yaml`,
    });
    for (const [n, t] of Object.entries(m.types))
      o.types[n] = { ...t, name: n, module: m.module };
    for (const [n, r] of Object.entries(m.relations))
      o.relations[n] = { ...r, name: n, module: m.module };
    for (const q of m.questions ?? [])
      o.questions.push({ ...q, module: m.module });
  }
  return o;
}

const without = (o: Ontology, module: string): Ontology => ({
  modules: o.modules.filter((m) => m.name !== module),
  types: Object.fromEntries(
    Object.entries(o.types).filter(([, t]) => t.module !== module),
  ),
  relations: Object.fromEntries(
    Object.entries(o.relations).filter(([, r]) => r.module !== module),
  ),
  questions: o.questions.filter((q) => q.module !== module),
});

type Rules = Pick<OntologyType, 'fields' | 'required' | 'incoming'>;

const isRequiredField = (t: Rules, f: string) =>
  t.fields?.[f]?.required === true ||
  ((t.required ?? []).includes(f) && Object.hasOwn(t.fields ?? {}, f));

const named = (n: string) => `${article(nameWords(n))} ${nameWords(n)}`;

/** The fields as sentences: those it must have, those with their values, those it may have. */
function fieldSentences(t: Rules, subject: string, have: string): string[] {
  const out: string[] = [];
  const fields = Object.entries(t.fields ?? {});
  const plainMust = fields.filter(
    ([n, f]) => isRequiredField(t, n) && f.values === undefined,
  );
  const plainMay = fields.filter(
    ([n, f]) => !isRequiredField(t, n) && f.values === undefined,
  );
  if (plainMust.length > 0)
    out.push(
      `${subject} must ${have} ${andList(plainMust.map(([n]) => named(n)))}.`,
    );
  for (const [n, f] of fields)
    if (f.values !== undefined)
      out.push(
        `${subject} ${isRequiredField(t, n) ? 'must' : 'may'} ${have} ${named(n)}: ${orList(f.values)}.`,
      );
  if (plainMay.length > 0)
    out.push(
      `${subject} may ${have} ${andList(plainMay.map(([n]) => named(n)))}.`,
    );
  return out;
}

/** What a module adds to a kind of another module, each sentence with the kind as its subject. */
function extendSentences(kind: string, m: OntologyModule, o: Ontology) {
  const e = m.extend?.[kind] ?? {};
  const words = nameWords(kind);
  const subject = `${cap(article(words))} ${words}`;
  const out = fieldSentences(e, subject, 'also have');
  for (const n of e.required ?? []) {
    if (Object.hasOwn(e.fields ?? {}, n)) continue;
    const own = m.relations[n];
    // A relation of this module that starts at the kind is said, asked for, with the other relations.
    if (own && Array.isArray(own.from) && own.from.includes(kind)) continue;
    const r = o.relations[n];
    if (r === undefined) continue;
    out.push(relationSentence(subject, n, cardOf(r), true, endOf(r.to)));
  }
  for (const n of e.incoming ?? [])
    out.push(
      `At least one thing ${relationPhrase(n)} ${article(words)} ${words}.`,
    );
  return out;
}

/** One kind as its block of sentences. */
export function kindSentences(t: OntologyType, o: Ontology): string {
  const words = nameWords(t.name);
  const lines: string[] = [];
  if (t.kind === 'page')
    lines.push(
      `${cap(article(words))} ${words} is a page${t.file === undefined ? '' : `, in files named ${t.file}`}.`,
    );
  else
    lines.push(
      `${cap(article(words))} ${words} is a fact inside ${
        t.in === undefined ? 'any page' : `${orList(t.in.map(nameWords))} pages`
      }, in its ${t.list ?? ''} list.`,
    );
  const rule = (s: string) => lines.push(`  ${s}`);
  if (t.description !== '') rule(t.description);

  for (const s of fieldSentences(t, 'It', 'have')) rule(s);

  const required = new Set(t.required ?? []);
  const said = new Set<string>();
  for (const r of Object.values(o.relations)) {
    if (r.module !== t.module) continue;
    if (!Array.isArray(r.from) || !r.from.includes(t.name)) continue;
    said.add(r.name);
    rule(
      relationSentence(
        'It',
        r.name,
        cardOf(r),
        required.has(r.name),
        endOf(r.to),
      ),
    );
  }
  for (const n of required) {
    const r = o.relations[n];
    if (r === undefined || said.has(n)) continue;
    rule(relationSentence('It', n, cardOf(r), true, endOf(r.to)));
  }
  for (const n of t.incoming ?? [])
    rule(`At least one thing ${relationPhrase(n)} it.`);
  if (t.icon !== undefined) rule(`Icon: ${t.icon}.`);
  return lines.join('\n');
}

/** A relation that starts at a word, or at a kind another module declares, as sentences with their subject. */
function standaloneSentences(r: OntologyRelation, m: OntologyModule): string[] {
  const to = endOf(r.to);
  if (!Array.isArray(r.from)) {
    const subject = r.from === 'any' ? 'Anything' : `Any ${WORD_ENDS[r.from]}`;
    return [relationSentence(subject, r.name, cardOf(r), false, to)];
  }
  return r.from
    .filter((k) => !Object.hasOwn(m.types, k))
    .map((k) =>
      relationSentence(
        `${cap(article(nameWords(k)))} ${nameWords(k)}`,
        r.name,
        cardOf(r),
        (m.extend?.[k]?.required ?? []).includes(r.name),
        to,
      ),
    );
}

export function questionSentence(q: {
  text: string;
  rule: { type: string; missing: string } | { type: string; incoming: string };
}): string {
  const kind = nameWords(q.rule.type);
  return 'missing' in q.rule
    ? `Question: ${q.text} Counts each ${kind} that ${relationPhrase(q.rule.missing)} nothing.`
    : `Question: ${q.text} Counts each ${kind} that nothing ${relationPhrase(q.rule.incoming)}.`;
}

/** The sentence of a relation for a list of relations: its first starter, or its word, as subject. */
export function relationLine(r: OntologyRelation): string {
  const to = endOf(r.to);
  const subject = !Array.isArray(r.from)
    ? r.from === 'any'
      ? 'Anything'
      : `Any ${WORD_ENDS[r.from]}`
    : cap(
        orList(r.from.map((k) => `${article(nameWords(k))} ${nameWords(k)}`)),
      );
  return relationSentence(subject, r.name, cardOf(r), false, to);
}

/**
 * The module as text. `o` is the whole ontology, this module included. `sayable` is false when reading the text back
 * does not give the module again: something in the file has no sentence, and the file is then edited as it is.
 */
export function toSentences(
  m: OntologyModule,
  o: Ontology,
): { text: string; sayable: boolean } {
  const blocks: string[] = [];
  // The module's own words for its kinds: what another module adds to one is said by that module.
  for (const [name, t] of Object.entries(m.types))
    blocks.push(kindSentences({ ...t, name, module: m.module }, o));
  for (const kind of Object.keys(m.extend ?? {})) {
    const added = extendSentences(kind, m, o);
    if (added.length > 0) blocks.push(added.join('\n'));
  }
  const alone: string[] = [];
  for (const [name, r] of Object.entries(m.relations))
    alone.push(...standaloneSentences({ ...r, name, module: m.module }, m));
  if (alone.length > 0) blocks.push(alone.join('\n'));
  const questions = (m.questions ?? []).map(questionSentence);
  if (questions.length > 0) blocks.push(questions.join('\n'));
  const text = blocks.join('\n\n');

  const read = fromSentences(text, m.module, m.version, without(o, m.module));
  const sayable =
    'module' in read && stable(read.module) === stable(canonicalModule(m));
  return { text, sayable };
}

const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : v !== null && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => [k, sorted(x)]),
        )
      : v;
const stable = (v: unknown) => JSON.stringify(sorted(v));

/** The module in the one form the sentences write: the same meaning, with nothing said two ways. */
export function canonicalModule(m: OntologyModule): OntologyModule {
  const rules = (t: Rules): Rules => {
    const fields: NonNullable<Rules['fields']> = {};
    for (const [f, spec] of Object.entries(t.fields ?? {}))
      fields[f] = {
        ...(spec.required === true || (t.required ?? []).includes(f)
          ? { required: true }
          : {}),
        ...(spec.values === undefined ? {} : { values: spec.values }),
      };
    const required = (t.required ?? [])
      .filter((n) => !Object.hasOwn(fields, n))
      .sort();
    return {
      ...(Object.keys(fields).length > 0 ? { fields } : {}),
      ...(required.length > 0 ? { required } : {}),
      ...(t.incoming?.length ? { incoming: [...t.incoming].sort() } : {}),
    };
  };
  const types: OntologyModule['types'] = {};
  for (const [name, t] of Object.entries(m.types))
    types[name] = {
      kind: t.kind,
      description: t.description,
      ...(t.icon === undefined ? {} : { icon: t.icon }),
      ...(t.file === undefined ? {} : { file: t.file }),
      ...(t.list === undefined ? {} : { list: t.list }),
      ...(t.in === undefined ? {} : { in: t.in }),
      ...rules(t),
    };
  const extend: NonNullable<OntologyModule['extend']> = {};
  for (const [name, e] of Object.entries(m.extend ?? {})) {
    const added = rules(e);
    if (Object.keys(added).length > 0) extend[name] = added;
  }
  const relations: OntologyModule['relations'] = {};
  for (const [name, r] of Object.entries(m.relations))
    relations[name] = {
      from: Array.isArray(r.from) ? [...r.from].sort() : r.from,
      to: endOf(r.to),
      cardinality: cardOf(r),
    };
  return {
    module: m.module,
    version: m.version,
    types,
    relations,
    ...(Object.keys(extend).length > 0 ? { extend } : {}),
    ...(m.questions?.length ? { questions: m.questions } : {}),
  };
}

const HINT_KIND =
  'Start a kind with "A … is a page, in files named …-*." or "A … is a fact inside any page, in its … list."';
const HINT_HAVE =
  'Write "It must have a …" or "It may have a …", and give each name its article: "It must have a source and a target."';
const HINT_COUNT =
  'Say how many: "exactly one", "at most one", "one or more" or "any number of", as in "It is decided by exactly one decision."';
const HINT_QUESTION =
  'End a question with what it counts: "Counts each … that is … nothing." or "Counts each … that nothing is …."';

const HINT_ALSO =
  'Add to a kind described elsewhere with "A … must also have a …" or "A … may also have a …", each name with its article.';
const HINT_VALUES =
  'Separate the values with commas and "or": "It must have a status: draft, agreed or live."';
const HINT_NAME =
  'A name is plain words: letters, digits, spaces, "-" and "_".';
/** Whether words can be a name: anything else would be kept as typed and read as something it is not. */
const plainWords = (words: string) => /^[a-z0-9][a-z0-9 _-]*$/i.test(words);

type Said = {
  name: string;
  line: number;
  /** The kind the sentence is about, or the word it starts at. */
  kind: string | null;
  word: 'page' | 'record' | 'any' | null;
  card: Card;
  required: boolean;
  to: End;
};

const sameEnd = (a: End, b: End) =>
  Array.isArray(a) && Array.isArray(b)
    ? stable([...a].sort()) === stable([...b].sort())
    : a === b;

/**
 * The text as a module, or every line that could not be read. `others` is the ontology of the other modules: their
 * kinds may be named, and their relations may be asked of a kind here but not said again.
 */
export function fromSentences(
  text: string,
  moduleName: string,
  version: number,
  others: Ontology,
): { module: OntologyModule } | { problems: SentenceProblem[] } {
  const problems: SentenceProblem[] = [];
  const lines = text
    .split('\n')
    .map((raw, i) => ({ n: i + 1, text: raw.trim() }))
    .filter((l) => l.text !== '' && !l.text.startsWith('#'));
  const bad = (l: { n: number; text: string }, hint: string) =>
    problems.push({ line: l.n, text: l.text, hint });

  const PAGE = /^an? (.+?) is a page(?:, in files named (\S+))?\.$/i;
  const FACT =
    /^an? (.+?) is a fact inside (any page|.+ pages), in its (\S+) list\.$/i;

  // The kinds this text declares, so a sentence may name one that comes later.
  const ownLine = new Map<string, number>();
  for (const l of lines) {
    const m = PAGE.exec(l.text) ?? FACT.exec(l.text);
    if (m === null) continue;
    const name = wordsName(m[1].toLowerCase());
    if (!ownLine.has(name)) ownLine.set(name, l.n);
  }
  const known = (name: string) =>
    ownLine.has(name) || Object.hasOwn(others.types, name);
  /** The kind a word names, plural or not. */
  const kindOf = (words: string): string | null => {
    const w = words.trim().toLowerCase();
    const tries = [w];
    if (w.endsWith('ies')) tries.push(`${w.slice(0, -3)}y`);
    if (w.endsWith('es')) tries.push(w.slice(0, -2));
    if (w.endsWith('s')) tries.push(w.slice(0, -1));
    for (const t of tries)
      if (t !== '' && known(wordsName(t))) return wordsName(t);
    return null;
  };
  const kindIsRecord = (name: string) =>
    (types[name] ?? others.types[name])?.kind === 'record';

  const types: OntologyModule['types'] = {};
  const said: Said[] = [];
  const questions: NonNullable<OntologyModule['questions']> = [];
  let block: string | null = null;
  let mayDescribe = false;
  // The fields said in the block so far, with the line each was said on.
  let saidFields = new Map<string, number>();

  const targets = (
    l: { n: number; text: string },
    words: string,
  ): End | null => {
    const w = words.trim().toLowerCase();
    if (/^text values?$/.test(w)) return 'text';
    if (/^pages?$/.test(w)) return 'page';
    if (/^facts?$/.test(w)) return 'record';
    if (/^things?$/.test(w)) return 'any';
    const out: string[] = [];
    for (const part of w.split(/,\s*|\s+or\s+/)) {
      if (part === '') continue;
      const k = kindOf(part);
      if (k === null) {
        bad(
          l,
          `There is no kind "${part}". Name a kind of this brain, or write "pages", "facts", "things" or "text values".`,
        );
        return null;
      }
      out.push(k);
    }
    return out;
  };

  /** The names after "have", with the values when it gives them; null, with the line marked, when it cannot be read. */
  const haveOf = (
    l: { n: number; text: string },
    rest: string,
    hint: string,
  ): { names: string[]; values: string[] | undefined } | null => {
    const colon = rest.indexOf(': ');
    const names = colon === -1 ? rest : rest.slice(0, colon);
    const values =
      colon === -1
        ? undefined
        : rest
            .slice(colon + 2)
            .split(/,\s*|\s+or\s+/)
            .map((v) => v.trim())
            .filter((v) => v !== '');
    const items = names.split(
      /,\s*(?=(?:a|an|the)\s)|\s+and\s+(?=(?:a|an|the)\s)/i,
    );
    const fields = items.map((i) => /^(?:a|an|the)\s+(.+)$/i.exec(i.trim()));
    if (
      fields.some((f) => f === null || !plainWords(f[1])) ||
      (values && fields.length !== 1)
    ) {
      bad(l, hint);
      return null;
    }
    if (values?.some((v) => /\sand\s/i.test(v))) {
      bad(l, HINT_VALUES);
      return null;
    }
    return {
      names: fields.map((f) => wordsName(f![1].toLowerCase())),
      values,
    };
  };

  // What this text adds to kinds described elsewhere.
  const extend: NonNullable<OntologyModule['extend']> = {};
  const alsoSaid = new Map<string, number>();
  const ELSEWHERE = (words: string, hint: string) =>
    `"${words}" is described in this text: ${hint}`;

  for (const l of lines) {
    const describing = mayDescribe;
    mayDescribe = false;

    const page = PAGE.exec(l.text);
    const fact = page === null ? FACT.exec(l.text) : null;
    if (page !== null || fact !== null) {
      const words = (page ?? fact)![1].toLowerCase();
      const name = wordsName(words);
      block = null;
      saidFields = new Map();
      if (!plainWords(words)) {
        bad(l, HINT_NAME);
        continue;
      }
      if (RESERVED.includes(words)) {
        bad(
          l,
          `"${words}" already has a meaning in these sentences; pick another name.`,
        );
        continue;
      }
      if (Object.hasOwn(others.types, name)) {
        bad(
          l,
          `"${words}" is built in or declared elsewhere; a kind is described in one place.`,
        );
        continue;
      }
      if (ownLine.get(name) !== l.n) {
        bad(l, `"${words}" is already described on line ${ownLine.get(name)}.`);
        continue;
      }
      if (page !== null)
        types[name] = {
          kind: 'page',
          description: '',
          ...(page[2] === undefined ? {} : { file: page[2] }),
        };
      else {
        let inside: string[] | undefined;
        if (fact![2].toLowerCase() !== 'any page') {
          inside = [];
          for (const part of fact![2]
            .slice(0, -' pages'.length)
            .split(/,\s*|\s+or\s+/)) {
            const k = kindOf(part);
            if (k === null) {
              bad(
                l,
                `There is no kind "${part}" for these facts to be inside.`,
              );
              inside = undefined;
              break;
            }
            inside.push(k);
          }
        }
        types[name] = {
          kind: 'record',
          description: '',
          list: fact![3],
          ...(inside === undefined ? {} : { in: inside }),
        };
      }
      block = name;
      mayDescribe = true;
      continue;
    }

    const question = /^Question: (.*)$/i.exec(l.text);
    if (question !== null) {
      const q =
        /^(.*) Counts each (.+?) that (?:nothing (.+)|(.+) nothing)\.$/.exec(
          question[1],
        );
      const kind = q === null ? null : kindOf(q[2]);
      if (q === null) bad(l, HINT_QUESTION);
      else if (kind === null) bad(l, `There is no kind "${q[2]}" to count.`);
      else
        questions.push({
          text: q[1],
          rule:
            q[3] !== undefined
              ? { type: kind, incoming: phraseName(q[3]) }
              : { type: kind, missing: phraseName(q[4]) },
        });
      continue;
    }

    const also = /^an? (.+?) (must|may) also have (.+)\.$/i.exec(l.text);
    if (also !== null) {
      // A sentence about another kind ends the block: a later "It" would be read as that kind.
      block = null;
      const words = also[1].toLowerCase();
      const kind = wordsName(words);
      if (ownLine.has(kind)) {
        bad(
          l,
          ELSEWHERE(words, 'write "It must have a …" under its first line.'),
        );
        continue;
      }
      if (!Object.hasOwn(others.types, kind)) {
        bad(l, `There is no kind "${words}" to add to. ${HINT_ALSO}`);
        continue;
      }
      const read = haveOf(l, also[3], HINT_ALSO);
      if (read === null) continue;
      const has = read.names.find((n) =>
        Object.hasOwn(others.types[kind].fields ?? {}, n),
      );
      if (has !== undefined) {
        bad(
          l,
          `${cap(article(words))} ${words} already has ${named(has)}; what it has cannot be changed here, only added to.`,
        );
        continue;
      }
      const again = read.names.find((n) => alsoSaid.has(`${kind} ${n}`));
      if (again !== undefined) {
        bad(
          l,
          `"${nameWords(again)}" is already said on line ${alsoSaid.get(`${kind} ${again}`)}; say each thing once.`,
        );
        continue;
      }
      const e = (extend[kind] ??= {});
      e.fields ??= {};
      for (const n of read.names) {
        alsoSaid.set(`${kind} ${n}`, l.n);
        e.fields[n] = {
          ...(also[2].toLowerCase() === 'must' ? { required: true } : {}),
          ...(read.values === undefined ? {} : { values: read.values }),
        };
      }
      continue;
    }
    // Inside a block "… it." is about the block's kind, whatever words the relation has.
    const pointed =
      block !== null && / it\.$/i.test(l.text)
        ? null
        : /^At least one thing (.+) an? (.+)\.$/i.exec(l.text);
    if (pointed !== null) {
      block = null;
      const words = pointed[2].toLowerCase();
      const kind = wordsName(words);
      const name = phraseName(pointed[1]);
      if (ownLine.has(kind))
        bad(
          l,
          ELSEWHERE(
            words,
            'write "At least one thing … it." under its first line.',
          ),
        );
      else if (!Object.hasOwn(others.types, kind))
        bad(l, `There is no kind "${words}" to add to.`);
      else if (
        (others.types[kind].incoming ?? []).includes(name) ||
        (extend[kind]?.incoming ?? []).includes(name)
      )
        bad(l, `This is already asked of ${article(words)} ${words}.`);
      else {
        const e = (extend[kind] ??= {});
        e.incoming = [...(e.incoming ?? []), name];
      }
      continue;
    }

    const isIt = /^it /i.test(l.text);
    if (isIt && block === null) {
      bad(l, `"It" has no kind to be about yet. ${HINT_KIND}`);
      continue;
    }
    const t = block === null ? null : types[block];

    const icon = /^Icon: (\S+)\.$/i.exec(l.text);
    if (icon !== null && t) {
      t.icon = icon[1];
      continue;
    }
    const incoming = /^At least one thing (.+) it\.$/i.exec(l.text);
    if (incoming !== null && t) {
      t.incoming = [...(t.incoming ?? []), phraseName(incoming[1])];
      continue;
    }
    const have = /^It (must|may) have (.+)\.$/i.exec(l.text);
    if (have !== null && t) {
      const required = have[1].toLowerCase() === 'must';
      const read = haveOf(l, have[2], HINT_HAVE);
      if (read === null) continue;
      const { names: fields, values } = read;
      const again = fields.find((n) => saidFields.has(n));
      if (again !== undefined) {
        bad(
          l,
          `"${nameWords(again)}" is already said on line ${saidFields.get(again)}; say each thing once.`,
        );
        continue;
      }
      t.fields ??= {};
      for (const f of fields) saidFields.set(f, l.n);
      for (const f of fields)
        t.fields[f] = {
          ...(required ? { required: true } : {}),
          ...(values === undefined ? {} : { values }),
        };
      continue;
    }

    // A relation: subject, phrase, how many, of what.
    const count = COUNTS.map((c) => ({ c, at: l.text.indexOf(` ${c.words} `) }))
      .filter((x) => x.at !== -1)
      .sort((a, b) => a.at - b.at)[0];
    if (count !== undefined) {
      const head = l.text.slice(0, count.at);
      const tail = l.text
        .slice(count.at + count.c.words.length + 2)
        .replace(/\.$/, '');
      let kind: string | null = null;
      let word: Said['word'] = null;
      let phrase: string | null = null;
      const lower = head.toLowerCase();
      if (isIt) {
        kind = block;
        phrase = head.slice(3);
      } else if (lower.startsWith('anything ')) {
        word = 'any';
        phrase = head.slice('anything '.length);
      } else if (lower.startsWith('any page ')) {
        word = 'page';
        phrase = head.slice('any page '.length);
      } else if (lower.startsWith('any fact ')) {
        word = 'record';
        phrase = head.slice('any fact '.length);
      } else {
        const m = /^an? (.+)$/i.exec(head);
        const words = m === null ? [] : m[1].split(/\s+/);
        for (let n = words.length - 1; n >= 1 && kind === null; n--) {
          const name = wordsName(words.slice(0, n).join(' ').toLowerCase());
          if (known(name)) {
            kind = name;
            phrase = words.slice(n).join(' ');
          }
        }
      }
      if (phrase !== null && phrase.trim() !== '') {
        const to = targets(l, tail);
        // A sentence about another kind ends the block: a later "It" would be read as that kind.
        if (!isIt) block = null;
        if (to !== null)
          said.push({
            name: phraseName(phrase.trim().toLowerCase()),
            line: l.n,
            kind,
            word,
            card: count.c.card,
            required: count.c.required,
            to,
          });
        continue;
      }
    }

    if (describing && !isIt && t) {
      t.description = l.text;
      continue;
    }
    if (isIt) bad(l, /\b(has|have)\b/i.test(l.text) ? HINT_HAVE : HINT_COUNT);
    else bad(l, HINT_KIND);
  }

  // The relations: one count and one set of ends each, wherever they were said.
  const relations: OntologyModule['relations'] = {};
  const require = (kind: string, name: string) => {
    const t = types[kind];
    if (t && !(t.required ?? []).includes(name))
      t.required = [...(t.required ?? []), name];
  };
  const lineOf = (n: number) => lines.find((l) => l.n === n)!;
  /** Asks a relation of a kind: one of this text in its block, one described elsewhere as an addition to it. */
  const ask = (s: Said, name: string) => {
    const kind = s.kind!;
    if (Object.hasOwn(types, kind)) return require(kind, name);
    if ((others.types[kind]?.required ?? []).includes(name))
      return bad(
        lineOf(s.line),
        `This is already asked of ${article(nameWords(kind))} ${nameWords(kind)}.`,
      );
    const e = (extend[kind] ??= {});
    if (!(e.required ?? []).includes(name))
      e.required = [...(e.required ?? []), name];
  };
  const byName = new Map<string, Said[]>();
  for (const s of said) byName.set(s.name, [...(byName.get(s.name) ?? []), s]);

  for (const [name, all] of byName) {
    const phrase = relationPhrase(name);
    const builtIn = others.relations[name];
    const NOTHING_NEW = `This says nothing new: "${phrase}" already allows it. Use "exactly one" or "one or more" to ask for it, or leave the line out.`;

    if (builtIn !== undefined) {
      const from = Array.isArray(builtIn.from)
        ? orList(
            builtIn.from.map((k) => `${article(nameWords(k))} ${nameWords(k)}`),
          )
        : builtIn.from === 'any'
          ? 'anything'
          : `any ${WORD_ENDS[builtIn.from]}`;
      const BUILT_IN = `"${phrase}" is built in and starts at ${from}, with ${countWords(cardOf(builtIn), false)} ${targetWords(endOf(builtIn.to), cardOf(builtIn))}; give yours another name.`;
      for (const s of all) {
        const starts =
          s.kind !== null &&
          (Array.isArray(builtIn.from)
            ? builtIn.from.includes(s.kind)
            : builtIn.from === 'any' ||
              (builtIn.from === 'record') === kindIsRecord(s.kind));
        if (
          !starts ||
          s.card !== cardOf(builtIn) ||
          !sameEnd(s.to, endOf(builtIn.to))
        )
          bad(lineOf(s.line), BUILT_IN);
        else if (!s.required) bad(lineOf(s.line), NOTHING_NEW);
        else ask(s, name);
      }
      continue;
    }

    const first = all.find((s) => s.word !== null) ?? all[0];
    let clash = false;
    // One kind says a relation once: two lines could ask for it and not ask for it.
    const saidBy = new Map<string, number>();
    for (const s of all) {
      if (s.kind === null) continue;
      const before = saidBy.get(s.kind);
      if (before === undefined) saidBy.set(s.kind, s.line);
      else {
        clash = true;
        bad(
          lineOf(s.line),
          `"${phrase}" is already said for ${nameWords(s.kind)} on line ${before}; say each thing once.`,
        );
      }
    }
    for (const s of all) {
      if (s === first) continue;
      const differs =
        s.card !== first.card ||
        !sameEnd(s.to, first.to) ||
        (s.word !== null && s.word !== first.word);
      if (!differs) continue;
      clash = true;
      const other = (n: number) =>
        `This says "${phrase}" differently from line ${n}; a relation has one count and one set of ends.`;
      if (
        !problems.some(
          (p) =>
            p.line === first.line && p.hint.includes(`"${phrase}" differently`),
        )
      )
        bad(lineOf(first.line), other(s.line));
      bad(lineOf(s.line), other(first.line));
    }
    if (clash) continue;

    const starters: string[] = [];
    for (const s of all) {
      if (s.kind === null) continue;
      if (first.word !== null && !s.required) bad(lineOf(s.line), NOTHING_NEW);
      else {
        if (s.required) ask(s, name);
        if (!starters.includes(s.kind)) starters.push(s.kind);
      }
    }
    relations[name] = {
      from: first.word ?? starters.sort(),
      to: first.to,
      cardinality: first.card,
    };
  }

  if (problems.length > 0)
    return { problems: problems.sort((a, b) => a.line - b.line) };
  const module = canonicalModule({
    module: moduleName,
    version,
    types,
    relations,
    ...(Object.keys(extend).length > 0 ? { extend } : {}),
    ...(questions.length > 0 ? { questions } : {}),
  });
  return { module };
}
