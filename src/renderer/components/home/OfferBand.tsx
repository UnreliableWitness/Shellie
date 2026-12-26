import { useState } from 'react';
import type { HomeSnapshot } from '../../../shared/home';
import { OFFER_IDS, type OfferId } from '../../../shared/usage';
import { taskConnectionId } from '../../../shared/workspaces';
import { saveSettings, tryInvoke } from '../../api';
import { offerNow } from '../../home/offers';
import { useUpNext } from '../../home/useUpNext';
import { activeConnection, useStore } from '../../store';
import { track } from '../../telemetry';
import { useBots } from '../bots/useBots';
import { useDreams } from '../dreams/useDreams';

/** Home's offer: one feature, one line, one button. Either button is an answer, and an answered offer never returns. */
export function OfferBand({ snapshot }: { snapshot: HomeSnapshot | null }) {
  const answers = useStore((s) => s.settings?.offersAnswered);
  const loaded = useStore((s) => s.settings !== null);
  const project = useStore((s) => activeConnection(s)?.id ?? null);
  // After an answer no next offer takes its place: that one waits for another visit.
  const [answered, setAnswered] = useState(false);
  // Most people answered them all: nothing is worked out then.
  if (
    !loaded ||
    !project ||
    answered ||
    OFFER_IDS.every((id) => answers?.includes(id))
  )
    return null;
  return (
    <Offer
      snapshot={snapshot}
      project={project}
      answers={answers ?? []}
      onAnswer={() => setAnswered(true)}
    />
  );
}

function Offer({
  snapshot,
  project,
  answers,
  onAnswer,
}: {
  snapshot: HomeSnapshot | null;
  project: string;
  answers: OfferId[];
  onAnswer: () => void;
}) {
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const offer = offerNow({
    answered: answers,
    finished: tasks.filter(
      (t) => t.status === 'done' && taskConnectionId(t, repos) === project,
    ).length,
    items: useUpNext(snapshot, Infinity)
      .filter((n) => n.connectionId === project)
      .map((n) => n.item),
    dreams: useDreams(),
    bots: useBots(),
  });
  if (!offer) return null;
  const answer = (band: string) => {
    track('home.clicked', { band });
    onAnswer();
    void tryInvoke(
      () =>
        saveSettings((f) => ({
          offersAnswered: [...new Set([...(f.offersAnswered ?? []), offer.id])],
        })),
      notify,
    );
  };
  return (
    <section aria-label={offer.title} className="home-offer">
      <div className="home-offer-words">
        <strong>{offer.title}</strong>
        <span className="muted">{offer.text}</span>
      </div>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => {
          answer(`offer-${offer.id}`);
          go(offer.to);
        }}
      >
        {offer.act}
      </button>
      <button
        type="button"
        className="btn"
        onClick={() => answer('offer-not-now')}
      >
        Not now
      </button>
    </section>
  );
}
