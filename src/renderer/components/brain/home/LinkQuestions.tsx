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
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <section className="bhome-card bhome-questions" aria-labelledby="bhome-lq">
      <div className="bhome-card-head">
        <h2 id="bhome-lq" ref={title} tabIndex={-1}>
          {questions.length > 0
            ? `Shellie was unsure about ${plural(questions.length, 'page')}`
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
      <ul>
        {questions.map((q) => (
          <li key={`${q.page}\n${q.repository}`} className="bhome-question">
            <strong>{q.title}</strong>
            <span>
              With <strong>{q.repositoryTitle}</strong>?
            </span>
            {q.reason && <span className="muted">{q.reason}</span>}
            <div className="bhome-question-buttons">
              <button
                type="button"
                className="btn"
                onClick={() => links.answer(q.page, q.repository, true)}
              >
                Yes, it is
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => links.answer(q.page, q.repository, false)}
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
