import {
  PAST,
  pastScore,
  sameItems,
  type PastItem,
  type PastTest,
  type PastVerdict,
} from '../../../../shared/botPast';
import type { BotsView } from '../../../../shared/botView';
import { compact, eur, plural } from '../../../format';
import { api } from '../../../api';
import { HelpTip } from '../../ui';
import { Refused } from '../BotBits';
import { botModelLabel } from '../../../../shared/bots';
import { useBotActions } from '../useBotActions';

const VERDICT: Record<PastVerdict, { says: string; tone: string }> = {
  same: { says: 'The same change', tone: 'good' },
  other: { says: 'Another way that works', tone: 'good' },
  part: { says: 'Part is missing', tone: 'warn' },
  no: { says: 'Would not work', tone: 'bad' },
  asked: { says: 'Would have asked', tone: 'warn' },
  failed: { says: 'No answer', tone: 'none' },
};

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const score = (t: PastTest): string => {
  const { good, of } = pastScore(t);
  return `${good} of ${of}`;
};

/** One item: what the approach comes to, and behind it what it would have done. */
function Row({ i }: { i: PastItem }) {
  const { says, tone } = VERDICT[i.verdict];
  return (
    <li>
      <details>
        <summary>
          <span className={`bot-past-verdict is-${tone}`}>{says}</span>
          <span>
            #{i.itemId} {i.title}
          </span>
        </summary>
        <div className="bot-past-more">
          <p>{i.why}</p>
          {i.missed.length > 0 && (
            <>
              <h4>What it left out</h4>
              <ul>
                {i.missed.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </>
          )}
          {i.cause && (
            <>
              <h4>What it found</h4>
              <p>{i.cause}</p>
            </>
          )}
          {i.plan.length > 0 && (
            <>
              <h4>What it would have done</h4>
              <ol>
                {i.plan.map((p, n) => (
                  <li key={n}>{p}</li>
                ))}
              </ol>
            </>
          )}
          <p className="muted small">
            {i.files &&
              `It named ${i.files.named} of the ${plural(i.files.changed, 'file')} that changed. `}
            {i.ways.length > 0
              ? `Ways of working it used: when ${i.ways.join('; when ')}. `
              : ''}
            Merged as pull request {i.pr.id} in {i.pr.repo}.
          </p>
          {i.url && (
            <button
              type="button"
              className="link small"
              onClick={() => void api().invoke('shell:openExternal', i.url!)}
            >
              Open the item
            </button>
          )}
        </div>
      </details>
    </li>
  );
}

/** How the Implementer would have done items people finished: a number before anyone trusts it. */
export function PastTests({
  project,
  view,
  botId,
}: {
  project: string;
  view: BotsView;
  botId: string;
}) {
  const { run, busy, error } = useBotActions(project);
  const { tests, going } = view.past;
  const start = (again: boolean) =>
    void run(() => api().invoke('bot:pastTest', project, botId, again));
  const now = tests.find((t) => t.id === going?.id) ?? null;
  // A test that only just began has nothing to show yet: the one before stays.
  const shown = now ?? tests[0] ?? null;
  const before =
    shown &&
    tests.find((t) => t !== shown && t.at < shown.at && sameItems(t, shown));
  return (
    <section aria-label="Test on finished items" className="bots-section">
      <h2 className="home-band-title">
        Test on finished items{' '}
        <HelpTip label="Test on finished items">
          <p>
            It takes the last {PAST.items} items people finished with one pull
            request. For each the bot gets the item, the code from before the
            change and the brain as it was then, with today&rsquo;s ways of
            working. It writes what it would do. A second agent, with the same
            model, holds that beside what was merged.
          </p>
          <p>
            It counts what comes to the same change, and another way that also
            does what the item asks. A few items say little, and an agent judges
            them: read the ones you know. An item somebody rewrote after it was
            done can give the answer away.
          </p>
          <p>
            Tokens and cost are of both agents. They count for the day&rsquo;s
            limit of all bots.
          </p>
        </HelpTip>
      </h2>
      <div className="card bot-past">
        {shown && shown.items.length > 0 ? (
          <>
            <p>
              <strong className="bot-figure-big">{score(shown)}</strong> would
              have worked
            </p>
            <p className="muted small">
              {day(shown.at)} · {botModelLabel(shown.model)} ·{' '}
              {compact(shown.tokens)} tokens
              {shown.eur !== null && ` · ${eur(shown.eur)}`}
              {before &&
                ` · the same items on ${day(before.at)}: ${score(before)}`}
            </p>
            <ul className="bot-past-items">
              {shown.items.map((i) => (
                <Row key={`${i.repo}#${i.itemId}`} i={i} />
              ))}
            </ul>
          </>
        ) : (
          !going && (
            <p>
              See how it would have done the last {PAST.items} items people
              finished. It only writes its approach; nothing is built and
              nothing is written on the items.
            </p>
          )
        )}
        {!going && shown?.state === 'failed' && (
          <p className="text-warn small" role="status">
            The test ended early: {shown.reason}
          </p>
        )}
        {!going && shown?.state === 'stopped' && (
          <p className="muted small">The test was stopped.</p>
        )}
        <div className="actions">
          {going ? (
            <>
              <span role="status">
                {going.stopping
                  ? 'Stopping…'
                  : going.title
                    ? `Testing ${(now?.items.length ?? 0) + 1}${now ? ` of ${now.keys.length}` : ''}: ${going.title}`
                    : 'Looking for finished items, or waiting for a bot that is at work…'}
              </span>
              <button
                type="button"
                className="btn"
                disabled={busy || going.stopping}
                onClick={() =>
                  void run(() => api().invoke('bot:pastStop', project))
                }
              >
                Stop
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => start(false)}
              >
                {shown ? 'Test the newest items' : 'Test it'}
              </button>
              {tests.some((t) => t.keys.length > 0) && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => start(true)}
                >
                  Test the same items again
                </button>
              )}
            </>
          )}
        </div>
        <Refused why={error} />
      </div>
    </section>
  );
}
