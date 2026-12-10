import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { baseOf } from '../bots/prepare';
import type { GitClient } from '../services/GitClient';
import { MAP_DIR } from '../../shared/brain';
import { secretValues } from './secrets';

/** In `.map/`: every file laid out, one per line, from the brain's root. */
export const MAP_FILES_LIST = 'FILES.txt';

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
  /(^|\/)(\.env(\..*)?|local\.settings\.json|[^/]*secrets?[^/]*|[^/]*\.(tfvars|pem|pfx|key|p12|keystore))$/i;
/** A name that could leave the folder it is laid out in, on any system: never read. */
// oxlint-disable-next-line no-control-regex
const UNSAFE = /[\\:\u0000-\u001f]|^\/|(^|\/)\.\.(\/|$)/;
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
  !UNSAFE.test(p) &&
  !SKIP_DIR.test(p) &&
  !NEVER.test(p) &&
  COUNTS.some((re) => re.test(p));

/** Whether a setting's name says it holds a secret. Wide on purpose: a name lost to the map costs less than a key kept. */
const secretName = (name: string) =>
  /passw|passwd|pwd|secret|token|credential|connection[-_]?string|sas[-_]?(token|key|url)|(^|[-_.])sas([-_.]|$)|(^|[-_.])pass$|key$/i.test(
    name,
  );
const GONE = '[removed]';
/** A value that only opens a block: the secret, if any, is on a later line. */
const OPENS = /^["']?[{[|>]?[-+]?\s*$/;
/** `"Password": "…"`, `- DB_PASSWORD=…`, `param adminPassword string = '…'`, `ARG NPM_TOKEN=…`: the rest of the line is the value. */
const SETTING_LINE =
  /^(\s*(?:-\s+)?(?:(?:param|var|ARG|ENV|export|set)\s+)?["']?)([\w.-]+)(["']?(?:\s+\w+)?\s*[:=]\s*)(.+?)(,?\s*)$/;
/** `ENV API_TOKEN value` */
const ENV_LINE = /^(\s*ENV\s+)([\w.-]+)(\s+)(\S.*)$/;
/** A setting anywhere in a line (`{"a":1,"Password":"x"}`, `Server=sql;Pwd=x;`): the value ends at the next separator. */
const SETTING_INLINE =
  /(["']?)([A-Za-z_][\w.-]*)\1(\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,;&}"'{[]+)/g;
/** The lines after a secret's name on which its `value` may stand (`"adminPassword": {` / `"value": "…"`). */
const VALUE_WITHIN = 4;
const VALUE_LINE =
  /^(\s*["']?(?:value|default|defaultValue)["']?\s*[:=]\s*)(.+?)(,?\s*)$/i;
/** A line that names something without giving its value: `- name: DB_PASSWORD`, `variable "db_password" {`. */
const NAMES_ONLY =
  /^\s*(?:-\s+)?(?:["']?name["']?\s*[:=]\s*["']?([\w.-]+)["']?\s*,?|(?:variable|secret|param|output)\s+["']?([\w.-]+)["']?\s*\{|["']?([\w.-]+)["']?\s*[:=]\s*\{)\s*$/i;
const URL_LOGIN = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@:"']*:[^\s/@"']+@/gi;
const FLAG =
  /(--?[\w-]*(?:pass(?:word)?|token|secret|api-?key|access-?key)[\w-]*)([ =])(\S+)/gi;
const AUTH = /(Authorization["']?\s*[:=]\s*["']?(?:Basic|Bearer)\s+)[^\s"']+/gi;
/** A private key, whole or cut off by the size limit. */
const PEM =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const SECRET_KIND = /^kind:\s*["']?(Sealed)?Secret["']?\s*$/m;

/**
 * The text as it may lie in the brain's folder for a job: every value that looks like a secret is gone, and so is
 * the value of every setting whose name says it holds one. The names stay: that a part has a connection is what
 * the map wants to know; what the connection's password is, it never does. By names and shapes, so not a
 * guarantee: a secret under an innocent name in a form not listed here stays.
 */
export function scrubbed(text: string): string {
  // A Kubernetes Secret holds nothing else.
  if (SECRET_KIND.test(text)) return '[removed: a file of secrets]\n';
  let out = text.replace(PEM, GONE);
  for (const v of secretValues(out)) out = out.split(v).join(GONE);
  let within = 0;
  return out
    .split('\n')
    .map((raw) => {
      let line = raw
        .replace(URL_LOGIN, `$1${GONE}@`)
        .replace(FLAG, `$1$2${GONE}`)
        .replace(AUTH, `$1${GONE}`);
      if (within > 0) {
        within--;
        line = line.replace(VALUE_LINE, `$1"${GONE}"$3`);
      }
      const named = NAMES_ONLY.exec(line);
      if (named && secretName(named[1] ?? named[2] ?? named[3]))
        within = VALUE_WITHIN;
      const env = ENV_LINE.exec(line);
      if (env && secretName(env[2]))
        return `${env[1]}${env[2]}${env[3]}${GONE}`;
      const whole = SETTING_LINE.exec(line);
      if (whole && secretName(whole[2])) {
        if (OPENS.test(whole[4])) {
          within = VALUE_WITHIN;
          return line;
        }
        return `${whole[1]}${whole[2]}${whole[3]}"${GONE}"${whole[5]}`;
      }
      return line.replace(
        SETTING_INLINE,
        (all, q: string, name: string, eq: string) =>
          secretName(name) ? `${q}${name}${q}${eq}"${GONE}"` : all,
      );
    })
    .join('\n');
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
/**
 * The folder each repository is laid out in, which is also the name it is cited and recorded by: its own name
 * made plain (letters, digits, `.`, `-`, `_`), and made different from the others' whatever the letter case.
 */
export function mapNames(repos: readonly MapRepo[]): string[] {
  const taken = new Set<string>();
  return repos.map((r) => {
    let base =
      r.name
        .normalize('NFKD')
        .replace(/[^\w.-]+/g, '-')
        .replace(/^[.-]+|[.-]+$/g, '') || 'repo';
    if (RESERVED.test(base)) base = `repo-${base}`;
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}-${n}`;
    taken.add(name.toLowerCase());
    return name;
  });
}

const depth = (p: string) => p.split('/').length;

/** Where each repository's base branch is, as fetched now (or as last fetched); one that is not there is left out. */
export async function repoCommits(
  git: Git,
  repos: readonly MapRepo[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const names = mapNames(repos);
  for (const [i, r] of repos.entries()) {
    if (!fs.existsSync(r.path)) continue;
    const base = await baseOf(git, r.path, r.baseBranch).catch(() => null);
    if (base) out[names[i]] = base.sha;
  }
  return out;
}

export type Gathered = {
  /** What was copied, `name` being the folder it is in (`mapNames`): `left` is how many counting files the limit kept out. */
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
  const laid: string[] = [];
  const names = mapNames(repos);
  for (const [i, r] of repos.entries()) {
    const name = names[i];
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
      .filter((p) => p && isMapFile(p))
      .sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1));
    const root = path.resolve(dest, name);
    let files = 0;
    let failed = 0;
    for (const p of all) {
      if (files >= limits.filesPerRepo || total >= limits.totalBytes) break;
      const text = await git
        .run(r.path, ['show', `${base.sha}:${p}`])
        .catch(() => null);
      // A binary file, or one git could not give: not for the map.
      if (text === null || text.includes('\0')) continue;
      const cut =
        text.length > limits.fileBytes
          ? `${text.slice(0, limits.fileBytes)}\n[cut here: the file is longer]\n`
          : text;
      const to = path.resolve(root, ...p.split('/'));
      // Never outside the repository's own folder, whatever the name.
      if (!to.startsWith(root + path.sep)) continue;
      try {
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.writeFile(to, scrubbed(cut));
      } catch {
        // A name this system cannot hold (reserved, or a file where a folder must be): the rest is still read.
        failed++;
        continue;
      }
      laid.push(`${MAP_DIR}/${name}/${p}`);
      total += cut.length;
      files++;
    }
    got.repos.push({
      name,
      commit: base.sha,
      files,
      left: all.length - files,
    });
    if (failed)
      got.notes.push(
        `${failed} ${failed === 1 ? 'file' : 'files'} of ${r.name} could not be laid out`,
      );
    if (!base.fetched) got.notes.push(`${r.name} was read as last fetched`);
  }
  // The agent's way in: a git-ignored folder is not something its search tools list.
  if (laid.length) {
    await fsp.mkdir(dest, { recursive: true });
    await fsp.writeFile(
      path.join(dest, MAP_FILES_LIST),
      `${laid.sort().join('\n')}\n`,
    );
  }
  return got;
}
