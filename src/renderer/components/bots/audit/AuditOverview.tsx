import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  type Every,
  type Finding,
  isUndecided,
} from '../../../../shared/botAudit';
import type {
  AuditView,
  BotCard,
  BotsView,
  FindingView,
} from '../../../../shared/botView';
import { trackerWords } from '../../../../shared/trackers';
import { api } from '../../../api';
import { plural, shortDate } from '../../../format';
import { useCopied } from '../../../hooks/useCopied';
import { HelpTip } from '../../ui';
import { Failed, Loading } from '../../ui/LoadState';
import { Refused } from '../BotBits';
import { inWords, pauseLines, runsHere } from '../botWords';
import { useStore } from '../../../store';
import { useStartableBots } from '../ItemBots';
import { useBotActions } from '../useBotActions';
import { bySerious, EVERY, firstRoundWords, nextWords } from './auditWords';
import { BrainPageLink, FindingCard } from './FindingCard';
import { PartsTable } from './PartsTable';
import type { Answers } from './useAnswers';
import { useAudit, useAuditSet } from './useAudit';

type Audit = Extract<AuditView, { unreadable: false }>;
type Of = { project: string; view: BotsView; card: BotCard };

/** What the Security auditor found on this computer, how far it is, and the parts it goes through. */
export function AuditOverview({ answers, ...of }: Of & { answers: Answers }) {
  const { project, card } = of;
  const { audit, error, isStarting, reload } = useAudit(project, card.bot.id);
  const waits = isStarting ? (
    <Loading
      // Else it goes on waiting as the one below does.
      key="starting"
      text="The bots have not started yet. What it found shows here in a moment."
      delayMs={0}
    />
  ) : error !== null ? (
    <Failed
      what="What it found could not be read."
      note={error}
      onRetry={reload}
    />
  ) : (
    <Loading text="Reading what it found…" />
  );
  // What a person is writing is shown whatever became of the rest.
  if (answers.answers.length === 0) {
    if (audit === null)
      return (
        <section aria-label="Findings" className="bots-section">
          {waits}
        </section>
      );
    // The bot went to another computer just now: the page says so once it has read that too.
    if (!audit.here) return null;
  }
  const isRead = audit?.here === true && !audit.unreadable;
  return (
    <>
      {audit !== null && error !== null && !isStarting && (
        <Failed
          what="What it found could not be read again. This is from before."
          note={error}
          onRetry={reload}
        />
      )}
      <Found
        {...of}
        answers={answers}
        isHere={audit?.here === true}
        audit={isRead ? audit : null}
        instead={
          audit === null ? waits : audit.here && !isRead ? <Unreadable /> : null
        }
      />
      {isRead && audit.parts.length > 0 && (
        <PartsTable project={project} botId={card.bot.id} audit={audit} />
      )}
    </>
  );
}

/** How long "It starts in a moment" stands when nothing more is heard of it. */
const SOON_MS = 30_000;

/** Lets the bot look now. Main says why when it cannot. */
function RunNow({ project, view, card, leftOut }: Of & { leftOut: number }) {
  const { run, busy, error, setError } = useBotActions(project);
  /** The view as it was when the press was taken; null when there is nothing to wait for. */
  const [asked, setAsked] = useState<BotsView | null>(null);
  const latest = useRef(view);
  latest.current = view;
  const isAtWork = view.running?.botId === card.bot.id;
  useEffect(() => {
    if (asked === null) return;
    // A newer view has it at work, or nobody: what was said is over. While another bot works it still waits.
    if (isAtWork || (view !== asked && view.running === null))
      return setAsked(null);
    if (view.running !== null) return;
    const soon = setTimeout(() => setAsked(null), SOON_MS);
    return () => clearTimeout(soon);
  }, [asked, view, isAtWork]);
  // A refusal stands until what holds the bot changes: beside "On here" an old "Bots are off" is not true any more.
  const holds = [
    runsHere(view, card),
    card.hold?.why,
    isAtWork,
    leftOut,
    ...pauseLines(view, card).map((l) => l.text),
  ].join();
  useEffect(() => setError(null), [holds, setError]);
  const press = async () => {
    setAsked(null);
    let refused: string | null = null;
    const ok = await run(async () => {
      const r = await api().invoke('bot:auditNow', project, card.bot.id);
      if (!r.ok) refused = r.reason;
    });
    if (refused !== null) setError(refused);
    else if (ok) setAsked(latest.current);
  };
  return (
    <div className="audit-now">
      <button
        type="button"
        className={runsHere(view, card) ? 'btn btn-primary' : 'btn'}
        disabled={busy || isAtWork}
        onClick={() => void press()}
      >
        Run now
      </button>
      {asked !== null && !isAtWork && (
        <span role="status" className="muted small">
          {view.running
            ? 'It starts when the bot that is at work is done.'
            : 'It starts in a moment.'}
        </span>
      )}
      <Refused why={error} />
    </div>
  );
}

/** Under the heading whatever stands below it: an empty list is no proof that there is nothing. */
const Caveat = () => (
  <p className="muted small">This is what the bot found. It can miss things.</p>
);

const Unreadable = () => (
  <div className="card bots-none">
    <strong>The file with its findings cannot be read.</strong>
    <p>
      Nothing was deleted. The bot waits until the file is put right. Then it
      goes on at its next look, which can take a day, or at once with &ldquo;Run
      now&rdquo;.
    </p>
  </div>
);

/** How often it looks, when it does next, and how long the first round takes. */
function Rhythm({ project, view, card, audit }: Of & { audit: Audit }) {
  const { set, error } = useAuditSet(project, card.bot.id);
  const now = useMemo(() => new Date(), [audit]);
  // The top of the page says why it does not run; a date beside that would be a promise.
  const goes =
    runsHere(view, card) &&
    card.hold === null &&
    pauseLines(view, card).length === 0 &&
    view.running?.botId !== card.bot.id;
  const first = audit.round === 1 ? firstRoundWords(audit) : null;
  const next = goes && (
    <span className="muted">Next: {nextWords(audit.nextAt, now)}</span>
  );
  return (
    <>
      {/* The choice below does not hold yet: beside "Every week", "Next: tomorrow" looks like a mistake. */}
      {first !== null && (
        <p className="audit-rhythm">
          <span>
            <strong>First round: one part a day</strong>, {first}.
          </span>
          {next}
        </p>
      )}
      <div className="audit-rhythm">
        <span>
          {first !== null
            ? 'After that, on this computer'
            : runsHere(view, card)
              ? 'Runs on this computer'
              : 'Set to run on this computer'}
        </span>
        <select
          className="field"
          aria-label="How often it looks"
          value={audit.every}
          onChange={(e) => void set({ every: e.target.value as Every })}
        >
          {Object.entries(EVERY).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        {first === null && next}
      </div>
      <Refused why={error} />
    </>
  );
}

/** The findings, or what stands in their place, with the answers a person is writing. */
function Found({
  answers,
  audit,
  isHere,
  instead,
  ...of
}: Of & {
  answers: Answers;
  /** Null while it is not known or cannot be read. */
  audit: Audit | null;
  isHere: boolean;
  /** What is said when there is no audit to show. */
  instead: ReactNode;
}) {
  const { project, view, card } = of;
  const brainId = view.brain?.id ?? null;
  const { copied, copy } = useCopied();
  const heading = useRef<HTMLHeadingElement>(null);
  const toHeading = () => heading.current?.focus();

  const findings = audit?.findings ?? [];
  const open = findings.filter((f) => f.state === 'open');
  const answered = findings.filter((f) => f.state !== 'open');
  const words = trackerWords(
    useStore((s) => s.connections.find((c) => c.id === project)),
  );
  // Asked only once there is an item to start it on.
  const bots = useStartableBots(open.some((f) => f.item) ? project : null);
  const isOpen = (f: Finding) => open.some((o) => o.id === f.id);
  const shown = bySerious<FindingView>([
    ...open,
    ...answers.answers.map((a) => a.finding).filter((f) => !isOpen(f)),
  ]);
  return (
    <section aria-label="What it found" className="bots-section">
      <div className="audit-head">
        <div>
          <h2 ref={heading} tabIndex={-1} className="home-band-title">
            What it found
          </h2>
          <Caveat />
        </div>
        {isHere && (
          <RunNow
            {...of}
            leftOut={audit?.parts.filter((p) => p.leftOut).length ?? 0}
          />
        )}
      </div>
      {instead}
      {audit && (
        <HowFar
          {...of}
          audit={audit}
          open={open.filter(isUndecided).length}
          made={open.filter((f) => !isUndecided(f)).length}
          anItem={inWords('a work item', words)}
          isEmpty={shown.length === 0}
        />
      )}
      {shown.map((f) => (
        <FindingCard
          key={f.id}
          project={project}
          botId={card.bot.id}
          noun={words.item}
          bot={bots.find((b) => b.kind === 'implementer') ?? null}
          brainId={brainId}
          finding={f}
          answer={answers.answers.find((a) => a.finding.id === f.id) ?? null}
          answers={answers}
          isCopied={copied === f.id}
          onCopy={(text) => void copy(text, f.id)}
          // The card goes, and the focus with it.
          onSaved={toHeading}
          onCancelled={() => {
            if (!isOpen(f)) toHeading();
          }}
        />
      ))}
      {answered.length > 0 && (
        <Answered
          project={project}
          botId={card.bot.id}
          brainId={brainId}
          findings={answered}
        />
      )}
    </section>
  );
}

/** The figures of the audit and its rhythm, and in words when there is nothing to list. */
function HowFar({
  audit,
  open,
  made,
  anItem,
  isEmpty,
  ...of
}: Of & {
  audit: Audit;
  open: number;
  made: number;
  /** "a work item", or "an issue" for a GitHub project. */
  anItem: string;
  isEmpty: boolean;
}) {
  const parts = audit.parts.filter((p) => !p.leftOut).length;
  return (
    <>
      {audit.planned && (
        <p className="audit-count">
          Looked at {audit.looked} of {plural(parts, 'part')} ·{' '}
          {plural(open, 'open finding')}
          {made > 0 && ` · ${made} with ${anItem}`}{' '}
          <HelpTip label="Parts and findings">
            <p>
              <strong>Parts</strong> are those of the plan below. Looked at
              counts this round only. A part that did not change since its last
              look is passed over and stays uncounted. Parts that are left out
              are in neither number.
            </p>
            <p>
              <strong>Open findings</strong> wait for your answer. A second read
              could not prove them wrong. Those you said are fine and those that
              are gone are under Answered.
            </p>
            <p>
              <strong>With {anItem}</strong> are those you made one of. They
              stay in the list until the bot looks at the part again and no
              longer sees them.
            </p>
            <p>
              All of it is kept on this computer only. Your colleagues do not
              see it.
            </p>
          </HelpTip>
        </p>
      )}
      <Rhythm {...of} audit={audit} />
      {!audit.planned ? (
        <p className="audit-none">
          Nothing was looked at yet. First it makes a plan that divides the code
          into parts, then it looks at one part at a time.
        </p>
      ) : (
        isEmpty && (
          <p className="audit-none">
            {audit.findings.length > 0
              ? 'No finding is open now.'
              : `Nothing found yet. It looked at ${audit.looked} of ${plural(parts, 'part')} in this round.`}
          </p>
        )
      )}
    </>
  );
}

/** What needs no answer any more, folded: what a person said is fine, which they can open again, and what is gone. */
function Answered({
  project,
  botId,
  brainId,
  findings,
}: {
  project: string;
  botId: string;
  brainId: string | null;
  findings: Finding[];
}) {
  const [isOpen, setOpen] = useState(false);
  const { run, busy, error } = useBotActions(project);
  return (
    <div className="audit-answered">
      <span>
        <button
          type="button"
          className="link"
          aria-expanded={isOpen}
          onClick={() => setOpen(!isOpen)}
        >
          Answered ({findings.length})
        </button>{' '}
        <HelpTip label="Answered">
          <p>
            The findings you said are fine, and those the bot no longer saw when
            it looked at the part again. They are not among the open findings.
          </p>
        </HelpTip>
      </span>
      {isOpen && (
        <ul className="card audit-answers" aria-label="Answered">
          {findings.map((f) => (
            <li key={f.id}>
              <div className="audit-answer">
                <strong>{f.title}</strong>
                {f.state === 'fine' && f.fine ? (
                  <span className="muted small">
                    Fine, {shortDate(f.fine.at)}: {f.fine.reason}{' '}
                    {f.fine.decision ? (
                      <BrainPageLink
                        brainId={brainId}
                        page={f.fine.decision}
                        label="Its page in the brain"
                      />
                    ) : (
                      'Kept on this computer only.'
                    )}
                  </span>
                ) : (
                  <span className="muted small">
                    Gone{f.gone && `, ${shortDate(f.gone.at)}: ${f.gone.why}`}
                  </span>
                )}
              </div>
              {f.state === 'fine' && (
                <button
                  type="button"
                  className="btn"
                  aria-label={`Open again: ${f.title}`}
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      api().invoke('bot:auditReopen', project, botId, f.id),
                    )
                  }
                >
                  Open again
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Refused why={error} />
    </div>
  );
}
