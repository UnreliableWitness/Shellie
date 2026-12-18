import type { ReactNode } from 'react';
import { useStore } from '../../../store';
import type { GuideStep } from '../guide/guideSteps';

/** The steps once the brain is joined: what was checked stays ticked, and nothing is asked any more. */
export const joinedSteps = (steps: GuideStep[]): GuideStep[] =>
  steps.map((s) => ({
    id: s.id,
    title: s.title,
    state: s.state === 'done' || s.id === 'join' ? 'done' : 'todo',
  }));

/** Said under a guide for the very brain the person joined. */
export function JoinedBrain({
  brainId,
  children,
}: {
  brainId: string;
  children?: ReactNode;
}) {
  const go = useStore((s) => s.go);
  return (
    <div className="share-result">
      <p>You have joined this brain.</p>
      <div className="share-row">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => go({ kind: 'brain', brainId })}
        >
          Open the brain
        </button>
        {children}
      </div>
    </div>
  );
}
