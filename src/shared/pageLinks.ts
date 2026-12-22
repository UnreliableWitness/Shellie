import { z } from 'zod';

/** Shellie's record of which repository a page was linked to, and why. The links themselves are on the pages. */
export const PAGE_LINKS_FILE = 'brain/page-links.json';

const ReasonSchema = z.object({
  reason: z.string(),
  quote: z.string().nullable().catch(null),
  at: z.string(),
  pass: z.string().nullable().catch(null),
});

/** A list read entry by entry: one malformed entry is dropped, the rest kept (a newer app's rows must not wipe ours). */
const lenientList = <T extends z.ZodTypeAny>(item: T) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((rows) =>
      rows.flatMap((r) => {
        const p = item.safeParse(r);
        return p.success ? [p.data as z.infer<T>] : [];
      }),
    );

/** A record read key by key, with the same rule. */
const lenientRecord = <T extends z.ZodTypeAny>(item: T) =>
  z
    .record(z.string(), z.unknown())
    .catch({})
    .transform((o) =>
      Object.fromEntries(
        Object.entries(o).flatMap(([k, v]) => {
          const p = item.safeParse(v);
          return p.success ? [[k, p.data as z.infer<T>]] : [];
        }),
      ),
    );

const PairSchema = z.object({ page: z.string(), repository: z.string() });

const PassSchema = z.object({
  id: z.string(),
  at: z.string(),
  repositories: z.array(z.string()).default([]),
  pages: z.array(z.string()).default([]),
  linked: z.array(PairSchema).default([]),
  // A value a newer app wrote reads as a pass that failed: over, never running.
  ended: z.enum(['running', 'done', 'stopped', 'failed']).catch('failed'),
  undone: z.boolean().default(false),
  /** The install id of the computer that runs the pass (`getInstallId`); null in a record from before it was kept. */
  computer: z.string().nullable().catch(null),
});

/** Every key is optional on read and unknown keys are kept, so a newer app's fields survive an older app's write. */
export const PageLinksFileSchema = z
  .object({
    reasons: lenientRecord(lenientRecord(ReasonSchema)).default({}),
    removed: lenientRecord(z.array(z.string())).default({}),
    answered: lenientList(z.string()).default([]),
    unsure: lenientList(PairSchema.extend({ reason: z.string() })).default([]),
    passes: lenientList(PassSchema).default([]),
  })
  .passthrough();
export type PageLinksFile = z.infer<typeof PageLinksFileSchema>;
export type PageLinkReason = z.infer<typeof ReasonSchema>;
export type PageLinksPass = z.infer<typeof PassSchema>;

/** At most this many characters in a link's reason or quote, and in an unsure question's reason. */
export const MAX_LINK_TEXT = 200;
/** The reason Shellie notes for a link a person confirmed. */
export const SAID_SO = 'You said so';

/** What the brain's Home shows about connecting pages to the parts (`brain:links:view`). */
export type PageLinksView = {
  /** "Connect your pages to the parts": shown when a pass is worth asking for; null otherwise. */
  offer: {
    /** Pages the pass would ask about. */
    pages: number;
    /** Repository pages ("parts") it would connect them to. */
    repositories: number;
    /** About how many tokens it takes, worked out from the pages' real length. */
    tokens: number;
    /** About how many euros at Haiku's price from Shellie's price table; null without a price. */
    euros: number | null;
  } | null;
  /** The pass running on this computer now, in pages looked at of the pass's pages; null when none runs here. */
  running: { done: number; total: number } | null;
  /** Another computer of a shared brain runs a pass now (started within the last 2 hours): no offer, no Start here. */
  runningElsewhere: boolean;
  /** The latest pass that ended; null when there is none. */
  last: {
    id: string;
    /** Pages it linked to one or more parts. */
    linked: number;
    /** Pages it looked at that are about something else. */
    other: number;
    /** Pages it was unsure about. */
    unsure: number;
    ended: 'done' | 'stopped' | 'failed';
    /** Whether Undo takes it back: it linked something, is not taken back already, and nothing runs. */
    canUndo: boolean;
    /** Taken back with Undo already. */
    undone: boolean;
  } | null;
  /** The questions Shellie was unsure about, waiting for a person's yes or no. */
  unsure: {
    page: string;
    title: string;
    repository: string;
    repositoryTitle: string;
    reason: string;
  }[];
  /** Why each page was linked to each repository page; a link without one was noted when the page was written. */
  reasons: Record<string, Record<string, string>>;
};
