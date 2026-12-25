/**
 * What a dream's agent writes to `<dataDir>/report.json`, and how Shellie finishes a run from it. Everything in the
 * report was written by a model that read untrusted session text, so the schema bounds every field.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  DREAM_PROPOSAL_KINDS,
  isBrainKind,
  isProtectedPath,
  type DreamProposalKind,
} from '../../shared/dreams';
import { clip } from '../../shared/text';
import { parsePage } from '../brain/pages';

/** At most this many proposals are kept for the repo, and for the brain; the prompt asks for no more. */
export const MAX_PROPOSALS = 3;
export const MAX_BRAIN_PROPOSALS = 5;

/** At most this many proposals are read from a report. */
const MAX_REPORT_PROPOSALS = 10;

const oneLine = (s: string): string => s.replace(/\s*[\r\n]+\s*/g, ' ').trim();
/** Forward slashes, no leading `./`. */
const normalise = (p: string): string =>
  p.replace(/\\/g, '/').replace(/^(\.\/)+/, '');

const line = (max: number) => z.string().max(max).transform(oneLine);

const FileSchema = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (f) =>
      !f.startsWith('/') &&
      !f.startsWith('\\') &&
      !/^[A-Za-z]:/.test(f) &&
      !f.split(/[\\/]/).includes('..'),
    'a repo-relative path without ..',
  )
  .transform(normalise);

const EvidenceSchema = z.object({
  task: line(200),
  date: line(100),
  /** Empty for a commit. */
  quote: z.string().max(500).default(''),
  /**
   * A merged commit from the task's code file, in full; Shellie checks it against that file. Lowercased; anything that
   * is not 7-40 hex digits (empty, null, a word) counts as no commit.
   */
  commit: z.preprocess((v) => {
    if (typeof v !== 'string') return undefined;
    const c = v.trim().toLowerCase();
    return /^[0-9a-f]{7,40}$/.test(c) ? c : undefined;
  }, z.string().optional()),
});

/** A page of the brain: `wiki/…`, no `..`, not absolute. */
const BrainPageSchema = line(500).refine(
  (f) =>
    normalise(f).startsWith('wiki/') &&
    !f.startsWith('/') &&
    !f.split(/[\\/]/).includes('..'),
  'a brain-relative wiki/ path',
);

/** A page of the brain, or a file of the repo (what the code shows): relative, no `..`. */
const ClaimPageSchema = line(500)
  .refine(
    (f) =>
      !f.startsWith('/') &&
      !f.startsWith('\\') &&
      !/^[A-Za-z]:/.test(f) &&
      !f.split(/[\\/]/).includes('..'),
    'a brain page or a repo-relative path without ..',
  )
  .transform(normalise);

const claim = <P extends z.ZodTypeAny>(page: P) =>
  z.object({
    page,
    quote: z.string().max(1000),
    source: line(500).nullable().default(null),
    date: line(100).nullable().default(null),
  });

/** Only a `conflict` proposal: the same shape as the brain's own conflicts, with bounded text. */
const ConflictSchema = z.object({
  page: BrainPageSchema,
  question: z.string().max(1000),
  // `a` is the document-backed page; `b` what the work shows, a page or a repo file.
  claims: z.object({ a: claim(BrainPageSchema), b: claim(ClaimPageSchema) }),
  suggestion: z
    .object({
      pick: z.enum(['a', 'b', 'both', 'neither']).nullable().default(null),
      reason: z.string().max(1000).default(''),
    })
    .nullable()
    .default(null),
});

/** Whether the text of `page` (a `wiki/` file) cites the dream note `note` in its `sources`. */
export const citesNote = (page: string, text: string, note: string): boolean =>
  (parsePage(page, text).sources ?? []).some(
    (x) => x.trim().replace(/^(?:\.\.?\/)+/, '') === note,
  );

interface ConflictClaimText {
  page: string;
  quote: string;
  source: string | null;
  date: string | null;
}

/** Every string of a conflict that goes into the brain's conflicts, one per line: what the secret scan reads. */
export function conflictText(c: {
  page: string;
  question: string;
  claims: { a: ConflictClaimText; b: ConflictClaimText };
  suggestion: { reason: string } | null;
}): string {
  const claim = (x: ConflictClaimText) => [
    x.page,
    x.quote,
    x.source ?? '',
    x.date ?? '',
  ];
  return [
    c.page,
    c.question,
    ...claim(c.claims.a),
    ...claim(c.claims.b),
    c.suggestion?.reason ?? '',
  ].join('\n');
}

const ProposalSchema = z.object({
  kind: z.enum(DREAM_PROPOSAL_KINDS),
  title: line(200),
  why: z.string().max(1000),
  evidence: z.array(EvidenceSchema).max(10),
  files: z.array(FileSchema).max(50),
  conflict: ConflictSchema.optional(),
  /** The page of the pinned way it was made from; anything else counts as none. */
  way: BrainPageSchema.transform(normalise).optional().catch(undefined),
  verdict: z.enum(['pass', 'fail']).optional(),
  verdictWhy: z.string().max(1000).optional(),
});

export const DreamReportSchema = z.object({
  proposals: z.array(ProposalSchema).max(MAX_REPORT_PROPOSALS),
  sightings: z
    .array(
      z.object({
        note: line(500),
        task: line(200),
        quote: z.string().max(500),
      }),
    )
    .max(50),
});
export type DreamReport = z.infer<typeof DreamReportSchema> & {
  /** Proposals `readReport` left out as misshapen (or past the bound); they count as removed by the check. */
  dropped?: number;
};

/** The report's outline: each proposal is read on its own, so one misshapen proposal is dropped, not the report. */
const OutlineSchema = z.object({
  proposals: z.array(z.unknown()),
  sightings: DreamReportSchema.shape.sightings,
});

/**
 * Reads `<dataDir>/report.json`; a missing, unparsable or misshapen file is the same error. A proposal that does not
 * fit the schema, or one past the first 10, is left out and counted in `dropped`.
 */
export async function readReport(dataDir: string): Promise<DreamReport> {
  const failure = new Error('The dream left no readable report');
  let raw: string;
  try {
    raw = await fs.readFile(path.join(dataDir, 'report.json'), 'utf8');
  } catch {
    throw failure;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw failure;
  }
  const outline = OutlineSchema.safeParse(json);
  if (!outline.success) throw failure;
  const proposals: DreamReport['proposals'] = [];
  let dropped = 0;
  for (const raw of outline.data.proposals) {
    const p = ProposalSchema.safeParse(raw);
    if (p.success && proposals.length < MAX_REPORT_PROPOSALS)
      proposals.push(p.data);
    else dropped += 1;
  }
  return { proposals, sightings: outline.data.sightings, dropped };
}

/**
 * Splits changed paths into those inside an allowed folder and those outside. A folder `a/b` allows `a/b` and
 * `a/b/**`, not `a/bc`. Paths are compared exactly (git paths are case-sensitive) after separators become `/` and a
 * leading `./` goes. OpenCode's own configuration is always outside, whatever folder holds it. Returned paths are the
 * normalised ones.
 */
export function splitAllowed(
  changed: string[],
  folders: string[],
): { allowed: string[]; outside: string[] } {
  const roots = folders.map((f) => normalise(f).replace(/\/+$/, ''));
  const allowed: string[] = [];
  const outside: string[] = [];
  for (const c of changed) {
    const p = normalise(c);
    const escapes = p.startsWith('/') || p.split('/').includes('..');
    const inside =
      !escapes &&
      !isProtectedPath(p) &&
      roots.some(
        (r) => r !== '' && r !== '.' && (p === r || p.startsWith(`${r}/`)),
      );
    (inside ? allowed : outside).push(p);
  }
  return { allowed, outside };
}

type Proposal = DreamReport['proposals'][number];
interface DreamGroup {
  kind: DreamProposalKind;
  title: string;
  why: string;
  evidence: Proposal['evidence'];
  files: string[];
  conflict?: Proposal['conflict'];
  way?: string;
}

/** `first` was earlier in the report: its kind leads; title and why are capped like the schema's. */
const join = (first: DreamGroup, next: DreamGroup): DreamGroup => ({
  kind: first.kind,
  title: clip(`${first.title} + ${next.title}`, 200),
  why: clip(`${first.why} ${next.why}`.trim(), 1000),
  evidence: [...first.evidence, ...next.evidence],
  files: [...new Set([...first.files, ...next.files])],
  ...((first.way ?? next.way) ? { way: first.way ?? next.way } : {}),
});

/**
 * What to commit for one target: one group per passing proposal of that target's kinds, in report order, at most 3
 * (repo) or `MAX_BRAIN_PROPOSALS` (brain). Proposals sharing a file become one (titles joined with " + ", the first
 * one's kind). Files a proposal lists that did not change are dropped from it; a proposal left with no file is
 * removed, except a `conflict`, which writes no file and never merges with another. Allowed changed files no group
 * lists are `unlisted` (to be reverted). `removedByCheck` counts the proposals of the target that did not make it. A
 * proposal without a verdict counts as failed once a check run happened (`checked`, stated by the runner).
 */
export function groupProposals(
  report: DreamReport,
  allowedChanged: string[],
  checked: boolean,
  o: { target: 'repo' | 'brain' },
): { groups: DreamGroup[]; unlisted: string[]; removedByCheck: number } {
  const changed = new Set(allowedChanged.map(normalise));
  const cap = o.target === 'brain' ? MAX_BRAIN_PROPOSALS : MAX_PROPOSALS;
  let removed = 0;
  const kept: DreamGroup[] = [];
  for (const p of report.proposals) {
    if (isBrainKind(p.kind) !== (o.target === 'brain')) continue;
    const passes = checked ? p.verdict === 'pass' : p.verdict !== 'fail';
    const isConflict = p.kind === 'conflict';
    const files = isConflict
      ? []
      : [...new Set(p.files)].filter((f) => changed.has(f));
    const empty = isConflict ? !p.conflict : files.length === 0;
    if (!passes || empty || kept.length >= cap) {
      removed += 1;
      continue;
    }
    kept.push({
      kind: p.kind,
      title: p.title,
      why: p.why,
      evidence: p.evidence,
      files,
      ...(isConflict ? { conflict: p.conflict } : {}),
      ...(p.way ? { way: p.way } : {}),
    });
  }

  // Merge transitively until no two groups share a file; order is by earliest member. A conflict has no file.
  const groups: DreamGroup[] = [];
  for (const g of kept) {
    let merged = g;
    let at = groups.length;
    for (let i = groups.length - 1; i >= 0; i--) {
      if (!groups[i].files.some((f) => merged.files.includes(f))) continue;
      merged = join(groups[i], merged);
      groups.splice(i, 1);
      at = i;
    }
    groups.splice(at, 0, merged);
  }

  const listed = new Set(groups.flatMap((g) => g.files));
  const unlisted = [...changed].filter((f) => !listed.has(f));
  return { groups, unlisted, removedByCheck: removed };
}
