import { BuildAsked } from './BuildAsked';
import { eur } from '../../format';
import { usedAlone } from '../cost/limitWords';
import { useRef, type ReactNode } from 'react';
import { blocksOf, botModelLabel } from '../../../shared/bots';
import type { BotRunView } from '../../../shared/botView';
import type { BuildingView, BuildView } from '../../../shared/buildView';
import { HelpTip, PageHeader } from '../ui';
import { BotAvatar } from './BotAvatar';
import { ItemId } from './BotBits';
import { BuildAside } from './BuildAside';
import {
  BuildOutcome,
  BuildResult,
  BuildTopButtons,
  BuildTopSays,
} from './BuildResult';
import { BuildSteps, MinutesTip, UsedTip } from './BuildSteps';
import {
  buildWhen,
  isGoing,
  millions,
  minutesWords,
  usedWords,
} from './buildWords';
import { Rail } from './ImplementResult';
import { Steered } from './PersonHasIt';
import { useNow } from '../../hooks/useClock';
import { useBuildActs } from './useBuild';

function Used({ b }: { b: BuildView }) {
  const { used } = b;
  const now = useNow(used.since !== null);
  const worked =
    used.workedMs +
    (used.since ? Math.max(0, now - Date.parse(used.since)) : 0);
  return (
    <Rail title="What it used" tip={<UsedTip b={b} />}>
      <span>{usedWords(used)}</span>
      <span>
        {minutesWords(worked)}{' '}
        <MinutesTip
          label="How long it worked"
          tidied={b.rounds.some((r) => r.tidy)}
        />
      </span>
      <span className="muted small">
        {b.state === 'stuck' && b.rounds.length === 3
          ? 'All three rounds.'
          : `Building and reviewing ${isGoing(b) ? 'so far' : 'together'}. The check before it is not in it.`}
      </span>
    </Rail>
  );
}

const Left = ({ limit, used }: BuildingView['limits'][string]) => (
  <Rail
    title="Left for builds today"
    tip={
      <HelpTip label="Left for builds today">
        <p>
          What this bot may still use today to build and review, in this project
          on this computer. Used today:{' '}
          {limit.kind === 'tokens' ? millions(used.tokens) : usedAlone(used)}.
        </p>
        <p>
          Its checks of items, and the other bots, have a limit of their own and
          are not in it. It starts again at midnight.
        </p>
      </HelpTip>
    }
  >
    <span>
      {limit.kind === 'tokens'
        ? `${millions(limit.perDay - used.tokens)} of ${millions(limit.perDay)} tokens`
        : used.eur === null
          ? 'Not known: its model has no price'
          : `${eur(Math.max(0, limit.perDay - used.eur))} of ${eur(limit.perDay)}`}
    </span>
  </Rail>
);

/** What the check before the build came to, behind the first step. */
export function ClearDetails({
  b,
  children,
}: {
  b: BuildView;
  /** The parts a run's page has. */
  children?: ReactNode;
}) {
  return (
    <>
      <section aria-label="The points" className="build-part">
        <h4>The points, and where they come from</h4>
        <ul className="build-list">
          {b.criteria.map((c, i) => (
            <li key={i}>
              <span>{c.text}</span>
              <span className="muted small">{c.from}</span>
            </li>
          ))}
        </ul>
      </section>
      {b.approach && (
        <section aria-label="How it would do it" className="build-part">
          <h4>How it would do it</h4>
          <p>{b.approach}</p>
        </section>
      )}
      {b.answers.length > 0 && (
        <section aria-label="Answers on the item" className="build-part">
          <h4>Answers on the item since</h4>
          <ul className="build-names">
            {b.answers.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </section>
      )}
      {children}
    </>
  );
}

/** The page of a check that led to a build: the build, with the check behind its first step. */
export function BuildPage({
  project,
  view,
  b,
  building,
  back,
  open,
  check,
  onActed,
}: {
  project: string;
  view: BotRunView;
  b: BuildView;
  /** What the lane does; null while that is not known. */
  building: BuildingView | null;
  back: ReactNode;
  /** The button that opens the item in the tracker. */
  open: ReactNode;
  /** What a run's page has of the check: its notes, its log and whether it was right. */
  check: ReactNode;
  onActed: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const acts = useBuildActs(project, b, () => heading.current?.focus(), {
    onActed,
  });
  const { bot } = view;
  const limit = building?.limits[b.bot];
  const isDone = b.state === 'ready' || b.state === 'opened';
  return (
    <div className="page bots">
      <PageHeader
        inline
        title={
          <span title={b.item.title}>
            <ItemId id={b.item.itemId} repo={b.item.repo} /> {b.item.title}
          </span>
        }
        before={
          <>
            {back}
            {bot && <BotAvatar creature={blocksOf(bot).creature} size={32} />}
          </>
        }
        commands={<BuildTopButtons b={b} acts={acts} />}
      />
      <div className="page-body bots-body build-body">
        <BuildTopSays b={b} acts={acts} />
        <p className="muted small bot-where">
          {[
            `${buildWhen(b)} on this computer`,
            botModelLabel(b.model),
            b.practising ? 'practising' : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <BuildOutcome project={project} b={b} acts={acts} heading={heading} />
        <BuildAsked project={project} b={b} onActed={onActed} />
        <BuildAside b={b} />
        <div className="bot-cols build-cols">
          <div className="bot-main">
            <Steered b={b} />
            <BuildSteps
              project={project}
              b={b}
              isOpening={acts.busy === 'openPulls'}
              clear={
                <ClearDetails b={b}>
                  {open && (
                    <div className="actions actions-start build-to-item">
                      {open}
                    </div>
                  )}
                  {check}
                </ClearDetails>
              }
            />
            <BuildResult b={b} />
          </div>
          <aside className="bot-side" aria-label="Figures">
            <Used b={b} />
            {isGoing(b) && limit && <Left {...limit} />}
            {isDone && <OnItem b={b} open={open} />}
          </aside>
        </div>
      </div>
    </div>
  );
}

/** The item's tags, with the bot's own; and the way to it. */
function OnItem({ b, open }: { b: BuildView; open: ReactNode }) {
  const tags = [...b.itemTags, ...b.tags];
  return (
    <Rail title="On the item">
      {tags.length === 0 ? (
        <span className="muted small">No tags of the bot.</span>
      ) : (
        <span className="bot-tags">
          {tags.map((t) => (
            <span key={t} className="tag tag-muted">
              {t}
            </span>
          ))}
        </span>
      )}
      {open && (
        <div className="actions actions-start build-to-item">{open}</div>
      )}
    </Rail>
  );
}
