import { useState } from 'react';
import type { StateCategory } from '../../../shared/tracker';
import type { HomeSnapshot } from '../../../shared/home';
import type { OfferId } from '../../../shared/usage';
import { taskConnectionId } from '../../../shared/workspaces';
import { saveSettings, tryInvoke } from '../../api';
import { offerNow } from '../../home/offers';
import { upNext } from '../../homeView';
import { activeConnection, useStore } from '../../store';
import { track } from '../../telemetry';
import { stateMeta, useWorkItemTypes } from '../../workItemTypes';
import { useBots } from '../bots/useBots';
import { useDreams } from '../dreams/useDreams';
import { useGetStarted } from './GetStartedBand';

/** Home's offer: one feature, one line, one button. Either button is an answer, and an answered offer never returns. */
export function OfferBand({ snapshot }: { snapshot: HomeSnapshot | null }) {
  const settings = useStore((s) => s.settings);
  const project = useStore((s) => activeConnection(s)?.id ?? null);
  const connections = useStore((s) => s.connections);
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const types = useWorkItemTypes((s) => s.byConnection);
  const dreams = useDreams();
  const bots = useBots();
  const settingUp = useGetStarted();
  // After an answer no next offer takes its place: that one waits for another visit.
  const [answered, setAnswered] = useState(false);
  if (!settings || !project || settingUp || answered) return null;
  const categoryOf = (
    id: string,
    type: string,
    state: string,
  ): StateCategory | null | undefined => {
    const e = types[id];
    return e?.status === 'ok'
      ? stateMeta(e.types.get(type.toLowerCase()), state)?.category
      : undefined;
  };
  const offer = offerNow({
    answered: settings.offersAnswered ?? [],
    finished: tasks.filter(
      (t) => t.status === 'done' && taskConnectionId(t, repos) === project,
    ).length,
    items: upNext(
      snapshot,
      tasks,
      repos,
      categoryOf,
      Infinity,
      (id) => connections.find((c) => c.id === id)?.provider ?? null,
    )
      .filter((n) => n.connectionId === project)
      .map((n) => n.item),
    dreams,
    bots,
  });
  if (!offer) return null;
  const answer = (band: string) => {
    track('home.clicked', { band });
    setAnswered(true);
    const id: OfferId = offer.id;
    void tryInvoke(
      () =>
        saveSettings((f) => ({
          offersAnswered: [...new Set([...(f.offersAnswered ?? []), id])],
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
