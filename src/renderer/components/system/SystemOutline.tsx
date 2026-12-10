import type { SystemMap } from '../../../shared/systemMap';
import { kindWords } from './systemWords';

/**
 * Every part of the system as a tree, for the keyboard and for a screen reader: the map is a picture, this is the
 * same content as text. Choosing a part selects it on the map, on the level it lives on.
 */
export function SystemOutline({
  map,
  selected,
  onSelect,
}: {
  map: SystemMap;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const by = new Map(map.components.map((c) => [c.id, c]));
  const sends = new Map<string, string[]>();
  for (const f of map.flows) {
    const to = by.get(f.to)?.title;
    if (!to) continue;
    const list = sends.get(f.from) ?? [];
    list.push(f.what ? `${f.what} to ${to}` : `to ${to}`);
    sends.set(f.from, list);
  }
  const items = (ids: string[], level: number) =>
    ids.map((id) => {
      const c = by.get(id);
      if (!c) return null;
      return (
        <li
          key={id}
          role="treeitem"
          aria-level={level}
          aria-selected={selected === id}
          aria-expanded={c.children.length ? true : undefined}
        >
          <button
            type="button"
            className={`system-outline-item${selected === id ? ' is-selected' : ''}`}
            aria-label={c.title}
            onClick={() => onSelect(id)}
          >
            <strong>{c.title}</strong>
            <span className="muted small">
              {' '}
              {kindWords(c.kind)}
              {c.known === 'inferred' ? ' · inferred' : ''}
            </span>
          </button>
          {sends.has(id) && (
            <span className="muted small system-outline-sends">
              sends {sends.get(id)!.join('; ')}
            </span>
          )}
          {c.children.length > 0 && (
            <ul role="group">{items(c.children, level + 1)}</ul>
          )}
        </li>
      );
    });
  return (
    <ul className="system-outline" role="tree" aria-label="Parts of the system">
      {items(map.roots, 1)}
    </ul>
  );
}
