import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeeperProposalView } from '../../../../shared/botView';
import type { Lesson } from '../../../../shared/lessons';
import { api } from '../../../api';
import { useBotsState } from '../../bots/useBots';
import { DreamsOverview } from '../../dreams/DreamsOverview';
import { useDreamsState } from '../../dreams/useDreams';
import { Failed, Loading } from '../../ui/LoadState';
import { Look } from '../ways/Look';
import { useProposals } from '../ways/useProposals';
import type { Ways } from '../ways/useWays';
import { dreamItems, isDecided, useKept } from './dreamLook';
import { ProposalQueue } from './ProposalQueue';
import { WaysByItself } from './WaysByItself';

type Kind = 'know' | 'ways' | 'rules';
const KINDS: { kind: Kind; label: string; title: string; says: string }[] = [
  {
    kind: 'know',
    label: 'Something to know',
    title: 'Something the brain should know',
    says: 'What a task taught, pages, decisions and places where documents disagree. What you keep goes into the brain.',
  },
  {
    kind: 'ways',
    label: 'Ways of working',
    title: 'Your look',
    says: 'How a kind of work went well. Agents get the ways you keep as ideas for similar work.',
  },
  {
    kind: 'rules',
    label: 'Rules for a repository',
    title: 'A rule for a repository',
    says: 'Rules and skills for the agents in one repository. What you keep becomes a pull request there.',
  },
];

/**
 * The brain's Dreams tab: everything Shellie concluded from finished work and a person decides about, by kind and one
 * at a time, then how dreaming stands. `project`: the connection whose dreams come to this brain; null for a brain that
 * is not its project's, which has only what its tasks showed to look at.
 */
export function BrainDreams({
  brainId,
  project,
  lessons,
  ways,
  shown,
}: {
  brainId: string;
  project: string | null;
  /** What tasks taught and waits here for a yes. */
  lessons: Lesson[];
  ways: Ways;
  /** The tab is in front. */
  shown: boolean;
}) {
  const dreams = useDreamsState(project ?? undefined);
  const { view: bots } = useBotsState(project ?? undefined);
  const keeper: KeeperProposalView[] =
    project !== null && bots?.brain?.id === brainId && !bots.keeperUnreadable
      ? bots.proposals.filter((p) => p.state === 'open')
      : [];
  const view = project === null ? null : dreams.view;
  const kept = useKept();
  // Those nobody is asked about, when the person wants to see them all the same.
  const [withWaits, setWithWaits] = useState(false);
  const waysView = useMemo(
    () =>
      withWaits && ways.value?.waits.length
        ? { ...ways.value, staged: [...ways.value.staged, ...ways.value.waits] }
        : ways.value,
    [withWaits, ways.value],
  );
  const proposals = useProposals(brainId, waysView, shown);
  const byItself = ways.value?.byItself ?? null;
  const settles = shown && byItself !== null;
  useEffect(() => {
    // What an earlier Shellie left waiting goes in now, not at the next check.
    if (settles)
      api()
        .invoke('brain:ways:settle', brainId)
        .catch((e: unknown) => console.error('[brain] ways', e));
  }, [settles, brainId]);
  const know = dreamItems(view, 'brain');
  const rules = dreamItems(view, 'repo');
  /** All of a kind, and how many of those a person has still to decide about. */
  const counts: Record<Kind, { all: number; open: number }> = {
    know: {
      all: lessons.length + keeper.length + know.length,
      open:
        lessons.length +
        keeper.length +
        know.filter((i) => !isDecided(i, kept)).length,
    },
    ways: {
      all: proposals.rows.length + proposals.removed.length,
      open: proposals.toDo.length,
    },
    rules: {
      all: rules.length,
      open: rules.filter((i) => !isDecided(i, kept)).length,
    },
  };
  const [chosen, setChosen] = useState<Kind | null>(null);
  const has = KINDS.filter((k) => counts[k.kind].all > 0);
  // It stays the same kind until that has nothing left: what was kept is sent at its end, and must not be passed by.
  const kind =
    has.find((k) => k.kind === chosen) ??
    has.find((k) => counts[k.kind].open > 0) ??
    has[0];
  if (kind && kind.kind !== chosen) setChosen(kind.kind);
  // The look at the ways can have something to say after the last one went: it stays until another kind is chosen.
  const [waysOpen, setWaysOpen] = useState(false);
  if (kind?.kind === 'ways' && !waysOpen) setWaysOpen(true);
  const body = useRef<HTMLElement>(null);
  const toBody = useCallback(() => body.current?.focus(), []);

  const look = (
    <section
      ref={body}
      tabIndex={-1}
      className="brain-dreams-look"
      aria-label="To look at"
    >
      {kind ? (
        <>
          <div role="group" aria-label="Kinds" className="brain-ways-filters">
            {has.map((k) => (
              <button
                key={k.kind}
                type="button"
                aria-pressed={k.kind === kind.kind}
                onClick={() => {
                  setChosen(k.kind);
                  setWaysOpen(false);
                }}
              >
                {`${k.label} · ${counts[k.kind].open}`}
              </button>
            ))}
          </div>
          <p className="muted small">{kind.says}</p>
        </>
      ) : (
        <p className="muted">
          {byItself
            ? 'Nothing waits for your look.'
            : 'Nothing waits for your look. Nothing goes into the brain without your yes.'}
        </p>
      )}
      {waysOpen && (
        <Look
          brainId={brainId}
          proposals={proposals}
          ways={ways.value?.ways ?? []}
          reread={ways.reread}
          onDone={toBody}
        />
      )}
      {kind && kind.kind !== 'ways' && (
        <ProposalQueue
          key={kind.kind}
          title={kind.title}
          brainId={brainId}
          project={project}
          lessons={kind.kind === 'know' ? lessons : undefined}
          keeper={kind.kind === 'know' ? keeper : []}
          items={kind.kind === 'know' ? know : rules}
          onDone={toBody}
        />
      )}
    </section>
  );
  return (
    <div className="brain-dreams">
      <div className="brain-ways-intro">
        <h2>Dreams</h2>
        <p className="brain-ways-prose">
          Shellie looks back at finished work and proposes what is worth
          keeping: something to know, a way of working, or a rule for a
          repository.{' '}
          {byItself
            ? 'Most ways of working go in by themselves; you decide about the rest.'
            : 'You decide about each.'}
        </p>
      </div>
      {ways.value && byItself && (
        <WaysByItself
          brainId={brainId}
          done={byItself}
          waits={withWaits ? 0 : ways.value.waits.length}
          onLook={() => setWithWaits(true)}
          reread={ways.reread}
        />
      )}
      {look}
      {project !== null &&
        (dreams.view ? (
          <DreamsOverview
            view={dreams.view}
            project={project}
            results={false}
          />
        ) : dreams.failed ? (
          <Failed
            what="How dreaming stands could not be read."
            onRetry={dreams.retry}
          />
        ) : (
          <Loading />
        ))}
    </div>
  );
}
