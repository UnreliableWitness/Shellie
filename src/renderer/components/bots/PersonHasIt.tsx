import { useEffect, useRef, useState } from 'react';
import { BUILD_LIMITS } from '../../../shared/botBuild';
import type { BuildView } from '../../../shared/buildView';
import { api } from '../../api';
import { useStore } from '../../store';
import { ConfirmBar, HelpTip } from '../ui';
import { ActButton } from './ActButton';
import { Refused } from './BotBits';
import {
  buildHead,
  BUSY_WORDS,
  buttonWords,
  handBackWords,
  keepWords,
  minutesShort,
  steeredWhen,
  youHave,
} from './buildWords';
import { keepBuildNote, useBuildNote } from './buildNotes';
import { rereadBots } from './useBots';
import { useNow } from '../../hooks/useClock';
import type { BuildActs } from './useBuild';

/** " · 6 min": how long a person has the build. It counts on, and is not read out each time. */
export function HadFor({ b }: { b: Pick<BuildView, 'has'> }) {
  const now = useNow(b.has !== null);
  if (!b.has) return null;
  return ` · ${minutesShort(Math.max(0, now - Date.parse(b.has.since)))}`;
}

/** What those minutes are. */
export const HadTip = () => (
  <HelpTip label="How long you have it">
    <p>
      The time since you took it over, also when nobody did anything. It is not
      your person hours: those are on the Usage tab.
    </p>
  </HelpTip>
);

/** The files that are not committed, asked again when `stamp` changes; null while that is not known. */
function useUncommitted(
  project: string,
  id: string,
  stamp: string,
): number | null {
  const [files, setFiles] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void api()
      .invoke('build:uncommitted', project, id)
      .then(
        (n) => live && setFiles(n),
        () => live && setFiles(null),
      );
    return () => {
      live = false;
    };
  }, [project, id, stamp]);
  return files;
}

function HandBackQuestion({ project, b, acts }: Of) {
  const field = useRef<HTMLTextAreaElement>(null);
  // Read here alone: a letter draws this question again, and not the page around it.
  const note = useBuildNote(project, b);
  // Which agents of the task work now. The view says whether that is the one in the bot's conversation, as it was when
  // the view was made.
  const working = useStore((s) =>
    (s.tasks.find((t) => t.id === b.taskId)?.terminals ?? [])
      .flatMap((t) => (s.working.includes(t.id) ? [t.id] : []))
      .join(),
  );
  useEffect(() => rereadBots(project), [project, working]);
  const files = useUncommitted(project, b.id, working);
  const isBusy = acts.busy !== null;
  return (
    <ConfirmBar
      calm
      field={field}
      message={`Hand #${b.item.itemId} back to the Implementer?`}
      details={<span className="confirm-bar-line">{handBackWords(b)}</span>}
      confirmLabel={isBusy ? BUSY_WORDS.handBack : buttonWords(b, 'handBack')}
      busy={isBusy}
      onConfirm={acts.confirm}
      onCancel={acts.cancel}
    >
      <label className="has-note">
        Anything else it should know?
        <textarea
          ref={field}
          className="field"
          rows={2}
          maxLength={BUILD_LIMITS.note}
          readOnly={isBusy}
          value={note}
          onChange={(e) => keepBuildNote(project, b, e.target.value)}
        />
      </label>
      <span className="has-notes" role="status">
        {files !== null && files > 0 && (
          <span>
            {files === 1
              ? '1 file is not committed. The bot takes it as part of its work.'
              : `${files} files are not committed. The bot takes them as part of its work.`}
          </span>
        )}
        {b.has?.working && (
          <span>
            The agent in the terminal is still working. Handing back stops it.
          </span>
        )}
      </span>
    </ConfirmBar>
  );
}

type Of = { project: string; b: BuildView; acts: BuildActs };

/** The question before Hand back or Keep it, when one of them was pressed. */
export function HasQuestion({ project, b, acts }: Of) {
  if (acts.asking === 'handBack')
    return <HandBackQuestion project={project} b={b} acts={acts} />;
  if (acts.asking !== 'keep') return null;
  return (
    <ConfirmBar
      message={`Keep #${b.item.itemId}?`}
      details={keepWords(b).map((says) => (
        <span key={says} className="confirm-bar-line">
          {says}
        </span>
      ))}
      confirmLabel={
        acts.busy === 'keep' ? BUSY_WORDS.keep : buttonWords(b, 'keep')
      }
      busy={acts.busy !== null}
      onConfirm={acts.confirm}
      onCancel={acts.cancel}
    />
  );
}

/**
 * The bar above every tab of a task whose build a person took over for a while: what waits meanwhile, and the ways on.
 * It takes room from the tab under it, and covers nothing.
 */
export function PersonHasIt({
  project,
  b,
  acts,
  isOnBotTab,
}: Of & {
  /** The terminal is elsewhere, so there is a button to it. */
  isOnBotTab: boolean;
}) {
  if (!youHave(b)) return null;
  const { head, words } = buildHead({ ...b, stuck: null });
  const button = { b, acts, place: 'bar' as const };
  return (
    <section aria-label="You have this build" className="person-has-it">
      <div className="has-row">
        <p>
          <strong>
            {head}
            <HadFor b={b} />
          </strong>{' '}
          <HadTip />
        </p>
        <p className="has-says">{words.join(' ')}</p>
        {/* Kept while it asks: the button gets the focus back. */}
        <div
          className="actions"
          hidden={acts.asking === 'handBack' || acts.asking === 'keep'}
        >
          {isOnBotTab && b.canOpenTab && (
            <ActButton {...button} button="openTab" />
          )}
          <ActButton {...button} button="keep" />
          <ActButton {...button} button="handBack" isMain />
        </div>
      </div>
      <HasQuestion project={project} b={b} acts={acts} />
      <Refused why={acts.refused?.place === 'bar' ? acts.refused.why : null} />
    </section>
  );
}

const SteeredTip = () => (
  <HelpTip label="Where you steered it">
    <p>
      When you took the build over, and how long you had it. It is not your
      person hours. Under it is what you decided, as the bot wrote it down, or
      else what you wrote as you handed it back.
    </p>
  </HelpTip>
);

/** What a person decided each time they steered the build, the last time first. */
export function Steered({ b }: { b: BuildView }) {
  if (b.steers.length === 0) return null;
  return (
    <section aria-label="Where you steered it" className="card build-steered">
      <ul>
        {b.steers.toReversed().map((s, i) => {
          const says = s.direction ?? s.note;
          return (
            <li key={s.at}>
              <strong>{steeredWhen(s)}</strong> {i === 0 && <SteeredTip />}
              {says && <p className="build-says">{says}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
