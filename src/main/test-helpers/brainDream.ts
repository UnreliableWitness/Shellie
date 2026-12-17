import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type {
  DreamBrainPart,
  DreamConflict,
  DreamEvidence,
  DreamProposal,
} from '../../shared/dreams';
import { rebuildIndex } from '../brain/indexPage';
import { scaffoldBrain } from '../brain/scaffold';
import { brainCommitSubject, commitFiles } from '../dreams/dreamGit';
import { GitClient } from '../services/GitClient';
import { git } from './gitRepo';

export type BrainPageSpec = {
  id: string;
  title: string;
  /** Brain-relative, `wiki/...`. */
  file: string;
  text: string;
  kind?: DreamProposal['kind'];
  evidence?: DreamEvidence[];
};
export type BrainConflictSpec = {
  id: string;
  title: string;
  conflict: DreamConflict;
  evidence?: DreamEvidence[];
};

/** A scaffolded brain (named Acme) in `brainDir`, on main; `seed` files committed on main first. */
export async function makeBrain(
  brainDir: string,
  seed: Record<string, string> = {},
): Promise<void> {
  await scaffoldBrain(new GitClient(), brainDir, 'Acme');
  git(brainDir, 'config', 'core.autocrlf', 'false');
  const files = Object.keys(seed);
  if (files.length === 0) return;
  for (const [f, text] of Object.entries(seed)) {
    const abs = path.join(brainDir, ...f.split('/'));
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
  // The index as Shellie keeps it, so nothing is an outside edit afterwards.
  await rebuildIndex(brainDir, 'Acme');
  git(brainDir, 'add', '--', 'index.md', ...files);
  git(brainDir, 'commit', '-q', '-m', 'seed');
}

/**
 * The brain's worktree of a dream at `<dreamDir>/brain` on `branch`, from the brain's HEAD, with one `Brain: dream:`
 * commit per page; returns the brain part of the result and the brain proposals (pages, then conflicts).
 */
export async function brainDream(o: {
  brainDir: string;
  dreamDir: string;
  branch: string;
  note: string;
  pages: BrainPageSpec[];
  conflicts?: BrainConflictSpec[];
}): Promise<{ part: DreamBrainPart; proposals: DreamProposal[] }> {
  mkdirSync(o.dreamDir, { recursive: true });
  const base = git(o.brainDir, 'rev-parse', 'HEAD').trim();
  git(
    o.brainDir,
    'worktree',
    'add',
    '-q',
    '-b',
    o.branch,
    path.join(o.dreamDir, 'brain'),
    'HEAD',
  );
  const wt = realpathSync(path.join(o.dreamDir, 'brain'));
  const g = new GitClient();
  const proposals: DreamProposal[] = [];
  for (const p of o.pages) {
    const abs = path.join(wt, ...p.file.split('/'));
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, p.text);
    const commit = await commitFiles(g, wt, {
      files: [p.file],
      subject: brainCommitSubject(p.title),
      body: '',
      config: [],
    });
    proposals.push({
      id: p.id,
      kind: p.kind ?? 'new-page',
      title: p.title,
      why: `Why ${p.title}`,
      evidence: p.evidence ?? [],
      files: [p.file],
      commit,
      dropped: false,
      target: 'brain',
    });
  }
  for (const c of o.conflicts ?? [])
    proposals.push({
      id: c.id,
      kind: 'conflict',
      title: c.title,
      why: `Why ${c.title}`,
      evidence: c.evidence ?? [],
      files: [],
      commit: '',
      dropped: false,
      target: 'brain',
      conflict: c.conflict,
    });
  return {
    part: {
      brainId: 'b1',
      brainName: 'Acme',
      worktreePath: wt,
      branch: o.branch,
      baseSha: base,
      note: o.note,
      done: null,
    },
    proposals,
  };
}
