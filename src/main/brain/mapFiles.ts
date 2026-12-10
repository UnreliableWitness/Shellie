import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { baseOf } from '../bots/prepare';
import type { GitClient } from '../services/GitClient';
import { secretValues } from './secrets';

/** A repository of the brain's project, as the map pass needs it. */
export type MapRepo = { name: string; path: string; baseBranch: string };
type Git = Pick<GitClient, 'run' | 'fetch'>;

export const MAP_LIMITS = {
  /** Files copied per repository; the ones nearest its root first. */
  filesPerRepo: 120,
  /** A file longer than this is cut. */
  fileBytes: 60_000,
  /** All repositories together. */
  totalBytes: 3_000_000,
};

/** Folders nothing of ours is in. */
const SKIP_DIR =
  /(^|\/)(node_modules|vendor|dist|build|out|bin|obj|target|\.git|\.terraform|\.venv|venv|__pycache__)\//;
/** Never copied, whatever else matches: where secrets live. */
const NEVER =
  /(^|\/)(\.env(\..*)?|local\.settings\.json|secrets?\.[^/]*|[^/]*\.(tfvars|pem|pfx|key|p12|keystore))$/i;
/** The files that say what is deployed, where, and what talks to what. */
const COUNTS = [
  /\.(bicep|bicepparam|tf)$/i,
  /(^|\/)(docker-)?compose[^/]*\.ya?ml$/i,
  /(^|\/)Dockerfile[^/]*$/i,
  /(^|\/)azure-pipelines[^/]*\.ya?ml$/i,
  /^\.github\/workflows\/[^/]+\.ya?ml$/i,
  /(^|\/)[^/]*parameters[^/]*\.json$/i,
  /(^|\/)azuredeploy[^/]*\.json$/i,
  /(^|\/)appsettings[^/]*\.json$/i,
  /(^|\/)host\.json$/i,
  /(^|\/)(Chart|values[^/]*)\.ya?ml$/i,
  /(^|\/)(k8s|kubernetes|manifests|deploy|helm)\/[^/]+\.ya?ml$/i,
  /^azure\.ya?ml$/i,
  /^README\.md$/i,
];

/** Whether a repository file (forward slashes, from its root) is one the map pass reads. */
export const isMapFile = (p: string): boolean =>
  !SKIP_DIR.test(`${p}`) && !NEVER.test(p) && COUNTS.some((re) => re.test(p));

/** A line that names a setting which holds a secret: `"Password": "…"`, `apiKey = …`, `- name: X_TOKEN`'s value. */
const SECRET_SETTING =
  /^(\s*["']?[\w.-]*(password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|connection[-_]?strings?|credential|sas)[\w.-]*["']?\s*[:=]\s*)(?!\s*[{[]?\s*$)(.+?)(,?\s*)$/i;

/**
 * The text as it may lie in the brain's folder for a job: every value that looks like a secret is gone, and so is
 * the value of every setting whose name says it holds one. The names stay: that a part has a connection is what
 * the map wants to know; what the connection's password is, it never does.
 */
export function scrubbed(text: string): string {
  let out = text;
  for (const v of secretValues(text)) out = out.split(v).join('[removed]');
  return out
    .split('\n')
    .map((line) => line.replace(SECRET_SETTING, '$1"[removed]"$4'))
    .join('\n');
}

const safeName = (name: string) => /^[\w][\w .-]*$/.test(name);
const depth = (p: string) => p.split('/').length;

/** Where each repository's base branch is, as fetched now (or as last fetched); one that is not there is left out. */
export async function repoCommits(
  git: Git,
  repos: readonly MapRepo[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const r of repos) {
    if (!safeName(r.name) || !fs.existsSync(r.path)) continue;
    const base = await baseOf(git, r.path, r.baseBranch).catch(() => null);
    if (base) out[r.name] = base.sha;
  }
  return out;
}

export type Gathered = {
  /** What was copied: `left` is how many counting files the limit kept out. */
  repos: { name: string; commit: string; files: number; left: number }[];
  /** What the person should know: a repository that was left out. */
  notes: string[];
};

/**
 * Copies the files that say how the system is built out of each repository, as committed on its base branch, into
 * `dest/<repository>/<path>`, scrubbed. Read with git from the main clone: the colleague's checkout is not touched
 * and what is only in their working folder is not read.
 */
export async function gatherMapFiles(
  git: Git,
  repos: readonly MapRepo[],
  dest: string,
  limits = MAP_LIMITS,
): Promise<Gathered> {
  const got: Gathered = { repos: [], notes: [] };
  let total = 0;
  for (const r of repos) {
    if (!safeName(r.name)) continue;
    if (!fs.existsSync(r.path)) {
      got.notes.push(`${r.name} is not on this computer`);
      continue;
    }
    const base = await baseOf(git, r.path, r.baseBranch).catch(() => null);
    if (!base) {
      got.notes.push(`${r.name} could not be read`);
      continue;
    }
    const listed = await git
      .run(r.path, ['ls-tree', '-r', '--name-only', '-z', base.sha])
      .catch(() => '');
    const all = listed
      .split('\0')
      .filter((p) => p && isMapFile(p) && !p.split('/').includes('..'))
      .sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1));
    const take = all.slice(0, limits.filesPerRepo);
    let files = 0;
    for (const p of take) {
      if (total >= limits.totalBytes) break;
      const text = await git
        .run(r.path, ['show', `${base.sha}:${p}`])
        .catch(() => null);
      // A binary file, or one git could not give: not for the map.
      if (text === null || text.includes('\0')) continue;
      const cut =
        text.length > limits.fileBytes
          ? `${text.slice(0, limits.fileBytes)}\n[cut here: the file is longer]\n`
          : text;
      const to = path.join(dest, r.name, ...p.split('/'));
      await fsp.mkdir(path.dirname(to), { recursive: true });
      await fsp.writeFile(to, scrubbed(cut));
      total += cut.length;
      files++;
    }
    got.repos.push({
      name: r.name,
      commit: base.sha,
      files,
      left: all.length - files,
    });
    if (!base.fetched) got.notes.push(`${r.name} was read as last fetched`);
  }
  return got;
}
