/**
 * What every OpenCode run without a person gets in its inline config, whatever it is for. A person's own terminals and
 * tabs do not: there OpenCode works as they set it.
 *
 * `snapshot`: what OpenCode keeps to be able to undo; nothing of Shellie's reads that. `lsp` and `formatter`: programs it starts for the files it opens or changes.
 */
export const UNATTENDED = {
  snapshot: false,
  lsp: false,
  formatter: false,
} as const;

/** `.git` in every letter case: OpenCode's rules look at the case where a disk may not. */
const GIT_NAMES = Array.from(
  { length: 8 },
  (_, i) =>
    `.${[...'git'].map((c, bit) => (i & (1 << bit) ? c.toUpperCase() : c)).join('')}`,
);

/** `edit` rules that close names at any depth. They go last: the last rule that fits wins. */
export const denyNames = (names: readonly string[]): Record<string, 'deny'> =>
  Object.fromEntries(
    names
      .flatMap((n) => [n, `${n}/**`, `**/${n}`, `**/${n}/**`])
      .map((g) => [g, 'deny' as const]),
  );

/** Git's own files. */
export const DENY_GIT: Record<string, 'deny'> = denyNames(GIT_NAMES);
