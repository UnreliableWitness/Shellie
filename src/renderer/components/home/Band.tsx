import type { ReactNode } from 'react';

/** A titled band; `aside` (meta text, commands) sits at the right end of the title row. */
export function Band({
  id,
  title,
  aside,
  children,
}: {
  /** For a link that leads to this band. */
  id?: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const heading = <h2 className="home-band-title">{title}</h2>;
  return (
    <section id={id} aria-label={title} className="home-band">
      {aside ? (
        <div className="home-band-head">
          {heading}
          {aside}
        </div>
      ) : (
        heading
      )}
      {children}
    </section>
  );
}
