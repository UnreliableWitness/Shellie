import { z } from 'zod';

/** Shellie's record of which repository a page was linked to, and why. The links themselves are on the pages. */
export const PAGE_LINKS_FILE = 'brain/page-links.json';

const ReasonSchema = z.object({
  reason: z.string(),
  quote: z.string().nullable().catch(null),
  at: z.string(),
  pass: z.string().nullable().catch(null),
});

const PairSchema = z.object({ page: z.string(), repository: z.string() });

const PassSchema = z.object({
  id: z.string(),
  at: z.string(),
  repositories: z.array(z.string()).default([]),
  pages: z.array(z.string()).default([]),
  linked: z.array(PairSchema).default([]),
  ended: z.enum(['running', 'done', 'stopped', 'failed']),
  undone: z.boolean().default(false),
});

/** Every key is optional on read and unknown keys are kept, so a newer app's fields survive an older app's write. */
export const PageLinksFileSchema = z
  .object({
    reasons: z
      .record(z.string(), z.record(z.string(), ReasonSchema))
      .default({}),
    removed: z.record(z.string(), z.array(z.string())).default({}),
    answered: z.array(z.string()).default([]),
    unsure: z.array(PairSchema.extend({ reason: z.string() })).default([]),
    passes: z.array(PassSchema).default([]),
  })
  .passthrough();
export type PageLinksFile = z.infer<typeof PageLinksFileSchema>;
export type PageLinkReason = z.infer<typeof ReasonSchema>;
export type PageLinksPass = z.infer<typeof PassSchema>;
