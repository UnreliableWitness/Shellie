import { useEffect, useMemo, useRef } from 'react';
import type { BrainPageRow } from '../../../../shared/brain';
import type { Sky } from '../sky/skyLayout';
import type { SkyPick } from '../sky/SkyView';
import { LinksFailed } from './ConnectCard';
import { KIND_WORDS } from './kindWords';
import type { PageLinks } from './usePageLinks';

/** The most pages and parts under "Goes with". */
const MAX_LINKS = 9;

type Near = {
  path: string;
  title: string;
  links: number;
  /** The star and the part, when this line is what a page says it lives in (not a link in text). */
  pair?: { page: string; repository: string };
};

/** The pages and parts a star or part goes with, the most linked first. */
export function goesWith(
  sky: Sky,
  pick: SkyPick,
  /** The parts each page says it lives in (its front matter), by page path. */
  lives: ReadonlyMap<string, readonly string[]> = new Map(),
): Near[] {
  const chosen =
    pick.kind === 'star' ? sky.stars[pick.index] : sky.parts[pick.index];
  const pairOf = (a: string, b: string, aIsStar: boolean) => {
    const [page, repository] = aIsStar ? [a, b] : [b, a];
    return lives.get(page)?.includes(repository)
      ? { page, repository }
      : undefined;
  };
  const star = (i: number): Near => {
    const { path, title, links, parts } = sky.stars[i];
    return {
      path,
      title,
      links: links.length + parts.length,
      pair: pick.kind === 'part' ? pairOf(chosen.path, path, false) : undefined,
    };
  };
  const linksOf = (part: number) =>
    sky.partLinks.flatMap(([a, b]) =>
      a === part ? [b] : b === part ? [a] : [],
    );
  const part = (i: number): Near => {
    const { path, title, links } = sky.parts[i];
    return {
      path,
      title,
      links: links.length + linksOf(i).length,
      pair: pick.kind === 'star' ? pairOf(chosen.path, path, true) : undefined,
    };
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
  rows,
  links,
  onAnswer,
  onChoose,
  onOpen,
  onClose,
}: {
  sky: Sky;
  pick: SkyPick;
  /** Its page. */
  page: BrainPageRow;
  /** All the pages, for what each says it lives in. */
  rows: BrainPageRow[];
  /** Why each page was linked to each part (a link without one was noted when the page was written), and Remove. */
  links: PageLinks;
  /** Set when there is a question about it. */
  onAnswer: (() => void) | null;
  onChoose(path: string): void;
  /** Reads the page; for a part, shows it in the project. */
  onOpen(): void;
  onClose(): void;
}) {
  const lives = useMemo(
    () => new Map(rows.map((r) => [r.path, r.repositories])),
    [rows],
  );
  const near = useMemo(() => goesWith(sky, pick, lives), [sky, pick, lives]);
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
            {near.slice(0, MAX_LINKS).map((n) => {
              const { pair } = n;
              return (
                <li key={n.path}>
                  <button
                    type="button"
                    className="link"
                    onClick={() => onChoose(n.path)}
                  >
                    {n.title}
                  </button>
                  {pair && (
                    <span className="bhome-why">
                      <span className="muted">
                        {links.view?.reasons[pair.page]?.[pair.repository] ??
                          'Noted when this page was written'}
                      </span>
                      <button
                        type="button"
                        className="link"
                        aria-label={`Remove the line to ${n.title}`}
                        disabled={links.busy}
                        onClick={() => links.remove(pair.page, pair.repository)}
                      >
                        Remove
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {more > 0 && <span className="muted">and {more} more</span>}
        </div>
      )}
      {links.failed && <LinksFailed links={links} />}
    </section>
  );
}
