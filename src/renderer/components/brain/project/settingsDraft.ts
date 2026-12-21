/** The pure part of editing a repository's settings on its card: the draft, what it saves, and Load again. */
import {
  SETTINGS_KEYS,
  type PageSettings,
} from '../../../../shared/projectPages';

/** The page's settings while a person edits them: run commands as rows, so a name can be typed. */
export type SettingsDraft = Omit<PageSettings, 'runCommands'> & {
  runCommands?: { name: string; command: string }[];
};

export const draftOfSettings = (s: PageSettings | null): SettingsDraft => ({
  ...s,
  runCommands:
    s?.runCommands &&
    Object.entries(s.runCommands).map(([name, command]) => ({ name, command })),
});

const filled = (v: string[]) => v.filter((x) => x.trim() !== '');

/**
 * The settings a draft saves: commands exactly as typed, empty rows and empty branch fields left out; or (`problem`)
 * what is wrong with a run command's name.
 */
export function settingsOfDraft(
  d: SettingsDraft,
): { ok: true; settings: PageSettings } | { ok: false; problem: string } {
  const out: PageSettings = {};
  if (d.baseBranch?.trim()) out.baseBranch = d.baseBranch.trim();
  if (d.branchName?.trim()) out.branchName = d.branchName.trim();
  if (d.copyFiles) out.copyFiles = filled(d.copyFiles);
  if (d.copyAgentConfig !== undefined) out.copyAgentConfig = d.copyAgentConfig;
  if (d.setupCommands) out.setupCommands = filled(d.setupCommands);
  if (d.runCommands) {
    const runs = new Map<string, string>();
    for (const { name: typed, command } of d.runCommands) {
      const name = typed.trim();
      if (!name && !command.trim()) continue;
      if (!name) return { ok: false, problem: 'Give each run command a name.' };
      if (runs.has(name))
        return {
          ok: false,
          problem: `Two run commands are named ${name}. Give each its own name.`,
        };
      runs.set(name, command);
    }
    out.runCommands = Object.fromEntries(runs);
  }
  if (d.agentPackages !== undefined) out.agentPackages = d.agentPackages;
  if (d.reviewCollapse) out.reviewCollapse = filled(d.reviewCollapse);
  return { ok: true, settings: out };
}

/** Compared as saved: the order of commands counts, the order of runs does not. */
const written = (v: unknown) =>
  JSON.stringify(
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))
      : (v ?? null),
  );

export const sameSettings = (
  a: PageSettings | null,
  b: PageSettings | null,
): boolean => SETTINGS_KEYS.every((k) => written(a?.[k]) === written(b?.[k]));

/**
 * Load again: what the person changed since `base` laid over the page as it is now (`fresh`); run commands per run.
 */
export function relaySettings(
  base: PageSettings | null,
  mine: PageSettings,
  fresh: PageSettings | null,
): PageSettings {
  const out: Record<string, unknown> = {};
  for (const k of SETTINGS_KEYS) {
    const changed = written(base?.[k]) !== written(mine[k]);
    let v: unknown = changed ? mine[k] : fresh?.[k];
    if (changed && k === 'runCommands' && mine[k] && fresh?.[k]) {
      const was = base?.runCommands ?? {};
      const runs = new Map(Object.entries(fresh.runCommands!));
      const now = mine.runCommands!;
      for (const name of new Set([...Object.keys(was), ...Object.keys(now)])) {
        if (was[name] === now[name]) continue;
        if (now[name] === undefined) runs.delete(name);
        else runs.set(name, now[name]);
      }
      v = Object.fromEntries(runs);
    }
    if (v !== undefined) out[k] = v;
  }
  return out as PageSettings;
}
