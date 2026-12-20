import { useEffect, useState } from 'react';
import type { BotTeamDid, BotTeamWeek, BotsView } from '../../shared/botView';
import { api } from '../api';
import { BotAvatar } from '../components/bots/BotAvatar';
import { BotBack, BotsLoading } from '../components/bots/BotsLoading';
import { computerOf } from '../components/bots/botWords';
import { botError } from '../components/bots/useBotActions';
import { useBotsState, useTrackerWords } from '../components/bots/useBots';
import { PageHeader } from '../components/ui';
import { dateTime } from '../format';

/** What a bot did, as the row says it. */
export function didWords(d: BotTeamDid, v: BotsView): string {
  switch (d.kind) {
    case 'reviewed':
      return `Read ${d.what}`;
    case 'merged-read':
      return `Read merged ${d.what}`;
    case 'build-read':
      return `Read the failed build ${d.what}`;
    case 'fix-opened':
      return `Opened a fix as ${d.what}`;
    case 'item-checked':
      return v.bots.find((b) => b.bot.id === d.botId)?.bot.kind === 'triage'
        ? `Triaged ${d.what}`
        : `Checked ${d.what}`;
  }
}

/** The bots' week on every computer, from Azure DevOps: asked once when the page opens, never on a timer. */
export function BotTeamWeekScreen() {
  const { view, failed, retry, project } = useBotsState();
  const { tracker } = useTrackerWords();
  const [week, setWeek] = useState<
    | { state: 'loading' }
    | { state: 'failed'; why: string }
    | { state: 'ok'; value: BotTeamWeek }
  >({ state: 'loading' });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (project === null) return;
    let live = true;
    setWeek({ state: 'loading' });
    api()
      .invoke('bot:teamWeek', project)
      .then(
        (value) => live && setWeek({ state: 'ok', value }),
        (e: unknown) => live && setWeek({ state: 'failed', why: botError(e) }),
      );
    return () => {
      live = false;
    };
  }, [project, n]);
  const back = <BotBack to={{ kind: 'bots' }} label="Bots" />;
  if (project === null || view === null)
    return (
      <BotsLoading
        noProject={project === null}
        title="The team this week"
        failed={failed}
        retry={retry}
        before={back}
      />
    );
  const botOf = (id: string | null) =>
    view.bots.find((b) => b.bot.id === id) ?? null;
  return (
    <div className="page bots">
      <PageHeader
        inline
        title="The team this week"
        before={back}
        after={
          <span className="muted small bots-sub">
            what the bots did on every computer in the last seven days, as{' '}
            {tracker} has it
          </span>
        }
      />
      <div className="page-body bots-body">
        {week.state === 'loading' ? (
          <p role="status" className="muted">
            Asking {tracker} what the bots did&hellip;
          </p>
        ) : week.state === 'failed' ? (
          <div className="card bot-failed" role="alert">
            <strong>Could not ask {tracker} what the bots did.</strong>
            <span className="muted">{week.why}</span>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() => setN((x) => x + 1)}
              >
                Try again
              </button>
            </div>
          </div>
        ) : week.value.did.length === 0 ? (
          <p className="muted">The bots did nothing in the last week.</p>
        ) : (
          <table className="card bot-runs bot-team-week">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Bot</th>
                <th scope="col">What</th>
                <th scope="col">Whose computer</th>
                <th scope="col">
                  <span className="visually-hidden">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {week.value.did.map((d, i) => {
                const card = botOf(d.botId);
                return (
                  <tr key={`${d.kind}:${d.url ?? ''}:${d.at}:${i}`}>
                    <td className="muted small">{dateTime(d.at)}</td>
                    <td>
                      <span className="bot-run-line">
                        {card && (
                          <BotAvatar creature={card.creature} size={24} />
                        )}
                        <span>
                          {card?.bot.name ??
                            (d.botId ? d.botId : 'A failed-build bot')}
                        </span>
                      </span>
                    </td>
                    <td className="bot-run-item">
                      <span className="bot-run-title" title={d.what}>
                        {didWords(d, view)}
                      </span>
                    </td>
                    <td className="muted">{d.by ? computerOf(d.by) : ''}</td>
                    <td className="num">
                      {d.url && (
                        <button
                          type="button"
                          className="link"
                          onClick={() =>
                            void api().invoke('shell:openExternal', d.url!)
                          }
                        >
                          Open
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {week.state === 'ok' && (
          <p className="muted small">
            Every computer shows the same list. A fix kept on a computer, or
            pushed to a pull request&rsquo;s branch, is not in {tracker} and
            does not show.
            {week.value.unread.length > 0 &&
              ` Could not read: ${week.value.unread.join(', ')}.`}
          </p>
        )}
      </div>
    </div>
  );
}
