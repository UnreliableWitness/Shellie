import type { BuildIdea, Evidence } from '../../../shared/botBuild';
import type { BuildView } from '../../../shared/buildView';
import { HelpTip } from '../ui';
import { ideaWords } from './buildWords';

/** What the builder ran, each with what it saw. */
export const EvidenceList = ({ of }: { of: Evidence[] }) => (
  <ul className="build-evidence">
    {of.map((e, i) => (
      <li key={i}>
        <code>{e.ran}</code>
        <span>{e.saw}</span>
      </li>
    ))}
  </ul>
);

/** Which way of working a part came from, or that it is the builder's own way. */
export const IdeaOf = ({ idea }: { idea: BuildIdea | null }) => (
  <span className="muted small">
    {ideaWords(idea)}
    {idea && <>: when {idea.when}</>}
  </span>
);

/** What the figures beside a way are made of. */
export const RouteTip = () => (
  <HelpTip label="The route it took">
    <p>
      The builder says this itself. The project&rsquo;s ways of working are
      ideas to it, and it may take a better route. A rule on this project binds
      it: it says which step it left out.
    </p>
    <p>
      <strong>5 of 6 ended well</strong>: of the work that followed this way and
      has ended, how much was merged without a change asked, when this build
      began.
    </p>
  </HelpTip>
);

/** The route from the item to the change, with where each part came from. */
export function BuildRoute({ b }: { b: BuildView }) {
  return (
    <ol className="card build-route">
      {b.route.map((p, i) => (
        <li key={i}>
          <span>
            {p.did}
            {p.instead && <span className="muted"> {p.instead}</span>}
          </span>
          <IdeaOf idea={p.idea} />
        </li>
      ))}
      {b.leftOut.map((l, i) => (
        <li key={`left-${i}`}>
          <span>
            Left out step {l.step}: {l.why}
          </span>
          <IdeaOf idea={l.idea} />
        </li>
      ))}
    </ol>
  );
}
