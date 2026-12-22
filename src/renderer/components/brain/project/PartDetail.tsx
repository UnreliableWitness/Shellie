import {
  Fragment,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { BrainPageRow } from '../../../../shared/brain';
import { knownTool, rangeWords } from '../../../../shared/projectNeeds';
import type { RepositoryFacts } from '../../../../shared/projectPages';
import type {
  ProjectViewRepository,
  RepositoryHere,
} from '../../../../shared/projectView';
import type { Link } from './partLinks';
import { RELATION_PHRASE, ROLE_PHRASE } from './partWords';

const HERE_WORDS: Record<RepositoryHere, string> = {
  added: 'On this computer',
  discovered: 'On this computer, found by Shellie',
  'not-here': 'Not on this computer',
};

/** How many of the pages about a part show before "Show all N". */
const FIRST_PAGES = 4;

/** What must be installed to run a part, in words: "Node 22 or newer, .NET 9". */
export const needsWords = (needs: RepositoryFacts['needs']): string =>
  needs.length
    ? needs
        .map((n) => {
          const tool = knownTool(n.tool)?.name ?? n.tool.trim();
          const range = n.range.trim();
          return range ? `${tool} ${rangeWords(range)}` : tool;
        })
        .join(', ')
    : 'Nothing written down';

/** The pages that say they are about a part (`repositories` of the brain's page rows), its own page left out. */
export const pagesAbout = (
  rows: readonly BrainPageRow[],
  path: string,
): BrainPageRow[] =>
  rows.filter((r) => r.path !== path && r.repositories.includes(path));

/** One sentence of "How it fits": `before`, the other part's name (a button), `after`. */
export type FitItem = {
  path: string;
  name: string;
  before: string;
  after: string;
};
export type FitGroup = { title: string; items: FitItem[] };

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * How a part fits with the others, in groups and each sentence once: what it needs to work, what it looks things up
 * in, who uses it and the examples (one sentence per other part, whichever way, or both ways). Empty groups are left
 * out. `name` of an item is the other part's name; the sentences say "it" for the part itself, but for an example
 * both ways, which names both (`partName`).
 */
export function fitGroups(
  links: { ins: Link[]; outs: Link[] },
  nameOf: (path: string) => string,
  partName: string,
): FitGroup[] {
  const item = (path: string, before: string, after: string): FitItem => ({
    path,
    name: nameOf(path),
    before,
    after,
  });
  const needs = links.outs
    .filter(
      (l) =>
        l.relation === 'callsRepository' ||
        l.relation === 'dependsOnRepository',
    )
    .map((l) => item(l.to, `${capital(RELATION_PHRASE[l.relation])} `, ''));
  const looks = links.outs
    .filter((l) => l.relation === 'usesRepositoryAsReference')
    .map((l) => item(l.to, '', ''));
  const users = links.ins
    .filter((l) => l.relation !== 'showsHowToUseRepository')
    .map((l) => item(l.from, '', ` ${RELATION_PHRASE[l.relation]} it.`));
  const shows = new Map<string, { to: boolean; from: boolean }>();
  for (const l of links.outs)
    if (l.relation === 'showsHowToUseRepository')
      shows.set(l.to, { to: true, from: shows.get(l.to)?.from ?? false });
  for (const l of links.ins)
    if (l.relation === 'showsHowToUseRepository')
      shows.set(l.from, { from: true, to: shows.get(l.from)?.to ?? false });
  const examples = [...shows].map(([path, way]) =>
    way.to && way.from
      ? item(path, `${partName} and `, ' show how to use each other.')
      : way.to
        ? item(path, 'Shows how to use ', '.')
        : item(path, '', ' shows how to use it.'),
  );
  return [
    { title: 'Needs to work', items: needs },
    { title: 'Looks things up in', items: looks },
    { title: 'Others that use it', items: users },
    { title: 'Examples', items: examples },
  ].filter((g) => g.items.length > 0);
}

/**
 * The chosen part, read: its name and what it does, Change, Start a task on it, the pages about it, what we do with
 * it, what must be installed, whether it is here and its address; then how it fits with the other parts in sentences,
 * each other part a button that chooses it. A page that does not fit its form says what is wrong and opens the page.
 * `form` takes this place while the person changes it, given the close that brings the focus back to Change;
 * `actions` (download, folder) and `settings` ("How Shellie runs it", folded) stay under it, form or not.
 * `questions` (Shellie's suggestions) are asked under the flag; a Yes there opens the form, its heading focused.
 */
export function PartDetail({
  part,
  chosen,
  flag,
  form,
  questions,
  links,
  nameOf,
  pages,
  actions,
  settings,
  onChange,
  onClose,
  onPick,
  onOpenPage,
  onOpenOwnPage,
  onStartTask,
  startAsk,
}: {
  /** The part, with the name it is shown by. */
  part: ProjectViewRepository;
  /** Shown; the others stay mounted and hidden, so what they hold is kept. */
  chosen: boolean;
  /** Its flag in words, or null. */
  flag: string | null;
  /** The part's form while the person changes it, given `close` (absent when it cannot close); null while it is read. */
  form: ((close?: () => void) => ReactNode) | null;
  /** Shellie's questions about it, given `openForm` for a Yes. */
  questions?: (openForm: () => void) => ReactNode;
  links: { ins: Link[]; outs: Link[] };
  nameOf: (path: string) => string;
  /** The pages about it; undefined when the screen has none to give. */
  pages?: BrainPageRow[];
  actions?: ReactNode;
  settings?: ReactNode;
  /** Opens the form; absent when there is none (a page that does not fit it). */
  onChange?: () => void;
  /** Closes the form (after Cancel drops its change); absent for a found part, whose form stays. */
  onClose?: () => void;
  onPick: (path: string) => void;
  onOpenPage: (path: string) => void;
  onOpenOwnPage: () => void;
  /** Absent when no task can start on it here. */
  onStartTask?: () => void;
  /** The question asked before Start a task leaves a change that is not saved, under its button. */
  startAsk?: ReactNode;
}) {
  const id = useId();
  const [allPages, setAllPages] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Change, a Yes or the form's Close or Cancel took the focus with it: it goes to the form's heading, or back to
  // Change. A form that opens or closes by itself (a save, a new view) leaves the focus where it is.
  const section = useRef<HTMLElement>(null);
  const formShown = !!form;
  const wasShown = useRef(formShown);
  const requested = useRef(false);
  useLayoutEffect(() => {
    if (wasShown.current === formShown) return;
    wasShown.current = formShown;
    const asked = requested.current;
    requested.current = false;
    const el = section.current;
    if (!asked || !el || !chosen) return;
    const to = formShown
      ? el.querySelector<HTMLElement>('[data-form-heading]')
      : el.querySelector<HTMLElement>('button[data-change]');
    to?.focus();
  }, [formShown, chosen]);
  const facts = part.facts;
  const broken = part.state === 'broken' || !facts;
  const shownPages = pages
    ? allPages
      ? pages
      : pages.slice(0, FIRST_PAGES)
    : [];
  const groups = fitGroups(links, nameOf, part.name);
  /** The third column: whether it is here, then what can be done about that (download, folder, leave out). */
  const onThisComputer = (
    <div
      role="group"
      aria-labelledby={`${id}-here`}
      className="part-detail-col"
    >
      <div className="part-detail-fit-group">
        <h3 id={`${id}-here`}>On this computer</h3>
        <p>{HERE_WORDS[part.here]}</p>
      </div>
      {actions}
    </div>
  );

  return (
    <section
      ref={section}
      className="part-detail"
      aria-label={`Part ${part.name}`}
      data-repo-id={part.repoId}
      hidden={!chosen}
    >
      {form?.(
        onClose &&
          (() => {
            requested.current = true;
            onClose();
          }),
      )}
      {!form && (
        <>
          <div className="part-detail-head">
            <div className="part-detail-words">
              <h2>{part.name}</h2>
              <p>
                {part.summary.trim() || (
                  <span className="muted">
                    Nothing written down yet about what it does.
                  </span>
                )}
              </p>
            </div>
            {onChange && (
              <button
                type="button"
                className="link"
                data-change
                onClick={() => {
                  requested.current = true;
                  onChange();
                }}
              >
                Change
              </button>
            )}
          </div>
          {flag && <p className="part-detail-flag small">{flag}</p>}
          {questions?.(() => {
            requested.current = true;
          })}
          {onStartTask && (
            <div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onStartTask}
              >
                Start a task on {part.name}
              </button>
              {startAsk}
            </div>
          )}

          {part.problems.length > 0 && (
            <div className="part-detail-block">
              <h3>What is wrong with its page</h3>
              <ul className="brain-problems small">
                {part.problems.map((p, i) => (
                  <li key={i}>{p.message}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="part-detail-columns">
            <div role="group" aria-label="About it" className="part-detail-col">
              {!broken && (
                <dl className="part-detail-facts">
                  <dt>What we do</dt>
                  <dd>
                    {facts.role ? (
                      <>
                        {ROLE_PHRASE[facts.role].we}.{' '}
                        <span className="muted">
                          {ROLE_PHRASE[facts.role].meaning}
                        </span>
                      </>
                    ) : (
                      <span className="muted">Not chosen yet</span>
                    )}
                  </dd>
                  <dt>Needs</dt>
                  <dd>{needsWords(facts.needs)}</dd>
                  <dt>Address</dt>
                  <dd className="brain-project-address">
                    {facts.address.split('/').map((piece, i, all) => (
                      <Fragment key={i}>
                        {piece}
                        {i < all.length - 1 && '/'}
                        {/* A break chance after a "/", not inside "//". */}
                        {i < all.length - 1 && all[i + 1] !== '' && <wbr />}
                      </Fragment>
                    ))}
                  </dd>
                  <dt>Main branch</dt>
                  <dd>{facts.defaultBranch}</dd>
                </dl>
              )}

              {part.state !== 'proposed' && (
                <div>
                  <button
                    type="button"
                    className="link"
                    onClick={onOpenOwnPage}
                  >
                    Open its page
                  </button>
                </div>
              )}
            </div>
            <div
              role="group"
              aria-label="How it fits"
              className="part-detail-col"
            >
              {broken ? (
                <p className="muted">
                  Its page does not fit its form, so how it fits is not known.
                </p>
              ) : groups.length === 0 ? (
                <p className="muted">Nothing written down yet.</p>
              ) : (
                groups.map((g) => (
                  <div
                    key={g.title}
                    role="group"
                    aria-label={g.title}
                    className="part-detail-fit-group"
                  >
                    <h3>{g.title}</h3>
                    <ul className="part-detail-fits">
                      {g.items.map((i) => (
                        <li key={`${i.path} ${i.before} ${i.after}`}>
                          {i.before}
                          <button
                            type="button"
                            className="link"
                            onClick={() => onPick(i.path)}
                          >
                            {i.name}
                          </button>
                          {i.after}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
              {pages && pages.length > 0 && (
                <div className="part-detail-block">
                  <h3>What the brain knows about it</h3>
                  <ul className="part-detail-pages">
                    {shownPages.map((p) => (
                      <li key={p.path}>
                        <button
                          type="button"
                          className="link"
                          onClick={() => onOpenPage(p.path)}
                        >
                          {p.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {pages.length > FIRST_PAGES && !allPages && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => setAllPages(true)}
                    >
                      Show all {pages.length}
                    </button>
                  )}
                </div>
              )}
            </div>
            {onThisComputer}
          </div>
        </>
      )}

      {form && actions && onThisComputer}

      {settings && (
        <div className="part-detail-block">
          <button
            type="button"
            className="link part-detail-fold"
            aria-expanded={settingsOpen}
            aria-controls={`${id}-settings`}
            onClick={() => setSettingsOpen((v) => !v)}
          >
            How Shellie runs it
          </button>
          <div id={`${id}-settings`} hidden={!settingsOpen}>
            <p className="muted small">
              A part&rsquo;s commands run on a computer only after a person
              accepts them there.
            </p>
            {settings}
          </div>
        </div>
      )}
    </section>
  );
}
