import type { ReactNode } from 'react';
import type { useModelTest } from './taskModels';

/** What the test of a picked model says: that it is asked, or what came of it. `children`: what stands there else. */
export function ModelTestNote({
  testing,
  said,
  children,
}: Pick<ReturnType<typeof useModelTest>, 'testing' | 'said'> & {
  children?: ReactNode;
}) {
  const tone =
    testing || !said ? 'muted' : said.ok ? 'text-green' : 'text-warn';
  return (
    <p role="status" className={`small ${tone}`}>
      {testing
        ? `Trying ${testing} with one short question…`
        : (said?.text ?? children)}
    </p>
  );
}
