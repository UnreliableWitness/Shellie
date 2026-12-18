import type { Way } from './ShareParts';

/** The first question of sharing: which of the two ways, with what each needs. */
export function ShareChoice({
  brainName,
  back,
  onWay,
  onClose,
}: {
  brainName: string;
  /** The person came back here from a guide: the focus starts on the first way. */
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
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- only after the person's own Back
            autoFocus={back}
            onClick={() => onWay('teams')}
          >
            Share through Teams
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
            Share through git
          </button>
        </div>
      </div>
      <div className="share-row">
        <button type="button" className="link small" onClick={onClose}>
          Not now
        </button>
      </div>
    </>
  );
}
