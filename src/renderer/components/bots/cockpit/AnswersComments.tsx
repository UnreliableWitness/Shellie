import { ASKED_ROUNDS } from '../../../../shared/botAsked';
import type { BotsView } from '../../../../shared/botView';
import { api } from '../../../api';
import { shortDate } from '../../../format';
import { HelpTip } from '../../ui';
import { Refused } from '../BotBits';
import { useBotActions } from '../useBotActions';

/** Whether the Implementer changes its open pull requests by itself after a comment. */
export function AnswersComments({
  project,
  view,
  botId,
}: {
  project: string;
  view: BotsView;
  botId: string;
}) {
  const { run, busy, error } = useBotActions(project);
  const since = view.settings.answers[botId] ?? null;
  const isPractising =
    view.bots.find((b) => b.bot.id === botId)?.bot.shadow === true;
  const isGithub = view.provider === 'github';
  const say = (on: boolean) =>
    void run(() => api().invoke('bot:answersOf', project, botId, on));
  return (
    <section
      aria-label="Comments on its pull requests"
      className="bots-section"
    >
      <h2 className="home-band-title">
        Comments on its pull requests{' '}
        <HelpTip label="Comments on its pull requests">
          <p>
            When you comment on a pull request the bot made, it changes the code
            in the same task, checks and reviews it again, pushes it, and
            answers under your comment. It waits until nobody wrote for ten
            minutes, so that a whole review is one round.
          </p>
          <p>
            After {ASKED_ROUNDS} rounds it stops and says that a person is
            needed. Merging always stays with a person.
          </p>
          <p>
            {isGithub
              ? 'It only follows people who may push to the repository.'
              : 'It only follows people who pushed to the repository in the last 90 days: Azure DevOps lets people comment who can only read. Somebody who never pushes is not answered.'}
          </p>
          <p>
            The switch is for this computer: the bot pushes and answers in your
            name.
          </p>
        </HelpTip>
      </h2>
      <div className="card bot-past">
        <p>
          {since === null
            ? 'The bot does nothing with comments now. You change its pull requests yourself.'
            : `It changes its pull requests after your comments, since ${shortDate(since)}.`}
        </p>
        {since !== null && isPractising && (
          <p className="muted small">
            The bot is practising, so it changes nothing now.
          </p>
        )}
        <div className="actions actions-start">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => say(since === null)}
          >
            {since === null ? 'Let it answer comments' : 'Stop this'}
          </button>
        </div>
        <Refused why={error} />
      </div>
    </section>
  );
}
