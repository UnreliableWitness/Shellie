import type { BuildView } from '../../../shared/buildView';
import { LOOK_SAID } from '../../../shared/botLook';
import { dateTime } from '../../format';
import { HelpTip } from '../ui';

const CAME: Record<
  Exclude<NonNullable<BuildView['looked']>['came'], 'found'>,
  string
> = {
  nothing: 'It saw nothing there that helps with this item.',
  time: 'It was not done in its time, so the build went on without.',
  failed: 'It could not look, so the build went on without.',
};

/** What the bot asked of the log of the running app, when, and what it found. */
export function BuildLooked({ b }: { b: BuildView }) {
  const { looked } = b;
  if (!looked) return null;
  return (
    <section aria-label="In the log of the app" className="build-part">
      <h4>
        In the log of the app{' '}
        <HelpTip label="In the log of the app">
          <p>
            Before it built, another agent read the log of the running app. It
            can only read. Shellie takes mail addresses, long numbers and
            secrets out first.
          </p>
          <p>
            What it found stays on this computer. The builder takes it as a lead
            and checks it in the code.
          </p>
        </HelpTip>
      </h4>
      {looked.came === 'found' ? (
        <p className="build-says">{looked.found}</p>
      ) : (
        <p>{CAME[looked.came]}</p>
      )}
      {looked.why && <p className="muted small">{looked.why}</p>}
      {looked.asks.length > 0 && (
        <ul className="build-list" aria-label="What it looked at">
          {looked.asks.map((a, i) => (
            <li key={i}>
              <span>
                {LOOK_SAID[a.question] ?? a.question} of {a.log}, last {a.hours}{' '}
                h{a.word ? `, with “${a.word}”` : ''}{' '}
                <span className="muted small">{dateTime(a.at)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
