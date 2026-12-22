/**
 * A pass of connecting pages to the parts as the runner and the record see it: the batch a `link` job is, the jobs
 * still to come of a pass, and ending a pass in `brain/page-links.json`.
 */
import { z } from 'zod';
import type { BrainJob } from '../../../shared/brain';
import { PAGE_LINKS_FILE, type PageLinksFile } from '../../../shared/pageLinks';
import type { GitClient } from '../../services/GitClient';
import { LINKS_ENDED_MESSAGE } from '../brainCommits';
import { commitPaths } from '../ontology/hooks';
import { readPageLinks, writePageLinks } from './record';

/** A `link` job's own input: its pass and its pages. */
const LinkJobInputSchema = z.object({
  pass: z.string().min(1),
  pages: z.array(z.string()).min(1),
});
export type LinkJobInput = z.infer<typeof LinkJobInputSchema>;

/** The pass and pages of a `link` job; null for any other job, or one whose input cannot be read. */
export function linkJobInput(
  job: Pick<BrainJob, 'kind' | 'input'>,
): LinkJobInput | null {
  if (job.kind !== 'link') return null;
  try {
    const r = LinkJobInputSchema.safeParse(JSON.parse(job.input ?? ''));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

const WAITING = new Set(['queued', 'paused', 'running']);

/** The `link` jobs of the pass (any pass when null) that wait or run. */
export const pendingLinkJobs = (
  jobs: readonly BrainJob[],
  pass: string | null = null,
): BrainJob[] =>
  jobs.filter((j) => {
    if (j.kind !== 'link' || !WAITING.has(j.status)) return false;
    return pass === null || linkJobInput(j)?.pass === pass;
  });

/**
 * The record with each pass that still reads running but has no job here waiting or running (a quit ended it, or it
 * failed before its record was written) read as stopped: true when one was.
 */
export function closeStalePasses(
  f: PageLinksFile,
  jobs: readonly BrainJob[],
): boolean {
  let changed = false;
  for (const p of f.passes)
    if (p.ended === 'running' && !pendingLinkJobs(jobs, p.id).length) {
      p.ended = 'stopped';
      changed = true;
    }
  return changed;
}

/**
 * Ends the pass in the record (`stopped` or `failed`) and commits the record alone. Nothing when the pass is not
 * there or no longer running. Run with the brain's git held (`withBrainGit`).
 */
export async function endPass(
  git: Pick<GitClient, 'run'>,
  dir: string,
  pass: string,
  ended: 'stopped' | 'failed',
): Promise<boolean> {
  const f = await readPageLinks(dir);
  const p = f.passes.find((x) => x.id === pass);
  if (!p || p.ended !== 'running') return false;
  p.ended = ended;
  await writePageLinks(dir, f);
  await commitPaths(git, dir, [PAGE_LINKS_FILE], LINKS_ENDED_MESSAGE);
  return true;
}
