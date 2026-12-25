import type { DayLimit } from '../../../../shared/dayLimit';
import { useEffect, useState, type ReactNode } from 'react';
import { plural } from '../../../../shared/text';
import { track } from '../../../telemetry';
import { HelpTip } from '../../ui';
import { isLater, putLater, putSeen, seenPass } from './linksLater';
import { aboutTokens, shareOfLimit } from './linksWords';
import type { PageLinks } from './usePageLinks';

/** The brains whose offer was shown in this session: it is told once. */
export const offered = new Set<string>();

/**
 * One line when a call did not work: main's sentence, with Try again, or with Close when it is one of Shellie's own
 * refusals (asking again would change nothing).
 */
export function LinksFailed({ links }: { links: PageLinks }) {
  return (
    <p className="bhome-none" role="alert">
      {links.message ?? 'That did not work.'}{' '}
      {links.refused ? (
        <button type="button" className="link" onClick={links.dismiss}>
          Close
        </button>
      ) : (
        <button type="button" className="link" onClick={links.retry}>
          Try again
        </button>
      )}
    </p>
  );
}

/**
 * "Connect your pages to the parts" in Home's column, in the three states of the mock: the offer, the pass running
 * and the pass done (until the person closes it).
 */
export function ConnectCard({
  brainId,
  limit,
  links,
  onLook,
  onUpdateSkills,
}: {
  brainId: string;
  limit: DayLimit;
  links: PageLinks;
  /** Opens the questions Shellie was unsure about. */
  onLook(): void;
  /** Opens where the brain's skills are updated (as the Project and Ontology views do). */
  onUpdateSkills(): void;
}) {
  const { view } = links;
  // Remembered per brain on this computer; a number that changes draws the card again.
  const [, redraw] = useState(0);
  const offer = view?.offer ?? null;
  const showOffer =
    offer !== null && !view?.runningElsewhere && !isLater(brainId, offer);
  const pages = offer?.pages;
  const repositories = offer?.repositories;
  // An offer that asks for Update skills first is not the offer: telemetry hears of it once the skills can run it.
  const ready = view?.ready ?? false;
  useEffect(() => {
    if (!showOffer || !ready || pages === undefined || offered.has(brainId))
      return;
    offered.add(brainId);
    track('brain.links', {
      action: 'offered',
      pages,
      repositories: repositories ?? 0,
    });
  }, [showOffer, ready, brainId, pages, repositories]);

  if (!view) return links.failed ? <Wrapped links={links} /> : null;
  if (view.runningElsewhere)
    return (
      <section className="bhome-card bhome-connect">
        <p className="muted bhome-none" role="status">
          Another computer is connecting this brain's pages to the parts.
        </p>
      </section>
    );
  const { running, last } = view;
  const closed = last !== null && seenPass(brainId) === last.id;

  if (running) {
    const { done, total } = running;
    return (
      <Wrapped links={links}>
        <h2>Connecting your pages</h2>
        <progress
          className="bhome-progress"
          aria-label="Progress"
          value={done}
          max={Math.max(total, 1)}
          aria-valuenow={done}
          aria-valuemax={total}
        />
        <p className="muted" role="status">
          {`${done} of ${plural(total, 'page')}`}
        </p>
        <p className="muted">
          You can go on working. The lines appear as Shellie reads.
        </p>
        <div>
          <button
            type="button"
            className="link"
            onClick={links.stop}
            disabled={links.busy}
          >
            Stop
          </button>
        </div>
      </Wrapped>
    );
  }

  if (last && !closed) {
    const close = () => {
      putSeen(brainId, last.id);
      redraw((n) => n + 1);
    };
    if (last.undone)
      return (
        <Wrapped links={links}>
          <p role="status">Taken back.</p>
          <div>
            <button type="button" className="link" onClick={close}>
              Close
            </button>
          </div>
        </Wrapped>
      );
    const unsure = last.unsure;
    return (
      <Wrapped links={links}>
        <h2>
          {last.ended === 'done'
            ? 'Your pages are connected'
            : last.ended === 'stopped'
              ? 'Connecting your pages stopped'
              : 'Connecting your pages did not finish'}
        </h2>
        <ul className="bhome-counts">
          <li>
            <strong>{last.linked}</strong>{' '}
            {last.linked === 1 ? 'page belongs' : 'pages belong'} with one or
            more parts
          </li>
          <li>
            <strong>{last.other}</strong> {last.other === 1 ? 'is' : 'are'}{' '}
            about something else, such as people or agreements
          </li>
          <li>
            <strong>{unsure}</strong> Shellie was unsure about.{' '}
            {view.unsure.length > 0 && (
              <button type="button" className="link" onClick={onLook}>
                Look at them
              </button>
            )}
          </li>
        </ul>
        {last.ended === 'done' ? (
          <p className="muted" role="status">
            New pages get this by themselves from now on. Click a part to see
            its pages, and why.
          </p>
        ) : (
          <p className="muted">
            What was read stays. You can connect the rest later.
          </p>
        )}
        <div className="bhome-connect-actions">
          {last.canUndo && (
            <button
              type="button"
              className="link"
              disabled={links.busy}
              onClick={() => links.undo(last.id)}
            >
              Undo
            </button>
          )}
          <button type="button" className="link" onClick={close}>
            Close
          </button>
        </div>
      </Wrapped>
    );
  }

  if (!showOffer || !offer)
    return links.failed ? <Wrapped links={links} /> : null;
  // Skills older than the `link` skill: Start would be refused, so the card asks for Update skills instead.
  if (!view.ready)
    return (
      <Wrapped links={links}>
        <p className="muted">
          Update the brain's skills to connect your pages to the parts.
        </p>
        <div>
          <button type="button" className="btn" onClick={onUpdateSkills}>
            Update skills
          </button>
        </div>
      </Wrapped>
    );
  return (
    <Wrapped links={links}>
      <div>
        <h2>Connect your pages to the parts</h2>
        <p className="bhome-connect-lead">
          The brain knows {plural(offer.repositories, 'part')} and{' '}
          {plural(offer.pages, 'page')} to look at, but not yet which belongs
          with which. Shellie can read the pages once and note it.
        </p>
      </div>
      <p className="muted">
        It helps your agents find the right page, and it draws the lines in the
        sky.
      </p>
      <div className="bhome-connect-cost">
        <span>
          {aboutTokens(offer.tokens)}
          {limit.kind === 'tokens' &&
            `, ${shareOfLimit(offer.tokens, limit.perDay)}`}
        </span>
        <HelpTip label="what the figure counts">
          <p>
            Worked out from the length of the pages Shellie will read, at
            Haiku's price. The real figure shows in the brain's Activity
            afterwards.
          </p>
          <p>It counts for the brain, not for a task.</p>
        </HelpTip>
      </div>
      <div className="bhome-connect-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={links.busy}
          onClick={links.start}
        >
          Connect them
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            putLater(brainId, offer);
            redraw((n) => n + 1);
          }}
        >
          Not now
        </button>
      </div>
    </Wrapped>
  );
}

function Wrapped({
  links,
  children,
}: {
  links: PageLinks;
  children?: ReactNode;
}) {
  return (
    <section className="bhome-card bhome-connect">
      {children}
      {links.failed && <LinksFailed links={links} />}
    </section>
  );
}
