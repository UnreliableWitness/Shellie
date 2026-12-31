import { useState } from 'react';
import { STEPS, type LiveDesign } from '../../../shared/liveSteps';
import { plural } from '../../../shared/text';
import { api, tryInvoke } from '../../api';
import { useStore } from '../../store';
import { HelpTip } from '../ui';

/**
 * "Design this view" in the heading of the live view: asking an agent for the steps of what the app does, once, and
 * what somebody does with the answer.
 */
export function DesignBar({
  id,
  design,
  showsMade,
  onShow,
  onChanged,
}: {
  id: string;
  design: LiveDesign;
  /** The one that waits is on screen, not how it was. */
  showsMade: boolean;
  onShow: (made: boolean) => void;
  onChanged: () => void;
}) {
  const notify = useStore((s) => s.notify);
  const [isAsking, setIsAsking] = useState(false);
  const [wish, setWish] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const act = async (does: () => Promise<unknown>) => {
    setIsBusy(true);
    await tryInvoke(does, notify);
    setIsBusy(false);
    onChanged();
  };
  const { made, kept, work, since } = design;
  if (work)
    return (
      <p className="live-runs" role="status">
        <span>
          {work === 'running'
            ? 'An agent is designing this view…'
            : 'The design waits for the brain’s other work.'}
        </span>
        <button
          type="button"
          className="btn"
          disabled={isBusy}
          onClick={() => void act(() => api().invoke('live:design:stop', id))}
        >
          Stop
        </button>
      </p>
    );
  if (made)
    return (
      <p className="live-runs">
        <span>
          {showsMade
            ? 'This is the new design. Only you see it until you keep it.'
            : 'This is how it was.'}
        </span>
        {/* Beside how it was, "Keep it" could mean either. */}
        {showsMade && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isBusy}
              onClick={() =>
                void act(() => api().invoke('live:design:keep', id, made.at))
              }
            >
              Keep it
            </button>
            <button
              type="button"
              className="btn"
              disabled={isBusy}
              onClick={() =>
                void act(() => api().invoke('live:design:drop', id))
              }
            >
              Throw it away
            </button>
          </>
        )}
        <button
          type="button"
          className="btn"
          onClick={() => onShow(!showsMade)}
        >
          {showsMade ? 'Show how it was' : 'Show the new design'}
        </button>
      </p>
    );
  if (isAsking)
    return (
      <form
        className="live-runs live-ask"
        onSubmit={(e) => {
          e.preventDefault();
          setIsAsking(false);
          void act(() => api().invoke('live:design:start', id, wish));
          setWish('');
        }}
      >
        <span>
          {design.runsOn} reads once what runs here and what the brain says of
          it, and names the steps. It counts as brain work.
        </span>
        {kept && (
          <input
            className="field"
            aria-label="What should be different"
            placeholder="What should be different?"
            maxLength={STEPS.wish}
            value={wish}
            onChange={(e) => setWish(e.target.value)}
          />
        )}
        <button type="submit" className="btn btn-primary">
          Start
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => setIsAsking(false)}
        >
          Cancel
        </button>
      </form>
    );
  const changed = [
    since.services > 0 && `${plural(since.services, 'service')} came`,
    since.routes > 0 &&
      `${plural(since.routes, 'route')} went or got another name`,
  ].filter((x) => x !== false);
  return (
    <p className="live-runs">
      {design.problem && <span>{design.problem}</span>}
      {kept && changed.length > 0 && (
        <span>Since it was designed, {changed.join(' and ')}.</span>
      )}
      <button
        type="button"
        className="btn"
        disabled={!design.ready || isBusy}
        onClick={() => setIsAsking(true)}
      >
        {kept ? 'Design again' : 'Design this view'}
      </button>
      {kept && (
        <button
          type="button"
          className="btn"
          disabled={isBusy}
          onClick={() => void act(() => api().invoke('live:design:off', id))}
        >
          Take it off
        </button>
      )}
      {!design.ready && (
        <span>The brain’s skills are older: update them first.</span>
      )}
      <HelpTip label="Design this view">
        <p>
          An agent gives the steps of what the app does, like Order and Pay, and
          says which services and routes do each. It only gives names and an
          order: every figure is measured.
        </p>
        <p>
          A step counts the requests of all its parts, so what goes through two
          of its services counts in both. It is red when a part fails more than
          usual, amber when one is slower or silent.
        </p>
        <p>
          The line from a step to the next is only their order. Nobody measured
          how many go from one to the other. Press a step to go to what does it.
        </p>
      </HelpTip>
    </p>
  );
}
