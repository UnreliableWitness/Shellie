import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { botState } from '../../../../shared/botState';
import type { BotCard, BotsView } from '../../../../shared/botView';
import { api } from '../../../api';
import { compact, eur, plural } from '../../../format';
import { useStore } from '../../../store';
import { parseTokens, spacedNumber } from '../../dreams/folders';
import { HelpTip } from '../../ui';
import { Refused } from '../BotBits';
import { computerNearer, limitWords, usageWords } from '../botWords';
import { useBotActions } from '../useBotActions';
import { BuildLimit } from './BuildLimit';

function Figure({
  title,
  tip,
  big,
  children,
}: {
  title: string;
  tip: ReactNode;
  big: string;
  children: ReactNode;
}) {
  return (
    <section className="card bot-figure" aria-label={title}>
      <span className="muted small">
        {title} <HelpTip label={title}>{tip}</HelpTip>
      </span>
      <span className="bot-figure-big">{big}</span>
      {children}
    </section>
  );
}

/** Runs a day as bars, a failed run in its own colour on top. */
function Days({ days }: { days: BotCard['figures']['days'] }) {
  const most = Math.max(1, ...days.map((d) => d.done + d.failed));
  const named = days.map((d) => ({
    ...d,
    name: new Date(`${d.key}T12:00:00`).toLocaleDateString('en-GB', {
      weekday: 'short',
    }),
  }));
  const says = (d: (typeof named)[number]) =>
    `${d.name} ${d.done + d.failed}${d.failed > 0 ? ` (${d.failed} failed)` : ''}`;
  const tall = (n: number) => ({ height: Math.max(3, (n / most) * 40) });
  return (
    <div
      className="bot-days"
      role="img"
      aria-label={`Runs a day: ${named.map(says).join(', ')}`}
    >
      {named.map((d) => (
        <div key={d.key} className="bot-day" title={says(d)}>
          <div className="bot-day-bars">
            {d.failed > 0 && (
              <span className="is-failed" style={tall(d.failed)} />
            )}
            {d.done > 0 && <span style={tall(d.done)} />}
            {d.done + d.failed === 0 && (
              <span className="is-none" style={{ height: 3 }} />
            )}
          </div>
          <span className="bot-day-name">{d.name.slice(0, 2)}</span>
        </div>
      ))}
    </div>
  );
}

/** The bot's own limit a day on this computer: tokens, or none when the field is empty. */
function OwnLimit({ project, card }: { project: string; card: BotCard }) {
  const id = useId();
  const { perDay, used } = card.limit;
  const shown = perDay === null ? '' : spacedNumber(perDay);
  const { run, error } = useBotActions(project);
  const [text, setText] = useState(shown);
  const [problem, setProblem] = useState<string | null>(null);
  /** What was saved last, which the page may not show yet. */
  const saved = useRef(perDay);
  useEffect(() => {
    saved.current = perDay;
    setText(shown);
  }, [perDay, shown]);
  const commit = async () => {
    const typed = text.trim();
    const none = typed === '' || typed.toLowerCase() === 'none';
    const n = none ? null : parseTokens(typed);
    if (!none && n === null)
      return setProblem(
        'Use whole numbers, grouped by three digits if at all: 100 000. Leave it empty for no limit.',
      );
    setProblem(null);
    setText(n === null ? '' : spacedNumber(n));
    if (n === saved.current) return;
    const was = saved.current;
    saved.current = n;
    if (
      !(await run(() => api().invoke('bot:limitOf', project, card.bot.id, n)))
    )
      saved.current = was;
  };
  return (
    <div className="bot-own-limit">
      <label htmlFor={id}>Limit for this bot</label>
      <span className="bot-own-limit-row">
        <input
          id={id}
          className="field mono"
          inputMode="numeric"
          placeholder="none"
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
        <span className="muted small">tokens a day</span>
      </span>
      <Refused why={problem ?? error} />
      <span className="muted small">
        It used {spacedNumber(used)} tokens today.{' '}
        <HelpTip label="Limit for this bot">
          <p>
            What this bot&rsquo;s runs and tries used on this computer since
            midnight, failed ones too. What you asked for when changing the bot
            counts for all bots only.
          </p>
          <p>
            When the limit is reached this bot takes no new work until midnight
            and the others carry on. It comes on top of the limit for all bots
            and never raises it. It is for this computer only.
          </p>
        </HelpTip>
      </span>
    </div>
  );
}

const NONE = 'None in the last 7 days';

/** A share of a limit: never nothing when something was used, never all of it before it is. */
export const shareWords = (share: number): string =>
  share > 0 && share < 0.01
    ? 'under 1%'
    : `${share < 1 ? Math.min(99, Math.round(share * 100)) : Math.floor(share * 100)}%`;

/** How much of today's limit for all bots is used, in the limit's own unit. */
function today(v: BotsView): { big: string; share: number | null } {
  const l = v.usage.limit;
  if (l.kind === 'none') return { big: 'No limit', share: null };
  const used = l.kind === 'tokens' ? v.usage.tokens : v.usage.eur;
  if (used === null) return { big: 'Not known', share: null };
  const share = used / l.perDay;
  return { big: shareWords(share), share };
}

/** The bot in figures: its cost and its runs of the last seven days, and today's limits. */
export function Figures({
  project,
  view,
  card,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
}) {
  const go = useStore((s) => s.go);
  const f = card.figures;
  const limit = today(view);
  const nearer = computerNearer(view);
  const builds = view.building?.limits[card.bot.id];
  const ofLimit =
    view.usage.limit.kind === 'eur'
      ? `${view.usage.eur === null ? '' : `${eur(view.usage.eur)} of `}${limitWords(view.usage.limit)}`
      : usageWords(view);
  return (
    <section aria-label="Figures" className="bot-figures">
      <Figure
        title="Cost, last 7 days"
        big={
          f.eur !== null ? eur(f.eur) : f.unpriced > 0 ? 'Not known' : 'No runs'
        }
        tip={
          <>
            <p>
              What this bot&rsquo;s runs used on this computer in the last 7
              days, today included. Practice runs, tries and failed runs count
              too, as they all cost money.
            </p>
            <p>
              The average is over the runs whose cost is known. Left out: runs
              without a known cost, tries you threw away, what you asked for
              when changing the bot, and your colleagues&rsquo; computers.
            </p>
          </>
        }
      >
        {f.eur === null && f.unpriced === 0 && (
          <span className="muted small">{NONE}</span>
        )}
        {f.averageEur !== null && f.averageEur > 0 && (
          <span className="muted small">
            about {f.averageEur < 0.005 ? 'less than €0.01' : eur(f.averageEur)}{' '}
            a run
          </span>
        )}
        {f.unpriced > 0 && (
          <span className="muted small">
            {f.eur !== null && 'and '}
            {plural(f.unpriced, 'run')} without a known cost
          </span>
        )}
        {f.tokens > 0 && (
          <span className="muted small">{compact(f.tokens)} tokens</span>
        )}
      </Figure>
      <Figure
        title="Runs, last 7 days"
        big={String(f.runs)}
        tip={
          <p>
            What this bot did by itself on this computer in the last 7 days,
            today last, also while it practises. Runs a person started to try it
            are left out, and so are your colleagues&rsquo; computers. A run
            that is going counts once it has ended.
          </p>
        }
      >
        <Days days={f.days} />
        <span className={`small ${f.failed > 0 ? 'text-warn' : 'muted'}`}>
          {f.failed > 0
            ? `${f.failed} failed`
            : f.runs > 0
              ? 'None failed'
              : botState(view, card) === 'needs-ok'
                ? 'It starts after your OK'
                : NONE}
        </span>
      </Figure>
      <Figure
        title="Today’s limit, all bots"
        big={limit.big}
        tip={
          <>
            <p>
              How much of the limit a day all bots of this project used on this
              computer since midnight: their runs, tries, failed runs, and what
              you asked for when changing a bot.
            </p>
            <p>When it is reached no bot takes new work here until midnight.</p>
          </>
        }
      >
        {limit.share !== null && (
          <span className="bot-share" aria-hidden="true">
            <i style={{ width: `${Math.min(100, limit.share * 100)}%` }} />
          </span>
        )}
        <span className="muted small">
          {ofLimit}{' '}
          <button
            type="button"
            className="link"
            onClick={() => go({ kind: 'bots', panel: 'limit' })}
          >
            Change the limit
          </button>
        </span>
        {nearer && (
          <span className="muted small">
            {nearer.text}{' '}
            <HelpTip label="All projects">
              <p>
                What the bots of all your projects used on this computer since
                midnight. It is shown when this limit is nearer than the
                project&rsquo;s own.
              </p>
            </HelpTip>
          </span>
        )}
        <OwnLimit project={project} card={card} />
        {builds && (
          <BuildLimit project={project} botId={card.bot.id} limit={builds} />
        )}
      </Figure>
      {card.keeper && (
        <Figure
          title="What the team answered"
          big={`${card.keeper.accepted} accepted`}
          tip={
            <>
              <p>
                Every answer the team gave to its proposals so far, from any
                computer, as the brain keeps them.
              </p>
              <p>
                Checked, proposed and asked are its runs on this computer in the
                last 7 days.
              </p>
            </>
          }
        >
          <span>{card.keeper.declined} declined</span>
          <span className="muted small">
            Last 7 days here: {plural(card.keeper.checked, 'closed item')}{' '}
            checked, {card.keeper.proposed} proposed, {card.keeper.asked} asked,{' '}
            {card.keeper.covered} already in the brain
          </span>
        </Figure>
      )}
    </section>
  );
}
