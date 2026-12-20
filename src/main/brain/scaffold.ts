import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import { isFile } from '../fsRetry';
import type { GitClient } from '../services/GitClient';
import { CREATED_MESSAGE } from './brainCommits';
import { withBrainGit } from './gitMutex';
import { absPath } from './paths';
import {
  asMovedOwnModule,
  isOwnProjectModuleText,
  managedTemplateFiles,
  PROJECT_MODULE_PATH,
  TEMPLATES_VERSION,
  templateFiles,
} from './templates';

const SKILLS = ['capture', 'sync', 'lint', 'digest'];

/** Skill files an earlier version wrote and the app no longer has: an update removes them. `/map` came with the system map (v13-v15). */
const RETIRED_TEMPLATE_PATHS = [
  '.claude/skills/map/SKILL.md',
  '.opencode/command/map.md',
];

async function writeAll(
  dir: string,
  files: { path: string; content: string }[],
) {
  for (const f of files) {
    await fs.mkdir(path.dirname(absPath(dir, f.path)), { recursive: true });
    await fs.writeFile(absPath(dir, f.path), f.content);
  }
}

/** Create the folder, write the templates, `git init` on main and make the first commit. */
export async function scaffoldBrain(
  git: GitClient,
  dir: string,
  name: string,
): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await writeAll(dir, [
    ...templateFiles(name),
    { path: 'sources/.gitkeep', content: '' },
    { path: 'wiki/.gitkeep', content: '' },
  ]);
  await withBrainGit(dir, async () => {
    await git.run(dir, ['init', '-b', 'main']);
    await git.run(dir, ['config', 'user.name', 'Shellie']);
    await git.run(dir, ['config', 'user.email', 'shellie@localhost']);
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-m', CREATED_MESSAGE]);
  });
}

/** True when SCHEMA.md and the four skills are there. */
export async function isBrainFolder(dir: string): Promise<boolean> {
  const needed = [
    'SCHEMA.md',
    ...SKILLS.map((s) => `.claude/skills/${s}/SKILL.md`),
  ];
  return (await Promise.all(needed.map((p) => isFile(absPath(dir, p))))).every(
    Boolean,
  );
}

/**
 * Writes a brain's own module text that was found at Shellie's project module path to `ontology/brain.yaml` (or
 * `brain-2.yaml` and on when that is taken), renamed to match, and returns the path written. Pages need no change:
 * kinds are matched by name.
 */
export async function keepOwnProjectModule(
  dir: string,
  text: string,
): Promise<string> {
  let name = 'brain';
  for (let n = 2; await isFile(absPath(dir, `ontology/${name}.yaml`)); n++)
    name = `brain-${n}`;
  const rel = `ontology/${name}.yaml`;
  await fs.writeFile(absPath(dir, rel), asMovedOwnModule(text, name));
  return rel;
}

/** The kinds and relations a module text names; none when it cannot be read. */
function moduleNames(text: string): Set<string> {
  try {
    const m = parse(text) as {
      types?: Record<string, unknown>;
      relations?: Record<string, unknown>;
    } | null;
    return new Set([
      ...Object.keys(m?.types ?? {}),
      ...Object.keys(m?.relations ?? {}),
    ]);
  } catch {
    return new Set();
  }
}

/**
 * Where an own module from Shellie's project module path was already moved to: the first `ontology/brain.yaml`,
 * `brain-2.yaml` and on that names a kind or relation the text names too (a colleague's update moved the same
 * module). Null when there is none, so the text is unrelated to every module there.
 */
export async function movedOwnProjectModule(
  dir: string,
  text: string,
): Promise<{ path: string; text: string } | null> {
  const names = moduleNames(text);
  for (let n = 1; ; n++) {
    const rel = `ontology/${n === 1 ? 'brain' : `brain-${n}`}.yaml`;
    const there = await fs
      .readFile(absPath(dir, rel), 'utf8')
      .catch(() => null);
    if (there === null) return null;
    if ([...moduleNames(there)].some((x) => names.has(x)))
      return { path: rel, text: there };
  }
}

/** A brain's own module at Shellie's project module path (a brain named "Shellie Project" before v20), moved off it. */
async function moveOwnProjectModule(dir: string): Promise<string[]> {
  const text = await fs
    .readFile(absPath(dir, PROJECT_MODULE_PATH), 'utf8')
    .catch(() => null);
  if (text === null || !isOwnProjectModuleText(text)) return [];
  return [await keepOwnProjectModule(dir, text)];
}

export async function templateDiff(
  dir: string,
  name: string,
): Promise<{ path: string; status: 'same' | 'changed' | 'missing' }[]> {
  return Promise.all(
    managedTemplateFiles(name).map(async (f) => {
      try {
        const current = await fs.readFile(absPath(dir, f.path), 'utf8');
        return {
          path: f.path,
          status:
            current === f.content ? ('same' as const) : ('changed' as const),
        };
      } catch {
        return { path: f.path, status: 'missing' as const };
      }
    }),
  );
}

/** Overwrite the given managed template paths and commit. Other paths (seeded files, anything else) are ignored. */
export async function applyTemplates(
  git: GitClient,
  dir: string,
  name: string,
  paths: string[],
): Promise<void> {
  const wanted = new Set(paths);
  // A brain's own module at Shellie's project module path is moved off it and Shellie's written there, in this
  // commit, whichever paths were chosen: the brain's version goes up with it, and must not while the own text sits there.
  const moved = await moveOwnProjectModule(dir);
  if (moved.length > 0) wanted.add(PROJECT_MODULE_PATH);
  const files = managedTemplateFiles(name).filter((f) => wanted.has(f.path));
  await writeAll(dir, files);
  const retired: string[] = [];
  for (const p of RETIRED_TEMPLATE_PATHS) {
    if (!(await isFile(absPath(dir, p)))) continue;
    await fs.rm(absPath(dir, p));
    retired.push(p);
  }
  const written = [...files.map((f) => f.path), ...moved, ...retired];
  await withBrainGit(dir, async () => {
    await git.run(dir, ['add', '-A', '--', ...written]);
    // Only the template files: nothing else staged in the brain lands in this commit.
    await git.run(dir, [
      'commit',
      '--allow-empty',
      '-m',
      `Brain: update skills to v${TEMPLATES_VERSION}`,
      ...(written.length ? ['--', ...written] : []),
    ]);
  });
}
