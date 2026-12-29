import { LINE_DAYS, type LineStage } from '../shared/line';

export const LINE_STAGE: Record<LineStage, string> = {
  'to-size': 'To size',
  sized: 'Sized',
  building: 'Being built',
  review: 'In review',
  merged: 'Merged',
};

/** What the counts of the line are made of. */
export function LineCounts() {
  return (
    <>
      The stages come from the tracker and from the tasks on this computer. Open
      items count when they were made in the last {LINE_DAYS.items} days.
    </>
  );
}
