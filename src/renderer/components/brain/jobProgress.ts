import { useEffect, useState } from 'react';
import type { AskProgress } from '../../../shared/askProgress';
import { api } from '../../api';

/**
 * What the brain's running jobs are doing (`brain:jobProgress`), by job id: the steps their agent took so far. Only
 * what arrives while the component is up; main says it again with each new step (at most once a second).
 */
export function useJobProgress(
  brainId: string,
): ReadonlyMap<string, AskProgress> {
  const [byJob, setByJob] = useState<ReadonlyMap<string, AskProgress>>(
    () => new Map(),
  );
  useEffect(
    () =>
      api().on('brain:jobProgress', ({ brainId: id, jobId, ...p }) => {
        if (id !== brainId) return;
        setByJob((m) => new Map(m).set(jobId, p));
      }),
    [brainId],
  );
  return byJob;
}

/** How many steps a job took so far: those kept and those only counted. */
export const stepCount = (p: AskProgress | undefined) =>
  p ? p.earlier + p.steps.length : 0;
