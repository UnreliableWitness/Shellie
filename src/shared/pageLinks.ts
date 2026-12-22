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
