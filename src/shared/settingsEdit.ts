/** What the settings form drops when a person saves, and the fields that differ by that alone. Pure. */
import { SETTINGS_KEYS, type PageSettings } from './projectPages';

/** The entries of a list with something in them, exactly as typed. */
export const filled = (v: string[]) => v.filter((x) => x.trim() !== '');

/** Compared as saved: the order of commands counts, the order of runs does not. */
export const written = (v: unknown): string =>
  JSON.stringify(
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))
      : (v ?? null),
  );

/** A setting compared exactly: the order of commands counts, a run's name and command both count. */
export function sameExact(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(norm)
      : v && typeof v === 'object'
        ? Object.keys(v)
            .sort()
            .map((k) => [k, norm((v as Record<string, unknown>)[k])])
        : (v ?? null);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** A page's settings as the form would save them untouched. Agent packages are ticked, never typed: as they are. */
function cleaned(s: PageSettings): PageSettings {
  const out = { ...s };
  for (const k of ['baseBranch', 'branchName'] as const)
    if (s[k] !== undefined) out[k] = s[k].trim() || undefined;
  for (const k of ['copyFiles', 'setupCommands', 'reviewCollapse'] as const)
    if (s[k]) out[k] = filled(s[k]);
  if (s.runCommands)
    out.runCommands = Object.fromEntries(
      Object.entries(s.runCommands)
        .map(([name, command]) => [name.trim(), command] as const)
        .filter(([name, command]) => name || command.trim()),
    );
  return out;
}

/**
 * `next` with every field that differs from `base` only by the form's clean-up (blank entries dropped) as `base` has
 * it: the person did not touch it, so it is no change to save, and no command to accept.
 */
export function keepUntouched(
  base: PageSettings | null,
  next: PageSettings,
): PageSettings {
  const was = base ?? {};
  const a = cleaned(was);
  const b = cleaned(next);
  const out: Record<string, unknown> = {};
  for (const k of SETTINGS_KEYS) {
    const v = written(a[k]) === written(b[k]) ? was[k] : next[k];
    if (v !== undefined) out[k] = v;
  }
  return out as PageSettings;
}
