import {
  backfillWaitsUntil,
  proposeGaveUp,
  type Ontology,
  type OntologyProposal,
  type OntologyRecord,
  type OntologyRelation,
} from '../../../shared/brainOntology';
import type {
  OntologyKind,
  OntologyLine,
  OntologyMap,
  OntologyQuestion,
  OntologyStatus,
} from '../../../shared/brainOntologyMap';
import {
  kindSentences,
  ontologyOf,
  relationLine,
} from '../../../shared/ontologySentences';
import { readPages, type WikiPage } from '../pages';
import { loadOntology, ontologyFiles, type OntologyProblem } from './modules';
import {
  EMPTY_RECORD,
  moduleFromProposal,
  type ProposalRead,
} from './proposal';
import { validateOntology, type OntologyCheck } from './validate';

const MAX_ISSUES = 3;

const names = (end: OntologyRelation['from'] | OntologyRelation['to']) =>
  Array.isArray(end) ? end : [];

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The lines a module's relations draw: declared when both ends name one type, else only between kinds that use it. */
function moduleLines(o: Ontology, check: OntologyCheck): OntologyLine[] {
  const out: OntologyLine[] = [];
  for (const r of Object.values(o.relations)) {
    const from = names(r.from);
    const to = names(r.to);
    if (
      from.length === 1 &&
      to.length === 1 &&
      Object.hasOwn(o.types, from[0]) &&
      Object.hasOwn(o.types, to[0])
    ) {
      out.push({ name: r.name, from: from[0], to: to[0], proposed: false });
      continue;
    }
    if (r.to === 'text') continue;
    for (const u of check.used)
      if (u.relation === r.name)
        out.push({ name: r.name, from: u.from, to: u.to, proposed: false });
  }
  return out;
}

function existingKind(
  o: Ontology,
  check: OntologyCheck,
  pages: Map<string, WikiPage>,
  name: string,
): OntologyKind {
  const t = o.types[name];
  const c = check.counts[name];
  return {
    name,
    kind: t.kind,
    module: t.module,
    own: t.module !== 'core',
    proposed: false,
    description: t.description,
    icon: t.icon ?? null,
    count: c?.count ?? 0,
    pages: c?.pages.length ?? 0,
    missing: c?.missing ?? 0,
    inside: Object.entries(c?.byPage ?? {}).map(([page, n]) => ({
      page,
      title: pages.get(page)?.title ?? fileName(page),
      count: n.count,
      missing: n.missing,
      issues: [
        ...new Set(
          check.issues
            .filter(
              (i) =>
                i.page === page &&
                check.nodes[
                  i.record === null ? i.page : `${i.page}#${i.record}`
                ]?.type === name,
            )
            .map((i) => i.detail),
        ),
      ],
    })),
    issues: (check.kindIssues[name] ?? []).slice(0, MAX_ISSUES),
    examples: [],
    sameAs: null,
    sentences: kindSentences(t, o),
    used: (c?.count ?? 0) > 0,
  };
}

function proposed(
  o: Ontology,
  p: OntologyProposal,
): { kinds: OntologyKind[]; lines: OntologyLine[] } {
  const candidates = p.candidates.filter(
    (c) => !Object.hasOwn(o.types, c.name),
  );
  // The candidates as they would be written, all kept, so each can be read as its sentences.
  let would: Ontology | null = null;
  try {
    const { module } = moduleFromProposal(
      p,
      Object.fromEntries(candidates.map((c) => [c.name, 'keep' as const])),
      'proposal',
      null,
      {
        types: new Set(Object.keys(o.types)),
        relations: new Set(Object.keys(o.relations)),
      },
    );
    would = ontologyOf([module], o);
  } catch {
    would = null;
  }
  const kinds = candidates.map((c): OntologyKind => ({
    name: c.name,
    kind: c.kind,
    module: 'proposal',
    own: true,
    proposed: true,
    description: c.description,
    icon: c.icon ?? null,
    count: c.count,
    pages: c.pages.length,
    missing: 0,
    inside: [],
    issues: [],
    examples: c.examples,
    sameAs: c.sameAs,
    sentences:
      would && Object.hasOwn(would.types, c.name)
        ? kindSentences(would.types[c.name], would)
        : c.description,
    used: true,
  }));
  const known = new Set([...Object.keys(o.types), ...kinds.map((k) => k.name)]);
  const lines: OntologyLine[] = [];
  for (const r of p.relations) {
    if (Object.hasOwn(o.relations, r.name) || r.to === 'text') continue;
    for (const from of r.from)
      for (const to of r.to)
        if (known.has(from) && known.has(to))
          lines.push({ name: r.name, from, to, proposed: true });
  }
  return { kinds, lines };
}

function question(
  o: Ontology,
  check: OntologyCheck,
  lines: OntologyLine[],
  q: Ontology['questions'][number],
): OntologyQuestion {
  const answer = check.answers[JSON.stringify(q.rule)];
  const kinds = new Set<string>([q.rule.type]);
  const lit = new Set<string>();
  const relation = 'missing' in q.rule ? q.rule.missing : q.rule.incoming;
  if (Object.hasOwn(o.relations, relation)) {
    for (const l of lines) {
      if (l.name !== relation) continue;
      const near = 'missing' in q.rule ? l.from : l.to;
      if (near !== q.rule.type) continue;
      lit.add(l.name);
      kinds.add('missing' in q.rule ? l.to : l.from);
    }
  }
  return {
    text: q.text,
    kinds: [...kinds],
    lines: [...lit],
    rule: 'missing' in q.rule ? 'missing' : 'incoming',
    about: relation,
    total: answer?.total ?? 0,
    failing: answer?.failing.length ?? 0,
  };
}

/** What a person decides on, read by the caller: an unusable proposal, Shellie's record, whether Take back is offered. */
export type Decided = {
  proposalInvalid: string | null;
  record: OntologyRecord;
  canTakeBack: boolean;
  /** Pages first written after the accept (`pagesAddedSince`): not the back-fill's, so not counted. */
  addedAfterAccept?: ReadonlySet<string>;
  /** The waiting proposal's id (`proposalId`); absent, its `at` stands in. */
  proposalId?: string;
} & BackfillHere;

/** What only this machine knows of the back-fill: its jobs, whether it keeps the brain, the time. */
export type BackfillHere = {
  /** An apply job of the brain is queued, running or paused here (absent: none). */
  applyPending?: boolean;
  /** This machine runs the brain's automatic work (absent: it does, as a local brain). */
  keptHere?: boolean;
  /** On a member's machine, the name of the person whose Shellie keeps the brain. */
  keeper?: string | null;
  /** Now, in ms (absent: the clock). */
  now?: number;
};

/** The back-fill's state as the tab says it: running, waiting after a failed batch, and who runs it. */
export function backfillState(
  r: OntologyRecord,
  here: BackfillHere,
): { running: boolean; waitingUntil: string | null } {
  const waitingUntil = backfillWaitsUntil(r, here.now ?? Date.now());
  // The flag, on any machine: between two batches here, the next waits for the scheduler's next look.
  return {
    running: !!here.applyPending || (r.backfill && waitingUntil === null),
    waitingUntil,
  };
}

const UNDECIDED: Decided = {
  proposalInvalid: null,
  record: EMPTY_RECORD,
  canTakeBack: false,
};

function backfillOf(
  o: Ontology,
  pages: WikiPage[],
  decided: Decided,
): OntologyMap['backfill'] {
  if (!o.modules.some((m) => m.name !== 'core')) return null;
  const r = decided.record;
  const added = decided.addedAfterAccept ?? new Set<string>();
  const all = new Set(
    pages
      .map((p) => p.path)
      .filter((p) => p !== 'wiki/index.md' && !added.has(p)),
  );
  return {
    ...backfillState(r, decided),
    offered: new Set(r.offered.filter((p) => all.has(p))).size,
    total: all.size,
    unsure: r.unsure,
  };
}

/** The data the Ontology tab draws: pure, from the modules, the validator's result, a waiting proposal and what was decided. */
export function buildOntologyMap(
  o: Ontology,
  check: OntologyCheck,
  pages: WikiPage[],
  proposal: OntologyProposal | null,
  decided: Decided = UNDECIDED,
): OntologyMap {
  const byPath = new Map(pages.map((p) => [p.path, p]));
  const lines = moduleLines(o, check);
  const kinds = Object.keys(o.types).map((n) =>
    existingKind(o, check, byPath, n),
  );
  if (proposal) {
    const extra = proposed(o, proposal);
    kinds.push(...extra.kinds);
    lines.push(...extra.lines);
  }
  const questions = o.questions.map((q) => question(o, check, lines, q));
  // A kind a question lights is drawn, so choosing the question never lights a card that is not there.
  const asked = new Set(questions.flatMap((q) => q.kinds));
  const hiddenCoreKinds: string[] = [];
  const shown = kinds.filter((k) => {
    const touched = lines.some((l) => l.from === k.name || l.to === k.name);
    if (
      k.module === 'core' &&
      k.kind === 'page' &&
      k.count === 0 &&
      !touched &&
      !asked.has(k.name)
    ) {
      hiddenCoreKinds.push(k.name);
      return false;
    }
    return true;
  });
  return {
    kinds: shown,
    relations: Object.values(o.relations).map((r) => ({
      name: r.name,
      sentence: relationLine(r),
      own: r.module !== 'core',
    })),
    lines,
    questions,
    proposal: proposal
      ? {
          id: decided.proposalId ?? proposal.at,
          at: proposal.at,
          pagesRead: proposal.pagesRead,
        }
      : null,
    hiddenCoreKinds,
    proposalInvalid: decided.proposalInvalid,
    backfill: backfillOf(o, pages, decided),
    canTakeBack: decided.canTakeBack,
    proposeGaveUp: proposeGaveUp(decided.record),
    proposedBefore: decided.record.lastProposalAt !== null,
    keptHere: decided.keptHere ?? true,
    keeper: (decided.keptHere ?? true) ? null : (decided.keeper ?? null),
  };
}

const EMPTY_CHECK: OntologyCheck = {
  issues: [],
  counts: {},
  answers: {},
  kindIssues: {},
  used: [],
  nodes: {},
  edges: [],
};

/** What the caller read for the map: the proposal file, Shellie's record, whether Take back is offered. */
export type MapState = {
  proposal: ProposalRead;
  record: OntologyRecord;
  canTakeBack: boolean;
  addedAfterAccept?: ReadonlySet<string>;
} & BackfillHere;
const NOTHING_READ: MapState = {
  proposal: { status: 'none' },
  record: EMPTY_RECORD,
  canTakeBack: false,
};

/** The map of a brain folder, from what loads. A broken module or an unreadable folder gives a smaller map, never an error. */
export async function ontologyMapOf(
  brainDir: string,
  state: MapState = NOTHING_READ,
  /** An ontology to draw in place of the one on disk: a draft a person is writing. */
  draft?: { ontology: Ontology; problems: OntologyProblem[] },
): Promise<OntologyMap> {
  const decided: Decided = {
    ...state,
    proposalId: state.proposal.status === 'ok' ? state.proposal.id : undefined,
    proposalInvalid:
      state.proposal.status === 'invalid' ? state.proposal.detail : null,
  };
  const proposal =
    state.proposal.status === 'ok' ? state.proposal.proposal : null;
  try {
    const { ontology, problems } = draft ?? (await loadOntology(brainDir));
    const pages = await readPages(brainDir);
    return buildOntologyMap(
      ontology,
      validateOntology(ontology, problems, pages),
      pages,
      proposal,
      decided,
    );
  } catch (e) {
    console.error('[brain] ontology map failed', e);
    return buildOntologyMap(
      { modules: [], types: {}, relations: {}, questions: [] },
      EMPTY_CHECK,
      [],
      null,
      decided,
    );
  }
}

/**
 * The brain's ontology status from what the caller read and a listing of `ontology/` (a module file other than
 * `core.yaml` is a module of the brain's own): no page and no module is read.
 */
export async function ontologyStatusOf(
  brainDir: string,
  state: MapState,
): Promise<OntologyStatus> {
  const own = (await ontologyFiles(brainDir).catch(() => [])).some(
    (f) => f !== 'core.yaml',
  );
  return {
    proposalWaits: state.proposal.status === 'ok',
    proposalInvalid:
      state.proposal.status === 'invalid' ? state.proposal.detail : null,
    canTakeBack: state.canTakeBack,
    backfill: own
      ? { ...backfillState(state.record, state), unsure: state.record.unsure }
      : null,
    proposeGaveUp: proposeGaveUp(state.record),
  };
}
