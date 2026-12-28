/**
 * The work item tags bots read and write. Azure DevOps keeps tags as one string, `a; b`, and matches
 * them whatever their case; people type them by hand, so nothing here trusts case or spacing.
 */
export const BOT_TAGS = {
  /** A computer is working on the item. */
  claim: 'triaging',
  done: 'triaged',
  /** Tried and left alone; no computer takes the item until a person asks. */
  failed: 'triage-failed',
} as const;

/** The Brain keeper's tags on a closed work item: the same three roles as Triage's, under names of its own. */
export const KEEPER_TAGS = {
  claim: 'brain-checking',
  done: 'brain-checked',
  failed: 'brain-check-failed',
} as const;

/** The Implementer's tags on a triaged work item, for the lock on a check. */
export const IMPLEMENTER_TAGS: KindTags = {
  claim: 'implementer-checking',
  done: 'implementer-checked',
  failed: 'implementer-check-failed',
};

/** What a check came to, and that work on the item is under way. */
export const IMPLEMENTER_MARKS = {
  asked: 'implementer-asked',
  clear: 'implementer-clear',
  working: 'implementer-working',
} as const;

export type BotSize = 's' | 'm' | 'l';
export type BotRisk = 'low' | 'medium' | 'high';

const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

export function parseTags(field: unknown): string[] {
  if (typeof field !== 'string') return [];
  return field
    .split(';')
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

export function formatTags(tags: string[]): string {
  return tags.join('; ');
}

export function hasTag(tags: string[], tag: string): boolean {
  return tags.some((t) => same(t, tag));
}

/** Whether the tags hold every one of `all` and none of `none`. */
export function carriesTags(
  tags: string[],
  o: { all: string[]; none: string[] },
): boolean {
  return (
    o.all.every((t) => hasTag(tags, t)) && !o.none.some((t) => hasTag(tags, t))
  );
}

const without = (tags: string[], tag: string) =>
  tags.filter((t) => !same(t, tag));
const withTag = (tags: string[], tag: string) =>
  hasTag(tags, tag) ? tags : [...tags, tag];

function valueOf<T extends string>(
  tags: readonly string[],
  prefix: string,
  values: readonly T[],
): T | null {
  for (const t of tags) {
    const lower = t.trim().toLowerCase();
    if (!lower.startsWith(prefix)) continue;
    const v = values.find((x) => x === lower.slice(prefix.length));
    if (v) return v;
  }
  return null;
}

export function sizeOf(tags: readonly string[]): BotSize | null {
  return valueOf(tags, 'size-', ['s', 'm', 'l']);
}

export function riskOf(tags: string[]): BotRisk | null {
  return valueOf(tags, 'risk-', ['low', 'medium', 'high']);
}

export type KindTags = { claim: string; done: string; failed: string };

/** A custom bot's three tags, named after the bot: `scope-guard-checking`, `-checked`, `-check-failed`. */
export const customTags = (id: string): KindTags => ({
  claim: `${id}-checking`,
  done: `${id}-checked`,
  failed: `${id}-check-failed`,
});

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A kind's claim, done and failed tags, and what is done with them. A claim is two tags: the kind's claim tag
 * (`triaging`), and a mark no other claim has (`triaging-3fa9c1`). The mark is what makes the claim safe: of two
 * computers that send the very same tags at the same moment, Azure DevOps was seen to accept both (the second as
 * "nothing to change"); with a mark each, it refuses one.
 */
export function tagOps(t: KindTags) {
  const mark = new RegExp(`^${escaped(t.claim)}-[0-9a-f]{6}$`, 'i');
  const claimMark = (token: string) => `${t.claim}-${token}`;
  const withoutClaim = (tags: string[]) =>
    without(tags, t.claim).filter((x) => !mark.test(x.trim()));
  const withoutFailed = (tags: string[]) => without(tags, t.failed);
  return {
    tags: t,
    claimMark,
    withClaim: (tags: string[], token: string) => [
      ...withTag(withoutClaim(tags), t.claim),
      claimMark(token),
    ],
    withoutClaim,
    /** The claim marks of this kind on these tags, as written. */
    claimMarks: (tags: string[]) => tags.filter((x) => mark.test(x.trim())),
    /**
     * Whether the claim on these tags is the one made with `token`. Two computers' marks can both be on an item
     * (GitHub merges two label writes at the same moment; Azure DevOps was seen to accept both): of those the
     * smallest wins, which every computer works out the same from the same tags.
     */
    claimIs: (tags: string[], token: string) => {
      if (!hasTag(tags, t.claim)) return false;
      const marks = tags
        .filter((x) => mark.test(x.trim()))
        .map((x) => x.trim().toLowerCase())
        .sort();
      return marks[0] === claimMark(token).toLowerCase();
    },
    /** Only this computer's mark comes off: the claim tag and the winner's mark stay. */
    withoutMark: (tags: string[], token: string) =>
      without(tags, claimMark(token)),
    withFailed: (tags: string[]) => withTag(withoutClaim(tags), t.failed),
    withoutFailed,
    /** Finished: the claim and any failure come off, the done tag goes on. */
    withDone: (tags: string[]) =>
      withTag(withoutFailed(withoutClaim(tags)), t.done),
  };
}
export type TagOps = ReturnType<typeof tagOps>;
export const TRIAGE_OPS = tagOps(BOT_TAGS);
export const KEEPER_OPS = tagOps(KEEPER_TAGS);
export const IMPLEMENTER_OPS = tagOps(IMPLEMENTER_TAGS);

/**
 * The hold of a build on its item: `implementer-working` and a mark of that build's own (`implementer-working-3fa9c1`),
 * as a check has. Only the computer with the build knows the mark; every other sees that the item is somebody's. It
 * never goes stale: the unfinished work is on one computer.
 */
export const WORKING_OPS = tagOps({
  ...IMPLEMENTER_TAGS,
  claim: IMPLEMENTER_MARKS.working,
});

/**
 * The tags of an item after the Implementer's check: the claim comes off, and what an earlier check came to is
 * replaced. That is an answered question, or any of the three when a person posts a try.
 */
export function withCheck(
  tags: string[],
  outcome: 'asked' | 'clear' | 'failed',
): string[] {
  const mark =
    outcome === 'failed' ? IMPLEMENTER_TAGS.failed : IMPLEMENTER_MARKS[outcome];
  return withTag(
    CHECK_MARKS.filter((m) => m !== mark).reduce(
      without,
      IMPLEMENTER_OPS.withoutClaim(tags),
    ),
    mark,
  );
}

/**
 * What a check of the Implementer can come to on an item, and what Try again takes off. `implementer-working` is none
 * of them, on purpose: an item that is being built stays so until its build lets go of it.
 */
export const CHECK_MARKS = [
  IMPLEMENTER_TAGS.failed,
  IMPLEMENTER_MARKS.asked,
  IMPLEMENTER_MARKS.clear,
];

/** The item as the Implementer never saw it, for a fresh check: what a check came to comes off. */
export const withoutCheck = (tags: string[]): string[] =>
  CHECK_MARKS.reduce(without, tags);

/** The item in the hands of the build with this mark: its check's claim and all a check came to are replaced. */
export const withWorking = (tags: string[], token: string): string[] =>
  WORKING_OPS.withClaim(
    withoutCheck(IMPLEMENTER_OPS.withoutClaim(tags)),
    token,
  );

/** The build let go of the item. `back`: the marks of the check that were on it before (`Build.marks`). */
export const withoutWorking = (
  tags: string[],
  back: readonly string[] = [],
): string[] => back.reduce(withTag, WORKING_OPS.withoutClaim(tags));

/** The build is over for the bot: a pull request is open, a person took over (`done`), or it is stuck (`failed`). */
export const withBuildEnd = (
  tags: string[],
  end: 'done' | 'failed',
): string[] => {
  const free = withoutCheck(WORKING_OPS.withoutClaim(tags));
  return end === 'done'
    ? WORKING_OPS.withDone(free)
    : WORKING_OPS.withFailed(free);
};

/**
 * The tags of a bot, or of a stored run's bot; a run without a kind is Triage's. The Security auditor marks nothing in
 * the tracker: callers leave it out, or it would be taken for Triage.
 */
export const kindTags = (b: { kind?: string; id: string }): KindTags =>
  b.kind === 'custom'
    ? customTags(b.id)
    : b.kind === 'keeper'
      ? KEEPER_TAGS
      : b.kind === 'implementer'
        ? IMPLEMENTER_TAGS
        : BOT_TAGS;

export const { claimMark, withClaim, withoutClaim, claimIs } = TRIAGE_OPS;

/**
 * Whether a tag is one computer's claim mark under one of `claims`, the exact claim tags of bot kinds: Triage's
 * `triaging-3fa9c1`, the keeper's `brain-checking-3fa9c1`, a custom bot's `scope-guard-checking-3fa9c1`. Each is
 * made for one claim only. A person's `double-checking-abcdef` is none, unless `double-checking` is a bot's claim.
 */
export function isClaimMark(tag: string, claims: Iterable<string>): boolean {
  const m = /^(.+)-[0-9a-f]{6}$/i.exec(tag.trim());
  if (!m) return false;
  for (const c of claims) if (same(m[1], c)) return true;
  return false;
}

/** The claim tags of the built-in kinds. A custom bot's (`<id>-checking`) is known by the bot's id. */
export const KIND_CLAIMS: readonly string[] = [
  BOT_TAGS.claim,
  KEEPER_TAGS.claim,
  IMPLEMENTER_TAGS.claim,
  IMPLEMENTER_MARKS.working,
];

/** The tags of a triaged item. A size or risk that is already there was set by a person and stays. */
export function withTriage(
  tags: string[],
  r: { size: BotSize; risk: BotRisk },
): string[] {
  let out = withTag(withoutFailed(withoutClaim(tags)), BOT_TAGS.done);
  if (sizeOf(out) === null) out = [...out, `size-${r.size}`];
  if (riskOf(out) === null) out = [...out, `risk-${r.risk}`];
  return out;
}

export const { withFailed, withoutFailed } = TRIAGE_OPS;
