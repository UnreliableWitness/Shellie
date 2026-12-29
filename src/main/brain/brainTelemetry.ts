import type { BrainJob } from '../../shared/brain';
import type { AzureReadResult } from '../../shared/brainAzure';
import type { TelemetryProps } from '../../shared/telemetry';
import { AdoError } from '../services/AdoClient';
import { listedPages } from './brainCommits';
import { NoConnectionError } from './share/join';

/** A size in kB as a coarse bucket, never the exact number. */
export function sizeBucket(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 10) return '<10';
  if (kb < 100) return '10-100';
  if (kb < 1000) return '100-1000';
  return '>1000';
}

export function imagesBucket(n: number): string {
  if (n === 0) return '0';
  if (n <= 10) return '1-10';
  return '>10';
}

export function pagesBucket(n: number): string {
  if (n === 0) return '0';
  if (n <= 10) return '1-10';
  if (n <= 100) return '11-100';
  return '>100';
}

/** The runner's onChange: one `brain.job` event per job that finished (done or failed): kind, duration, and a failure's reason. */
export function jobTelemetry(
  event: (name: string, props?: TelemetryProps) => void,
): (jobs: BrainJob[]) => void {
  const seen = new Set<string>();
  return (jobs) => {
    for (const j of jobs) {
      if ((j.status !== 'done' && j.status !== 'failed') || seen.has(j.id))
        continue;
      seen.add(j.id);
      const ms =
        j.startedAt && j.endedAt
          ? Date.parse(j.endedAt) - Date.parse(j.startedAt)
          : 0;
      event('brain.job', {
        kind: j.kind,
        outcome: j.status === 'done' ? 'ok' : 'failed',
        ms,
        // Why a failed job failed: the kind of reason, never its text.
        ...(j.status === 'failed' ? { reason: j.reason ?? 'other' } : {}),
      });
    }
  };
}

/** A failed join for `brain.join`: no connection for the project, access refused, or anything else. */
export function joinOutcome(e: unknown): 'noConnection' | 'denied' | 'failed' {
  if (e instanceof NoConnectionError) return 'noConnection';
  if (e instanceof AdoError && e.kind === 'unauthorized') return 'denied';
  return 'failed';
}

/** `brain.azure.read`: how a read went, in counts only (never an environment, subscription, group or resource name). */
export function azureReadProps(
  r: AzureReadResult,
  ms: number,
  by: 'button' | 'scheduler',
): TelemetryProps {
  const sum = (f: (e: AzureReadResult['environments'][number]) => number) =>
    r.environments.reduce((n, e) => n + f(e), 0);
  return {
    ok: r.ok,
    problem: r.problem ?? 'none',
    environments: r.environments.length,
    resources: sum((e) => e.resources),
    changed: sum((e) => e.changed + e.added + e.removed),
    trafficOn: sum((e) => (e.traffic ? 1 : 0)),
    trafficFailed: sum((e) => (e.traffic?.notRefreshed ? 1 : 0)),
    services: sum((e) => e.traffic?.services ?? 0),
    ms,
    by,
  };
}

/** `brain.ontology` for an accept: candidates added (`kept`) and not added (`dropped`, skipped ones too). Counts only. */
export function ontologyAcceptProps(
  decisions: Record<string, string>,
  skipped: { name: string; reason: string }[],
): TelemetryProps {
  const keep = new Set(
    Object.keys(decisions).filter((n) => decisions[n] === 'keep'),
  );
  const notAdded = skipped.filter((s) => keep.has(s.name)).length;
  return {
    action: 'accepted',
    kept: keep.size - notAdded,
    dropped: Object.keys(decisions).length - keep.size + notAdded,
  };
}

/** `brain.ontology` for a finished ontology job: `proposed`, or `applied` with the pages it was given; null otherwise. */
export function ontologyJobProps(j: BrainJob): TelemetryProps | null {
  if (j.kind !== 'ontology' || j.status !== 'done') return null;
  if (j.target !== 'apply') return { action: 'proposed' };
  return { action: 'applied', pages: listedPages(j.input)?.length ?? 0 };
}

/**
 * `brain.project` for a save of the project and repository pages: the repositories saved by role, pages made and pages
 * changed. Counts only: never a page, repository or address.
 */
export function projectSavedProps(r: {
  created: number;
  changed: number;
  roles: Record<'work' | 'reference' | 'sample', number>;
}): TelemetryProps {
  return {
    action: 'saved',
    work: r.roles.work,
    reference: r.roles.reference,
    sample: r.roles.sample,
    created: r.created,
    changed: r.changed,
  };
}
