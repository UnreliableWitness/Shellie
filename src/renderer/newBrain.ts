import type { Screen } from './store';

/** The page that makes a brain, for one project; every "New brain" outside the first start leads here. */
export const newBrain = (connectionId: string): Screen => ({
  kind: 'brain-new',
  from: 'settings',
  connectionId,
});
