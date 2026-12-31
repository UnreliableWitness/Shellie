import fs from 'node:fs/promises';
import path from 'node:path';
import { BRAIN_AGENT } from '../../../shared/brainAgent';
import { agentRules, covers, patterns } from '../../attention/opencodePlugin';
import { splitFrontmatter } from '../../brain/pages';
import { isInside } from '../../paths';

/**
 * The skills and helpers of the repositories themselves, most of them put there by agent packages (apm). A builder
 * loads no configuration of a repository, so Shellie hands it these two, and only these: a helper gets the rules of the
 * builder's own helper, never more than those, whatever its file says.
 */
export type Rules = Record<
  string,
  'allow' | 'deny' | Record<string, 'allow' | 'deny'>
>;

export type PackageAgent = {
  name: string;
  description: string | null;
  prompt: string;
  /** What its file says it may, in OpenCode's words. */
  own: Record<string, unknown> | null;
};

const AGENT_FOLDERS = ['.opencode/agent', '.opencode/agents'];
const SKILL_FOLDERS = [
  '.agents/skills',
  '.claude/skills',
  '.opencode/skill',
  '.opencode/skills',
];

/** OpenCode's own agents and the brain's helper. What begins with `shellie-` is taken too. */
const TAKEN = [
  BRAIN_AGENT,
  'build',
  'plan',
  'general',
  'explore',
  'title',
  'summary',
  'compaction',
];
/** It becomes a file's name and a pattern in the rules. */
const NAME = /^\w[\w-]*(\/\w[\w-]*)*$/;

/** The real path of what lies in the worktree; null for what is not there, or is a link to elsewhere. */
async function within(worktree: string, rel: string): Promise<string | null> {
  try {
    const real = await fs.realpath(path.join(worktree, rel));
    return isInside(await fs.realpath(worktree), real) ? real : null;
  } catch {
    return null;
  }
}

/** The folders with skills. */
export async function packageSkills(worktrees: string[]): Promise<string[]> {
  const all = await Promise.all(
    worktrees.flatMap((w) => SKILL_FOLDERS.map((f) => within(w, f))),
  );
  return [...new Set(all.filter((f) => f !== null))];
}

/** The helpers, by name; of two with one name the first counts. */
export async function packageAgents(
  worktrees: string[],
): Promise<PackageAgent[]> {
  const found = new Map<string, PackageAgent>();
  for (const w of worktrees)
    for (const folder of AGENT_FOLDERS) {
      const files = await fs
        .readdir(path.join(w, folder), { recursive: true })
        .catch((): string[] => []);
      for (const f of files.sort()) {
        const name = f.slice(0, -3).split(path.sep).join('/');
        if (
          !f.endsWith('.md') ||
          !NAME.test(name) ||
          name.startsWith('shellie-') ||
          TAKEN.includes(name) ||
          found.has(name)
        )
          continue;
        const file = await within(w, path.join(folder, f));
        const text = file && (await fs.readFile(file, 'utf8').catch(() => ''));
        if (!text) continue;
        const { data, body } = splitFrontmatter(text);
        // One a person talks to, or one that is turned off.
        if (data?.mode === 'primary' || data?.disable === true) continue;
        found.set(name, {
          name,
          description:
            typeof data?.description === 'string' ? data.description : null,
          prompt: body.trim(),
          own: agentRules(data),
        });
      }
    }
  return [...found.values()];
}

/** The rules a helper of a package works under: `most`, less what its own file denies it. Nobody is there to be asked. */
export function narrowed(most: Rules, own: PackageAgent['own']): Rules {
  if (!own) return most;
  const out: Rules = {};
  for (const [tool, rule] of Object.entries(most)) {
    out[tool] = rule;
    if (tool === '*' || rule === 'deny') continue;
    // The last rule that fits counts, so each one goes to the end.
    const theirs = new Map<string, 'allow' | 'deny'>();
    for (const [key, v] of Object.entries(own))
      if (covers(key, tool))
        for (const [pattern, action] of Object.entries(patterns(v))) {
          theirs.delete(pattern);
          theirs.set(pattern, action === 'allow' ? 'allow' : 'deny');
        }
    if (theirs.size === 0) continue;
    const denies = (rules: [string, unknown][]) =>
      rules.filter(([, a]) => a === 'deny') as [string, 'deny'][];
    const [last, action] = [...theirs].at(-1)!;
    if (last === '*') {
      if (action === 'deny') out[tool] = 'deny';
      continue;
    }
    // Only what it names, or all but what it names.
    const [first, then] =
      theirs.get('*') === 'deny'
        ? [[...theirs], denies(Object.entries(patterns(rule)))]
        : [
            Object.entries(patterns(rule)) as [string, 'allow' | 'deny'][],
            denies([...theirs]),
          ];
    const all = new Map(first);
    for (const [pattern] of then) all.delete(pattern);
    out[tool] = Object.fromEntries([...all, ...then]);
  }
  // One tool of a server, which `most` names by the server.
  for (const [key, v] of Object.entries(own))
    if (v !== 'allow' && !Object.keys(most).some((t) => covers(key, t)))
      out[key] = 'deny';
  return out;
}

/** The file OpenCode reads it from. It may nothing by itself: the guard puts the rules in. */
export const agentFile = (a: PackageAgent, model: string): string =>
  [
    '---',
    // JSON is YAML too, and what a description holds cannot end it.
    ...(a.description ? [`description: ${JSON.stringify(a.description)}`] : []),
    'mode: subagent',
    `model: ${JSON.stringify(model)}`,
    'permission:',
    '  "*": deny',
    '---',
    '',
    a.prompt,
    '',
  ].join('\n');
