import type { AskProgress } from '../../../shared/askProgress';

/** How many steps a job took so far: those kept and those only counted. */
export const stepCount = (p: AskProgress | undefined) =>
  p ? p.earlier + p.steps.length : 0;
