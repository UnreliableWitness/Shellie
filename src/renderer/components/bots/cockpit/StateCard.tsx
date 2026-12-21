import { useMemo, useState } from 'react';
import { SHADOW_PER_DAY } from '../../../../shared/bots';
import {
  botState,
  STATE_WORDS,
  type BotState,
} from '../../../../shared/botState';
import type { BotCard, BotsView } from '../../../../shared/botView';
import { api } from '../../../api';
import { plural } from '../../../format';
import { useStore } from '../../../store';
import { HelpTip } from '../../ui';
import { Refused } from '../BotBits';
import { nowOf, type BotLine } from '../botWords';
import { useBotActions } from '../useBotActions';

const TONES: Record<BotState, BotLine['tone']> = {
  cannot: 'warn',
  'needs-ok': 'warn',
  'off-here': 'calm',
  'all-off': 'calm',
  'no-agent': 'warn',
  practising: 'calm',
  live: 'on',
};

/** What its practice came to here, to decide by whether it can go live. */
function Practice({ card }: { card: BotCard }) {
  const go = useStore((s) => s.go);
  const j = card.judged;
  return (
    <span className="bot-state-more">
      {j.runs === 0 ? (
        'No practice run on this computer yet.'
      ) : (
        <>
          {plural(j.runs, 'practice run')}, {j.right} right, {j.wrong} wrong,{' '}
          {j.open.length === 0 ? (
            'all judged'
          ) : (
            <button
              type="button"
              className="link"
              onClick={() => go({ kind: 'bot-run', runId: j.open[0] })}
            >
              {j.open.length} not judged
            </button>
          )}
          .
        </>
      )}{' '}
      <HelpTip label="Practice runs">
        <p>
          The practice runs on this computer that came to a result, as far as
          Shellie keeps runs, and what you answered to &ldquo;Was this
          right?&rdquo; on their pages. Runs that failed and runs on your
          colleagues&rsquo; computers are left out.
        </p>
      </HelpTip>{' '}
      <span className="muted">
        While it practises it runs at most {SHADOW_PER_DAY} times a day on a
        computer.
      </span>
    </span>
  );
}

/** Going live asks once more, as it is for the whole team; going back to practising is one click. */
function LiveOrPractising({
  shadow,
  busy,
  onSet,
}: {
  shadow: boolean;
  busy: boolean;
  onSet: (shadow: boolean) => Promise<unknown>;
}) {
  const [asking, setAsking] = useState(false);
  if (!shadow)
    return (
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() => void onSet(true)}
      >
        Back to practising
      </button>
    );
  if (!asking)
    return (
      <button type="button" className="btn" onClick={() => setAsking(true)}>
        Go live for the team
      </button>
    );
  return (
    <div
      className="bot-confirm bot-state-ask"
      role="group"
      aria-label="Go live for the whole team"
    >
      <span>
        Go live for the whole team? It then posts what it finds, on every
        computer that allowed it. Nobody has to allow it again.
      </span>
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy}
        onClick={() => void onSet(false).then(() => setAsking(false))}
      >
        Go live
      </button>
      <button type="button" className="btn" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </div>
  );
}

/** The bot's state in words, what it does right now, and the one next thing to do about it. */
export function StateCard({
  project,
  view,
  card,
  onChooseAgent,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
  /** Leads to the agent and model of this bot. */
  onChooseAgent: () => void;
}) {
  const go = useStore((s) => s.go);
  const { act, run, busy, error } = useBotActions(project);
  const state = botState(view, card);
  const words = STATE_WORDS[state];
  // Said as of the last change on this computer: nothing on the page moves by a clock.
  const now = useMemo(() => nowOf(view, card, Date.now()), [view, card]);
  const working = now?.action?.kind === 'stop';
  const itsRun = working && view.running?.kind === 'run';
  return (
    <section aria-label="How it stands" className="card bot-state">
      <div className={`bot-line is-${working ? 'work' : TONES[state]}`}>
        <span className="bot-dot" aria-hidden="true" />
        <div className="bot-line-words">
          <span>
            <strong>{words.name}.</strong> {words.says}
          </span>
          {now && (
            <span className={now.tone === 'warn' ? 'text-warn' : undefined}>
              {now.text}
              {now.sub && <span className="muted"> {now.sub}</span>}{' '}
              {now.action && !working && (
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  onClick={() => act(now.action!.kind, card.bot.id)}
                >
                  {now.action.label}
                </button>
              )}
            </span>
          )}
          {itsRun && (
            <span className="muted small">
              Turn off here stops this run too.
            </span>
          )}
          {card.notFor && (state === 'live' || state === 'practising') && (
            <span className="text-warn">{card.notFor}</span>
          )}
          {state === 'practising' && <Practice card={card} />}
          <Refused why={error} />
        </div>
      </div>
      {working ? (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => act('stop')}
        >
          Stop
        </button>
      ) : state === 'no-agent' ? (
        <button type="button" className="btn" onClick={onChooseAgent}>
          Choose an agent
        </button>
      ) : state === 'all-off' ? (
        <button
          type="button"
          className="btn"
          onClick={() => go({ kind: 'bots' })}
        >
          See how to turn bots on
        </button>
      ) : state === 'practising' || state === 'live' ? (
        <LiveOrPractising
          shadow={state === 'practising'}
          busy={busy}
          onSet={(shadow) =>
            run(() => api().invoke('bot:shadow', project, card.bot.id, shadow))
          }
        />
      ) : null}
    </section>
  );
}
