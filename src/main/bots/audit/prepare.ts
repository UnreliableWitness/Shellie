import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { holds } from '../../../shared/botAudit';
import { placeBrain, type BrainFiles } from '../brainFolder';
import {
  brainPage,
  freshFolders,
  inside,
  linesIn,
  placeRepos,
  repoFolder,
  spelled,
  type Git,
} from '../prepare';
import type { Folder } from '../run/driver';
import { filesAt } from './trees';

/**
 * What the Security auditor's agent gets to read for one run, and where it may write: Triage's run folder
 * (`../prepare.ts`) with no work item. Every repo of the project is there: what guards one part often stands in
 * another.
 */
export type AuditFolder = Folder & {
  /** The repos that are there, by folder name (`namedRepos`). */
  repos: string[];
  /** What the person should know: a repo that was left out or could not be fetched. */
  notes: string[];
  /** What of the brain is there beyond `index.md` and `wiki/`. */
  brain: BrainFiles;
  /** The commit each repo was read at. */
  commits: Record<string, string>;
  hasPage: (page: string) => boolean;
  /** The file's line count; null when it is not a file inside that repo, spelled as git has it. */
  fileLines: (repo: string, file: string) => number | null;
  /** As `fileLines`, only git's spelling: parts are matched to files and trees by it. `''` is the repo itself. */
  hasFolder: (repo: string, folder: string) => boolean;
};

/**
 * Each repo under its folder name, which is how parts and findings know it: given against all repos before it, so
 * that it stays the same when one of them cannot be read.
 */
export function namedRepos(
  repos: { name: string; path: string }[],
): { name: string; path: string }[] {
  const taken: string[] = [];
  return repos.map((repo) => {
    const name = repoFolder(repo.name, taken);
    taken.push(name);
    return { name, path: repo.path };
  });
}

export async function prepareAudit(
  d: { git: Git; baseBranch: (repo: { path: string }) => Promise<string> },
  o: {
    /** `<userData>/bots/<project>`, Triage's too: repos are not checked out twice, and one bot runs at a time. */
    root: string;
    brainDir: string;
    repos: { name: string; path: string }[];
    /** What describes the part, for the closest brain pages. */
    texts: string[];
    /** Pages of the brain (`wiki/x.md`) that are not to count: they are not there, nor named in a list. */
    without?: string[];
    signal?: AbortSignal;
  },
): Promise<AuditFolder> {
  const { work, out, reposDir, hooks } = await freshFolders(o.root);
  const brain = path.join(work, 'brain');
  const { sources, ontology, related, ways } = await placeBrain({
    brainDir: o.brainDir,
    dest: brain,
    texts: o.texts,
    prefix: 'brain/',
    without: o.without,
  });
  const named = namedRepos(o.repos);
  const {
    placed: there,
    commits,
    notes,
  } = await placeRepos(d, {
    reposDir,
    hooks,
    // Notes call a repo by the project's name for it.
    repos: o.repos.map((repo, i) => ({ ...repo, folder: named[i].name })),
    signal: o.signal,
  });
  // A submodule is an empty folder here and no tree to git: not a folder a part can be about.
  const submodules = new Map<string, string[]>();
  const placed: string[] = [];
  for (const name of there) {
    const dir = path.join(reposDir, name);
    try {
      const files = await filesAt(d.git, dir, commits[name], o.signal);
      submodules.set(
        name,
        files.filter((f) => f.submodule).map((f) => f.file),
      );
      placed.push(name);
    } catch {
      if (o.signal?.aborted) throw new Error('stopped');
      // Such as a listing too large for git's output on Windows: left out as any repo that cannot be read.
      const i = named.findIndex((r) => r.name === name);
      notes.push(`${o.repos[i].name} could not be read`);
      delete commits[name];
      await fsp.rm(dir, { recursive: true, force: true });
    }
  }
  /** The real path of a file or folder of a placed repo, asked for under exactly git's name for it. */
  const found = (repo: string, rel: string): string | null => {
    if (!placed.includes(repo)) return null;
    const dir = path.join(reposDir, repo);
    const real = inside(dir, rel);
    return real !== null && spelled(dir, real, rel) ? real : null;
  };
  return {
    work,
    out,
    repos: placed,
    notes,
    brain: { sources, ontology, related, ways },
    commits,
    hasPage: (p) => brainPage(brain, p) !== null,
    fileLines: (repo, file) =>
      found(repo, file) === null ? null : linesIn(reposDir, placed, repo, file),
    hasFolder: (repo, folder) => {
      if (folder === '') return placed.includes(repo);
      if (submodules.get(repo)?.some((s) => holds(s, folder))) return false;
      const real = found(repo, folder);
      return real !== null && fs.statSync(real).isDirectory();
    },
  };
}
