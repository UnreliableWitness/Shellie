import { trackerWords } from '../../../../shared/projectPages';
import {
  looksLikeToken,
  TOKEN_LIKE_NAME,
} from '../../../../shared/remoteIdentity';
import type { ReportLine } from '../../../../shared/projectReport';
import type { ProjectView } from '../../../../shared/projectView';
import { useStore } from '../../../store';
import { trackBrain } from '../brainActions';
import { FLAG_WORDS } from './partFlag';

type BotsFix = Extract<NonNullable<ReportLine['fix']>, { kind: 'bots' }>;

/** The report's bots line when bots wait for the person here; null when none does. */
export const botsWaiting = (
  lines: readonly ReportLine[] | undefined,
): BotsFix | null => {
  const fix = lines?.find((l) => l.about === 'bots')?.fix;
  return fix?.kind === 'bots' ? fix : null;
};

/**
 * Under the map: what the project page says around the parts. Its work items (the tracker), the accounts a computer
 * needs, the bots that help, and "1 bot waits for you" with Look at it when the report says one waits here (never a
 * to-do). Change these opens the project's form beside the map.
 */
export function ProjectGoodToKnow({
  project,
  bots,
  edited,
  connectionId,
  botsWait,
  onChange,
}: {
  project: ProjectView['project'];
  bots: ProjectView['bots'];
  /** The project's form holds an unsaved change. */
  edited: boolean;
  connectionId: string | null;
  botsWait: BotsFix | null;
  onChange: () => void;
}) {
  const go = useStore((s) => s.go);
  const setConnectionId = useStore((s) => s.setConnectionId);
  const facts = project.facts;
  const botNames = (facts?.bots ?? []).map(
    (b) => bots.find((x) => x.id === b)?.name ?? b,
  );
  const state =
    project.state === 'proposed'
      ? 'The project page is not in the brain yet.'
      : project.state === 'broken'
        ? `${FLAG_WORDS.broken}: the project page does not fit its form.`
        : edited
          ? FLAG_WORDS.unsaved
          : null;
  return (
    <section className="project-good" aria-label="Good to know">
      <h2 className="project-good-title">Good to know</h2>
      {state && <p className="project-good-state small">{state}</p>}
      <div className="project-good-items">
        <div>
          <h3>Work items</h3>
          <p className="muted">
            {facts
              ? trackerWords(facts.tracker, project.boardTitle)
              : 'Not written down yet.'}
          </p>
        </div>
        <div>
          <h3>Accounts you need</h3>
          <p className="muted">
            {facts?.signIns.length
              ? facts.signIns
                  .map((n) => (looksLikeToken(n) ? TOKEN_LIKE_NAME : n))
                  .join(', ')
              : 'None written down.'}
          </p>
        </div>
        <div>
          <h3>Bots that help</h3>
          <p className="muted">
            {botNames.length ? botNames.join(', ') : 'None written down.'}
          </p>
          {botsWait && (
            <p className="project-good-wait">
              <span>
                {botsWait.expected === 1
                  ? '1 bot waits for you.'
                  : `${botsWait.expected} bots wait for you.`}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  trackBrain('project-computer-fix', { fix: 'bots' });
                  if (connectionId) setConnectionId(connectionId);
                  go(
                    botsWait.botId
                      ? { kind: 'bot', botId: botsWait.botId }
                      : { kind: 'bots' },
                  );
                }}
              >
                {botsWait.expected === 1 ? 'Look at it' : 'Look at them'}
              </button>
            </p>
          )}
        </div>
      </div>
      <div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          data-change-these
          onClick={onChange}
        >
          Change these
        </button>
      </div>
    </section>
  );
}
