import { useId, useState } from 'react';
import { useStore } from '../../../store';
import { TwoWays } from '../share/ShareChoice';

/** Whether brains in Teams folders are offered (the setting is off by default). */
export const useTeamsSharing = (): boolean =>
  useStore((s) => s.settings?.teamsSharing === true);

/** The field for what a colleague sent: a `shellie://join` link, or the address of the repo the brain lives in. */
export function JoinLinkForm({
  from,
  focus = false,
}: {
  from?: 'get-started';
  /** The person came here by a press: the focus starts in the field. */
  focus?: boolean;
}) {
  const go = useStore((s) => s.go);
  const id = useId();
  const [link, setLink] = useState('');
  return (
    <form
      className="conn-form"
      aria-label="Join a shared brain"
      onSubmit={(e) => {
        e.preventDefault();
        if (link.trim())
          go({ kind: 'brain-join', link: link.trim(), ...(from && { from }) });
      }}
    >
      <label htmlFor={id}>Join a shared brain</label>
      <input
        id={id}
        className="field mono"
        placeholder="shellie://join?… or https://github.com/acme/project-brain"
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- only after the person's own press
        autoFocus={focus}
        value={link}
        onChange={(e) => setLink(e.target.value)}
      />
      <span />
      <span className="small muted">
        The join link a colleague sent, or the address of the repo their brain
        lives in.
      </span>
      <span />
      <div className="actions">
        <button type="submit" className="btn btn-sm" disabled={!link.trim()}>
          Join
        </button>
      </div>
    </form>
  );
}

/**
 * Join a colleague's brain: the choice between a Teams folder and git, whose guides are on the join screen. While
 * `teamsSharing` is off there is no choice, only the field for a link or address. `from: 'get-started'`: the join
 * screen stays inside first-run setup.
 */
export function JoinSharedBrain({
  from,
  onPress,
}: {
  from?: 'get-started';
  onPress?: () => void;
}) {
  const go = useStore((s) => s.go);
  if (!useTeamsSharing()) return <JoinLinkForm from={from} />;
  return (
    <section className="join-choice" aria-label="Join a shared brain">
      <h2>Join a shared brain</h2>
      <p className="small muted">
        Pick the way your team shares it. Not sure? Ask the person who shared
        it.
      </p>
      <TwoWays
        verb="Join"
        focus={false}
        onWay={(way) => {
          onPress?.();
          go({ kind: 'brain-join', way, ...(from && { from }) });
        }}
      />
    </section>
  );
}
