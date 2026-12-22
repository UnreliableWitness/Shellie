import { useEffect, useMemo, useRef } from 'react';
import type { BrainPageRow } from '../../../../shared/brain';
import type { Sky } from '../sky/skyLayout';
import type { SkyPick } from '../sky/SkyView';
import { KIND_WORDS } from './kindWords';

/** The most pages and parts under "Goes with". */
const MAX_LINKS = 9;

type Near = { path: string; title: string; links: number };

/** The pages and parts a star or part goes with, the most linked first. */
export function goesWith(sky: Sky, pick: SkyPick): Near[] {
  const star = (i: number): Near => {
    const { path, title, links, parts } = sky.stars[i];
    return { path, title, links: links.length + parts.length };
  };
  const linksOf = (part: number) =>
    sky.partLinks.flatMap(([a, b]) =>
      a === part ? [b] : b === part ? [a] : [],
    );
  const part = (i: number): Near => {
    const { path, title, links } = sky.parts[i];
    return { path, title, links: links.length + linksOf(i).length };
  };
  const near =
    pick.kind === 'star'
      ? [
          ...sky.stars[pick.index].links.map(star),
          ...sky.stars[pick.index].parts.map(part),
        ]
      : [
          ...sky.parts[pick.index].links.map(star),
          ...linksOf(pick.index).map(part),
        ];
  return near.sort(
    (a, b) => b.links - a.links || a.title.localeCompare(b.title),
  );
}

/** The chosen star or part, in the place of the column beside the sky. */
export function HomePanel({
  sky,
  pick,
  page,
  onAnswer,
  onChoose,
  onOpen,
  onClose,
}: {
  sky: Sky;
  pick: SkyPick;
  /** Its page. */
  page: BrainPageRow;
  /** Set when there is a question about it. */
  onAnswer: (() => void) | null;
  onChoose(path: string): void;
  /** Reads the page; for a part, shows it in the project. */
  onOpen(): void;
  onClose(): void;
}) {
  const near = useMemo(() => goesWith(sky, pick), [sky, pick]);
  const more = near.length - MAX_LINKS;
  // The keyboard goes along with the choice, and where the column is under the sky the panel comes into view.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), [page.path]);
  return (
    <section className="bhome-card bhome-panel" aria-label="Chosen">
      <div className="bhome-card-head">
        <div>
          <span className="muted">{KIND_WORDS[page.type].one}</span>
          <h2 ref={title} tabIndex={-1}>
            {page.title}
          </h2>
        </div>
        <button type="button" className="link" onClick={onClose}>
          Close
        </button>
      </div>
      {page.summary && <p className="bhome-panel-line">{page.summary}</p>}
      {onAnswer && (
        <div className="bhome-panel-asks">
          <span>Shellie has a question about this.</span>
          <button type="button" className="btn" onClick={onAnswer}>
            Answer
          </button>
        </div>
      )}
      <div>
        <button type="button" className="btn btn-primary" onClick={onOpen}>
          {pick.kind === 'part' ? 'See how it fits in' : 'Open this page'}
        </button>
      </div>
      {near.length > 0 && (
        <div>
          <h3 id="bhome-near">Goes with</h3>
          <ul className="bhome-near" aria-labelledby="bhome-near">
            {near.slice(0, MAX_LINKS).map((n) => (
              <li key={n.path}>
                <button
                  type="button"
                  className="link"
                  onClick={() => onChoose(n.path)}
                >
                  {n.title}
                </button>
              </li>
            ))}
          </ul>
          {more > 0 && <span className="muted">and {more} more</span>}
        </div>
      )}
    </section>
  );
}
