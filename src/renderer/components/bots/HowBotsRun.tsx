import {
  ChevronDown16Regular,
  ChevronRight16Regular,
} from '@fluentui/react-icons';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { defaultModelOf } from '../../../shared/bots';
import type { BotSaved, BotsView } from '../../../shared/botView';
import { api } from '../../api';
import { eur, plural } from '../../format';
import { useStore, type Screen } from '../../store';
import { parseTokens, spacedNumber } from '../dreams/folders';
import { LimitStep } from '../dreams/LimitStep';
import { HelpTip } from '../ui';
import { AgentPicker } from './AgentPicker';
import {
  computerNearer,
  teamPauseLine,
  theTeam,
  trackerWords,
  usageWords,
} from './botWords';
import { botError, useBotActions } from './useBotActions';

type Run = ReturnType<typeof useBotActions>['run'];
type UsedPart = 'limit' | 'when' | 'team' | 'stop';

function Part({
  title,
  at,
  error = null,
  children,
}: {
  title: string;
  /** Where the focus goes when a link meant this setting. */
  at?: Ref<HTMLElement>;
  /** Why what was done in this part was refused. */
  error?: string | null;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      ref={at}
      tabIndex={at ? -1 : undefined}
      className="bot-how-part"
      aria-labelledby={id}
    >
      <h3 id={id}>{title}</h3>
      {children}
      {error && (
        <p role="alert" className="small text-red">
          {error}
        </p>
      )}
    </section>
  );
}

/** This computer's limit for all projects' bots together: a setting of the computer, the same in every project. */
function ComputerLimit({ perDay }: { perDay: number }) {
  const [text, setText] = useState(spacedNumber(perDay));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(spacedNumber(perDay)), [perDay]);
  const commit = async () => {
    const n = parseTokens(text);
    if (n === null) {
      setProblem(
        'Use whole numbers, grouped by three digits if at all: 1 000 000.',
      );
      return;
    }
    setProblem(null);
    setText(spacedNumber(n));
    if (n === perDay || saving) return;
    setSaving(true);
    try {
      await api().invoke('bot:computerLimit', n);
    } catch (e) {
      setProblem(botError(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="dream-limits bot-computer-limit">
      <div className="dream-limit-row">
        <label htmlFor="bot-computer-limit" className="dream-limit-name">
          All projects
        </label>
        <input
          id="bot-computer-limit"
          className="field mono dream-number"
          aria-label="Tokens a day for all projects"
          inputMode="numeric"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void commit();
            }
          }}
        />
        <span className="muted small">
          tokens a day on this computer · every bot here stops for the day when
          it is reached{' '}
          <HelpTip label="Limit for all projects">
            <p>
              This computer has one, for the bots of every project in Shellie
              together, on top of each project&rsquo;s own. Changing it here
              changes it for all of them. Your colleagues&rsquo; computers have
              their own.
            </p>
          </HelpTip>
        </span>
      </div>
      {problem && (
        <p role="alert" className="small text-red">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Pausing the bots on every computer, with a reason in a line; or, while they are paused, the way to resume. */
function TeamPause({
  project,
  view,
  run,
  busy,
}: {
  project: string;
  view: BotsView;
  run: Run;
  busy: boolean;
}) {
  /** The reason being typed; null while a pause is not asked. */
  const [reason, setReason] = useState<string | null>(null);
  if (view.teamPause)
    return (
      <>
        <span>{teamPauseLine(view.teamPause).text}</span>
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() =>
            void run(() => api().invoke('bot:teamPause', project, null))
          }
        >
          Resume the whole team
        </button>
      </>
    );
  const pause = async () => {
    if (reason === null) return;
    if (
      await run(() =>
        api().invoke('bot:teamPause', project, {
          reason: reason.trim() || null,
        }),
      )
    )
      setReason(null);
  };
  if (reason === null)
    return (
      <button type="button" className="link" onClick={() => setReason('')}>
        Pause for the whole team&hellip;
      </button>
    );
  return (
    <section
      aria-label="Pause for the whole team"
      className="bot-team-pause"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setReason(null);
        }
      }}
    >
      <label htmlFor="bot-team-reason">
        Why, in a line, if you like. Your colleagues see it.
      </label>
      <input
        id="bot-team-reason"
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by the person, to type the reason
        autoFocus
        className="field"
        maxLength={200}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void pause();
          }
        }}
      />
      <span className="muted small">
        No bot runs on any computer until someone resumes them. A
        colleague&rsquo;s computer stops when its brain next syncs, within about
        15 minutes. Tries still work.
      </span>
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void pause()}
        >
          Pause for everyone
        </button>
        <button type="button" className="btn" onClick={() => setReason(null)}>
          Cancel
        </button>
      </div>
    </section>
  );
}

/**
 * How bots run on this computer: every setting that is for all of the project's bots, closed until it is opened.
 * `at`: the Bots page as it was gone to; with a `panel` this opens there and takes the focus.
 */
export function HowBotsRun({
  project,
  view,
  at,
}: {
  project: string;
  view: BotsView;
  at: Extract<Screen, { kind: 'bots' }> | null;
}) {
  const go = useStore((s) => s.go);
  const actions = useBotActions(project);
  const { busy } = actions;
  /** The part that was used last: a refusal is said there, not at the top of a page that is scrolled away. */
  const [used, setUsed] = useState<UsedPart | null>(null);
  const runIn =
    (part: UsedPart): Run =>
    (fn) => {
      if (!busy) setUsed(part);
      return actions.run(fn);
    };
  const errorIn = (part: UsedPart) => (used === part ? actions.error : null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [confirmNoLimit, setConfirmNoLimit] = useState(false);
  const limit = useRef<HTMLElement>(null);
  const when = useRef<HTMLElement>(null);
  const meant = useRef<'limit' | 'when' | null>(null);
  // Each time a link leads here, also when this is open already.
  useEffect(() => {
    if (!at?.panel) return;
    meant.current = at.panel;
    setOpen(true);
  }, [at]);
  useEffect(() => {
    if (!open || !meant.current) return;
    (meant.current === 'limit' ? limit : when).current?.focus();
    meant.current = null;
  });

  const s = view.settings;
  const words = trackerWords(view);
  const nearer = computerNearer(view);
  const team = theTeam(view);
  const save = (part: UsedPart, next: Partial<BotSaved>) =>
    void runIn(part)(() =>
      api().invoke('bot:save', project, {
        limit: s.limit,
        when: s.when,
        mainsOnly: s.mainsOnly,
        ...next,
      }),
    );
  return (
    <section
      aria-label="How bots run on this computer"
      className="card bot-how"
    >
      <h2>
        <button
          type="button"
          className="bot-how-toggle"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => setOpen(!open)}
        >
          {open ? (
            <ChevronDown16Regular aria-hidden="true" />
          ) : (
            <ChevronRight16Regular aria-hidden="true" />
          )}
          How bots run on this computer
        </button>
      </h2>
      {open && (
        <div id={id} className="bot-how-parts">
          <Part title="Agent for bots without their own">
            <AgentPicker
              project={project}
              view={view}
              botId={null}
              from="default"
            />
            <p className="muted small">
              For the bots you chose no agent for on their own page. A run uses
              your own licence. Shellie checks after every run that no other
              model took part.
            </p>
            {defaultModelOf(s) !== null && view.modelCost && (
              <p className="muted small">
                A run with this model cost about {eur(view.modelCost.eur)} here
                so far ({plural(view.modelCost.runs, 'run')}).{' '}
                <HelpTip label="Cost of a run">
                  <p>
                    The average of the runs with this model on this computer
                    that have a known cost, over all your projects, tries
                    included.
                  </p>
                </HelpTip>
              </p>
            )}
          </Part>

          <Part title="Limit a day" at={limit} error={errorIn('limit')}>
            <LimitStep
              limit={s.limit}
              euroLimitOffered={view.euroLimitOffered}
              model={
                s.model ??
                view.bots.find((b) => b.agent.model)?.agent.model ??
                null
              }
              stops="bots take no new work after it is reached"
              noPrice="a bot that is on here has no model with a price"
              onLimit={(next) => {
                setConfirmNoLimit(false);
                save('limit', { limit: next });
              }}
              onNoLimit={() => setConfirmNoLimit(true)}
            />
            {confirmNoLimit && (
              <div className="bot-confirm" role="group" aria-label="No limit">
                <span>
                  Without a limit the bots take all new work, whatever it costs.
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setConfirmNoLimit(false);
                    save('limit', { limit: { kind: 'none' } });
                  }}
                >
                  No limit
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setConfirmNoLimit(false)}
                >
                  Keep the limit
                </button>
              </div>
            )}
            <ComputerLimit perDay={view.computer.perDay} />
            <p className="small">
              Used today: {usageWords(view)}{' '}
              <HelpTip label="Used today">
                <p>
                  What this project&rsquo;s bots used on this computer since
                  midnight: their runs, tries, failed runs, and what you asked
                  for when changing a bot. Dreaming has its own limit and is not
                  in it.
                </p>
                <p>
                  The cost is left out when a model that was used has no known
                  price.
                </p>
              </HelpTip>
              {nearer && (
                <span className="muted bot-how-line">
                  {nearer.text}{' '}
                  <HelpTip label="All projects">
                    <p>
                      What the bots of all your projects used on this computer
                      since midnight, tries and failed runs too. It is shown
                      when this limit is nearer than the project&rsquo;s own.
                    </p>
                  </HelpTip>
                </span>
              )}
            </p>
          </Part>

          <Part title="When" at={when} error={errorIn('when')}>
            <div className="bot-radios" role="radiogroup" aria-label="When">
              <label className="checkbox">
                <input
                  type="radio"
                  name="bot-when"
                  checked={s.when === 'agents-idle'}
                  onChange={() => save('when', { when: 'agents-idle' })}
                />
                <span>
                  While Shellie is open and none of my agents is working
                  <span className="muted small bot-radio-note">
                    a bot never slows down your own work
                  </span>
                </span>
              </label>
              <label className="checkbox">
                <input
                  type="radio"
                  name="bot-when"
                  checked={s.when === 'open'}
                  onChange={() => save('when', { when: 'open' })}
                />
                <span>
                  Whenever Shellie is open
                  <span className="muted small bot-radio-note">
                    also while your agents work
                  </span>
                </span>
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={s.mainsOnly}
                  onChange={(e) =>
                    save('when', { mainsOnly: e.target.checked })
                  }
                />
                <span>Only on mains power</span>
              </label>
            </div>
          </Part>

          <Part title="In your name">
            <p>
              What a bot posts from this computer is posted as{' '}
              <strong>{view.signedInAs ?? 'you'}</strong> in {words.tracker}. It
              says that a bot wrote it, and which.
            </p>
            <p className="muted small">
              What a run costs is kept with the {words.item} it was for, and
              counts as that {words.item}&rsquo;s AI cost. If you connected a
              cost server, it is sent there like your own. A try is not billed.
            </p>
          </Part>

          <Part title="The whole team" error={errorIn('team')}>
            <span>
              {team.text}{' '}
              <HelpTip label="Computers that take work">
                <p>
                  The computers whose owner switched bots on for this project,
                  as the project&rsquo;s brain has it. One that is paused, or
                  where Shellie is closed, counts too.
                </p>
              </HelpTip>
              <span className="muted small bot-how-line">{team.sub}</span>
            </span>
            <button
              type="button"
              className="link"
              onClick={() => go({ kind: 'bot-team' })}
            >
              The team this week
            </button>
            <TeamPause
              project={project}
              view={view}
              run={runIn('team')}
              busy={busy}
            />
          </Part>

          {s.enabled && (
            <Part title="Stop" error={errorIn('stop')}>
              <button
                type="button"
                className="link"
                disabled={busy}
                onClick={() =>
                  void runIn('stop')(() =>
                    api().invoke('bot:switchOff', project),
                  )
                }
              >
                Stop running bots on this computer
              </button>
              <p className="muted small">
                A run that is going stops too. What you allowed is kept, so you
                can turn them on here again. Your colleagues&rsquo; computers
                carry on.
              </p>
            </Part>
          )}
        </div>
      )}
    </section>
  );
}
