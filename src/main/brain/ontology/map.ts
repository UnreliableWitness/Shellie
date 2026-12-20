import {
  backfillWaitsUntil,
  isShellieModule,
  proposeGaveUp,
  type Ontology,
  type OntologyProposal,
  type OntologyRecord,
  type OntologyRelation,
} from '../../../shared/brainOntology';
import type {
  OntologyKind,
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

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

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
    own: !isShellieModule(t.module),
    extended: (t.extendedBy?.length ?? 0) > 0,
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

function proposed(o: Ontology, p: OntologyProposal): OntologyKind[] {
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
    extended: false,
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
  return kinds;
}

function question(
  check: OntologyCheck,
  q: Ontology['questions'][number],
): OntologyQuestion {
  const answer = check.answers[JSON.stringify(q.rule)];
  return {
    text: q.text,
    type: q.rule.type,
    rule: 'missing' in q.rule ? 'missing' : 'incoming',
    about: 'missing' in q.rule ? q.rule.missing : q.rule.incoming,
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
  if (!o.modules.some((m) => !isShellieModule(m.name))) return null;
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
  const kinds = Object.keys(o.types).map((n) =>
    existingKind(o, check, byPath, n),
  );
  if (proposal) kinds.push(...proposed(o, proposal));
  const questions = o.questions.map((q) => question(check, q));
  // A kind with nothing of it is still used when a relation or a question names it.
  const named = new Set(questions.map((q) => q.type));
  for (const r of Object.values(o.relations))
    for (const end of [r.from, r.to])
      if (Array.isArray(end)) for (const n of end) named.add(n);
  for (const k of kinds) if (!k.used && named.has(k.name)) k.used = true;
  return {
    kinds,
    relations: Object.values(o.relations).map((r) => ({
      name: r.name,
      sentence: relationLine(r),
      own: !isShellieModule(r.module),
    })),
    questions,
    proposal: proposal
      ? {
          id: decided.proposalId ?? proposal.at,
          at: proposal.at,
          pagesRead: proposal.pagesRead,
        }
      : null,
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

const decidedOf = (state: MapState): Decided => ({
  ...state,
  proposalId: state.proposal.status === 'ok' ? state.proposal.id : undefined,
  proposalInvalid:
    state.proposal.status === 'invalid' ? state.proposal.detail : null,
});
const proposalOf = (state: MapState) =>
  state.proposal.status === 'ok' ? state.proposal.proposal : null;

/** The map of an ontology from pages already read and its validation already made: nothing is read again. */
export function ontologyMapFrom(
  ontology: Ontology,
  check: OntologyCheck,
  pages: WikiPage[],
  state: MapState = NOTHING_READ,
): OntologyMap {
  return buildOntologyMap(
    ontology,
    check,
    pages,
    proposalOf(state),
    decidedOf(state),
  );
}

/** The map of a brain folder, from what loads. A broken module or an unreadable folder gives a smaller map, never an error. */
export async function ontologyMapOf(
  brainDir: string,
  state: MapState = NOTHING_READ,
  /** An ontology to draw in place of the one on disk: a draft a person is writing. */
  draft?: { ontology: Ontology; problems: OntologyProblem[] },
): Promise<OntologyMap> {
  try {
    const { ontology, problems } = draft ?? (await loadOntology(brainDir));
    const pages = await readPages(brainDir);
    return ontologyMapFrom(
      ontology,
      validateOntology(ontology, problems, pages),
      pages,
      state,
    );
  } catch (e) {
    console.error('[brain] ontology map failed', e);
    return buildOntologyMap(
      { modules: [], types: {}, relations: {}, questions: [] },
      EMPTY_CHECK,
      [],
      null,
      decidedOf(state),
    );
  }
}

/**
 * The brain's ontology status from what the caller read and a listing of `ontology/` (a module file other than
 * Shellie's modules is a module of the brain's own): no page and no module is read.
 */
export async function ontologyStatusOf(
  brainDir: string,
  state: MapState,
): Promise<OntologyStatus> {
  const own = (await ontologyFiles(brainDir).catch(() => [])).some(
    (f) => !isShellieModule(f.slice(0, -'.yaml'.length)),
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
