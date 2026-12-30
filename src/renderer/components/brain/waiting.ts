import type { BrainJob, BrainSourceRow } from '../../../shared/brain';
import { isAzureFile } from '../../../shared/brainAzure';
import { isWaysRecord } from '../../../shared/ways';

/**
 * The sources the Add view lists as waiting: not captured yet, not a DevOps wiki mirror page, not read from Azure, not
 * the record of ways.
 */
export function waitingSources(sources: BrainSourceRow[]): BrainSourceRow[] {
  return sources.filter(
    (s) =>
      !s.captured &&
      !s.path.startsWith('sources/wiki/') &&
      !isAzureFile(s.path) &&
      !isWaysRecord(s.path),
  );
}

/** The newest capture job for a path; `jobs` is newest first. */
function newestCapture(path: string, jobs: BrainJob[]): BrainJob | undefined {
  return jobs.find((j) => j.kind === 'capture' && j.source === path);
}

/** Whether a capture for the path is in flight (queued, running, or paused by the cap): main counts all three, so it is not queued again. */
export function captureInFlight(path: string, jobs: BrainJob[]): boolean {
  const status = newestCapture(path, jobs)?.status;
  return status === 'queued' || status === 'running' || status === 'paused';
}

/** The Add tab's badge: waiting sources with no capture in flight (queued, running, or paused by the cap). */
export function badgeCount(
  sources: BrainSourceRow[],
  jobs: BrainJob[],
  /** Answer sources a settle will read: in flight, not waiting. */
  exclude: string[] = [],
): number {
  const skip = new Set(exclude);
  return waitingSources(sources).filter(
    (s) => !skip.has(s.path) && !captureInFlight(s.path, jobs),
  ).length;
}
