import { useEffect, useRef } from 'react';
import { plural } from '../../../../shared/text';
import { LinksFailed } from './ConnectCard';
import type { PageLinks } from './usePageLinks';

/** In Home's column: the pages Shellie was unsure about, each with the part it thinks it goes with. */
export function LinkQuestions({
  links,
  onBack,
}: {
  links: PageLinks;
  onBack(): void;
}) {
  const questions = links.view?.unsure ?? [];
  // One page can be asked about with more than one part: the heading counts pages.
  const pages = new Set(questions.map((q) => q.page)).size;
  const title = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** The question just answered and its place, until it has left the list. */
  const answered = useRef<{ key: string; at: number } | null>(null);
  const keyOf = (q: (typeof questions)[number]) => `${q.page}\n${q.repository}`;
  useEffect(() => title.current?.focus(), []);
  // An answered question leaves the list: the keyboard goes to the next one's first button, or to the heading.
  useEffect(() => {
    const was = answered.current;
    if (!was || questions.some((q) => keyOf(q) === was.key)) return;
    answered.current = null;
    const next = list.current?.children[Math.min(was.at, questions.length - 1)];
    const button = next?.querySelector('button');
    (questions.length > 0 && button ? button : title.current)?.focus();
  }, [questions]);
  const answer = (i: number, yes: boolean) => {
    const q = questions[i];
    answered.current = { key: keyOf(q), at: i };
    links.answer(q.page, q.repository, yes);
  };
  return (
    <section className="bhome-card bhome-questions" aria-labelledby="bhome-lq">
      <div className="bhome-card-head">
        <h2 id="bhome-lq" ref={title} tabIndex={-1}>
          {questions.length > 0
            ? `Shellie was unsure about ${plural(pages, 'page')}`
            : 'Nothing left to say'}
        </h2>
        <button type="button" className="link" onClick={onBack}>
          Back
        </button>
      </div>
      {questions.length > 0 && (
        <p className="muted bhome-none">
          Does the page belong with the part under it?
        </p>
      )}
      <ul ref={list}>
        {questions.map((q, i) => (
          <li key={keyOf(q)} className="bhome-question">
            <strong>{q.title}</strong>
            <span>
              With <strong>{q.repositoryTitle}</strong>?
            </span>
            {q.reason && <span className="muted">{q.reason}</span>}
            <div className="bhome-question-buttons">
              <button
                type="button"
                className="btn"
                disabled={links.busy}
                onClick={() => answer(i, true)}
              >
                Yes, it is
              </button>
              <button
                type="button"
                className="btn"
                disabled={links.busy}
                onClick={() => answer(i, false)}
              >
                No
              </button>
            </div>
          </li>
        ))}
      </ul>
      {links.failed && <LinksFailed links={links} />}
    </section>
  );
}
