import type { ReactNode } from 'react';
import { AUDIT_LIMIT_DEFAULT } from '../../../../shared/bots';
import { dayLimit, type Used } from '../../../../shared/dayLimit';
import { botState } from '../../../../shared/botState';
import type { BotCard, BotsView } from '../../../../shared/botView';
import { compact, eur, plural } from '../../../format';
import { useStore } from '../../../store';
import { LimitLine } from '../../cost/LimitLine';
import { amount, usedAlone, usedOfLimit } from '../../cost/limitWords';
import { HelpTip } from '../../ui';
import {
  AUDITOR_APART,
  computerNearer,
  hasAuditor,
  limitWords,
  usageWords,
} from '../botWords';

/** What the Security auditor may use a day until a person sets its limit. */
const AUDIT_LIMIT = dayLimit(AUDIT_LIMIT_DEFAULT, null);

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

const NONE = 'None in the last 7 days';

/** A share of a limit: never nothing when something was used, never all of it before it is. */
export const shareWords = (share: number): string =>
  share > 0 && share < 0.01
    ? 'under 1%'
    : `${share < 1 ? Math.min(99, Math.round(share * 100)) : Math.floor(share * 100)}%`;

/** How much of a limit is used today, in the limit's own unit. */
function today(
  l: BotsView['usage']['limit'],
  u: Used,
): { big: string; share: number | null } {
  if (l.kind === 'none') return { big: 'No limit', share: null };
  const used = l.kind === 'tokens' ? u.tokens : u.eur;
  if (used === null) return { big: 'Not known', share: null };
  const share = used / l.perDay;
  return { big: shareWords(share), share };
}

const Share = ({ share }: { share: number }) => (
  <span className="bot-share" aria-hidden="true">
    <i style={{ width: `${Math.min(100, share * 100)}%` }} />
  </span>
);

/** The Security auditor's limit of the day: its own, and the only one that counts what it uses. */
function AuditLimit({ card }: { card: BotCard }) {
  const go = useStore((s) => s.go);
  const { own, used } = card.limit;
  const limit = own ?? AUDIT_LIMIT;
  const { big, share } = today(limit, used);
  return (
    <Figure
      title="Today’s limit for this bot"
      big={big}
      tip={
        <>
          <p>
            What its runs used on this computer since midnight, of a limit that
            is for this bot alone. Failed runs count too. A run that is going
            counts once it has ended, and is stopped when it reaches the limit.
            When the limit is reached the bot waits until midnight.
          </p>
          <p>
            It takes nothing from the limit of the project&rsquo;s bots, nor
            from this computer&rsquo;s limit for all projects, and those do not
            stop it.
          </p>
          <p>
            What does stop it too: the monthly budget its agent is paid from,
            today&rsquo;s share of that budget, and the limit of your plan with
            the agent.
          </p>
        </>
      }
    >
      {share !== null && <Share share={share} />}
      <span className="muted small">
        {usedOfLimit(limit, used)}
        {limit.kind === 'tokens' &&
          used.eur !== null &&
          ` · ${eur(used.eur)}`}{' '}
        <button
          type="button"
          className="link"
          onClick={() => go({ kind: 'cost', tab: 'limits' })}
        >
          Change the limit
        </button>
      </span>
      <span className="muted small">
        {own
          ? `You set this. Empty it there to go back to ${amount(AUDIT_LIMIT.kind, AUDIT_LIMIT.perDay)}.`
          : 'This is what Shellie gives it until you set a limit.'}
      </span>
    </Figure>
  );
}

/** The bot in figures: its cost and its runs of the last seven days, and today's limits. */
export function Figures({ view, card }: { view: BotsView; card: BotCard }) {
  const go = useStore((s) => s.go);
  const f = card.figures;
  const limit = today(view.usage.limit, view.usage);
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
      {card.bot.kind === 'auditor' ? (
        <AuditLimit card={card} />
      ) : (
        <Figure
          title="Today’s limit, all bots"
          big={limit.big}
          tip={
            <>
              <p>
                How much of the daily limit all bots of this project used on
                this computer since midnight: their runs, tries, failed runs,
                and what you asked for when changing a bot.
              </p>
              <p>
                When it is reached no bot takes new work here until midnight.
              </p>
              {hasAuditor(view) && <p>{AUDITOR_APART}</p>}
            </>
          }
        >
          {limit.share !== null && <Share share={limit.share} />}
          <span className="muted small">
            {ofLimit}{' '}
            <button
              type="button"
              className="link"
              onClick={() => go({ kind: 'cost', tab: 'limits' })}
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
          <LimitLine
            label="Limit for this bot"
            limit={card.limit.own}
            used={card.limit.used}
            none={`none of its own, ${usedAlone(card.limit.used)} used today`}
          />
          {builds && (
            <LimitLine
              label="Limit for its builds"
              limit={builds.limit}
              used={builds.used}
            />
          )}
        </Figure>
      )}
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
