import { z } from 'zod';
import type { PageSettings } from './projectPages';

export const DEFAULT_BRANCH_TEMPLATE = '{type}/{id}-{slug}';

const listOrString = z.union([
  z.string().transform((s) => [s]),
  z.array(z.string()),
]);

/** The shape of `.shellie.yml`; shared so the renderer can validate an edited proposal. */
export const ShellieYmlSchema = z.strictObject({
  /** Absent: the repo's own default branch (`GitClient.defaultBaseRef`), not a fixed `main`. */
  base: z.string().optional(),
  branch: z.string().default(DEFAULT_BRANCH_TEMPLATE),
  copy: listOrString.default([]),
  copyAgentConfig: z.boolean().default(true),
  setup: listOrString.optional(),
  run: z.record(z.string(), z.string()).default({}),
  apm: z.union([z.literal(false), listOrString]).optional(),
  review: z.strictObject({ collapse: listOrString.default([]) }).optional(),
});

/** The page fields for what a parsed `.shellie.yml` sets, never its defaults; null when it is not a valid one. */
export function pageSettingsOfYml(doc: unknown): PageSettings | null {
  const parsed = ShellieYmlSchema.safeParse(doc ?? {});
  if (!parsed.success) return null;
  const d = parsed.data;
  const set = (doc ?? {}) as Record<string, unknown>;
  const all: Record<string, [string, unknown]> = {
    base: ['baseBranch', d.base],
    branch: ['branchName', d.branch],
    copy: ['copyFiles', d.copy],
    copyAgentConfig: ['copyAgentConfig', d.copyAgentConfig],
    setup: ['setupCommands', d.setup],
    run: ['runCommands', d.run],
    apm: ['agentPackages', d.apm],
    review: ['reviewCollapse', d.review?.collapse],
  };
  return Object.fromEntries(
    Object.entries(all).flatMap(([k, [field, value]]) =>
      set[k] === undefined ? [] : [[field, value]],
    ),
  ) as PageSettings;
}
