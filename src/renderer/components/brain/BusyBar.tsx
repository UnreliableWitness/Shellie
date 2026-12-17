import type { ReactNode } from 'react';

/** Work of unknown length: what is being waited for, over a sliding bar; `children` go under the bar. */
export function BusyBar({
  text,
  children,
}: {
  text: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="brain-share-progress">
      <div role="status" className="small">
        {text}
      </div>
      <div className="brain-share-bar is-busy">
        <span />
      </div>
      {children}
    </div>
  );
}
