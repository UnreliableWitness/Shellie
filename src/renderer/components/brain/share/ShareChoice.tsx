import type { Way } from './ShareParts';

/** The two ways a brain is shared, and joined, with what each needs. */
export function TwoWays({
  verb,
  focus,
  onWay,
}: {
  verb: 'Share' | 'Join';
  /** The person came here by a press: the focus starts on the first way. */
  focus: boolean;
  onWay: (way: Way) => void;
}) {
  return (
    <div className="share-ways">
      <div className="share-way">
        <h3>Through Teams</h3>
        <p>A folder in your project&apos;s Teams channel.</p>
        <ul className="small muted">
          <li>Everyone in the channel can use it</li>
          <li>No extra sign-in</li>
          <li>Needs the OneDrive app on each computer</li>
        </ul>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- only after the person's own press
          autoFocus={focus}
          onClick={() => onWay('teams')}
        >
          {verb} through Teams
        </button>
      </div>
      <div className="share-way">
        <h3>Through git</h3>
        <p>A repo on GitHub, Azure DevOps or another git host.</p>
        <ul className="small muted">
          <li>Everyone needs an account with access to the repo</li>
          <li>Each computer signs in once</li>
          <li>Works without OneDrive</li>
        </ul>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onWay('git')}
        >
          {verb} through git
        </button>
      </div>
    </div>
  );
}

/** The first question of sharing: which of the two ways. */
export function ShareChoice({
  brainName,
  back,
  onWay,
  onClose,
}: {
  brainName: string;
  /** The person came back here from a guide. */
  back: boolean;
  onWay: (way: Way) => void;
  onClose: () => void;
}) {
  return (
    <>
      <h2>Share the {brainName} brain</h2>
      <p className="small muted">
        Colleagues get the same pages and add to them. Pick one way; you can
        read what each needs first.
      </p>
      <TwoWays verb="Share" focus={back} onWay={onWay} />
      <div className="share-row">
        <button type="button" className="link small" onClick={onClose}>
          Not now
        </button>
      </div>
    </>
  );
}
