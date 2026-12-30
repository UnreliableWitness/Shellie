import type { ProjectView } from '../../../../shared/projectView';
import { lastPart } from '../guide/TeamsParts';

/** The folders of the project Shellie could not propose, and why; nothing without any. */
export function NotProposed({ items }: { items: ProjectView['notProposed'] }) {
  if (items.length === 0) return null;
  return (
    <section className="brain-project-card" aria-label="Not proposed">
      <h3>Not proposed</h3>
      <p className="muted small">
        These folders of the project could not be proposed.
      </p>
      <ul className="brain-project-not small">
        {items.map((n) => (
          <li key={n.folder}>
            <span>{lastPart(n.folder)}</span>
            <span className="muted">{n.reason}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
