/** The Settings screen's scopes, its category tree and its search status. */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useSettingsSearch } from '../../components/settings/settingsSearch';
import { matchesQuery } from '../../components/settings/settingsSearch';
import { SETTINGS_PLACES } from '../../commands/settings';
import { type Screen, useStore } from '../../store';
import { track } from '../../telemetry';
import { PROJECT_CATEGORIES } from './ProjectScope';
import { REPO_CATEGORIES } from './RepoScope';
import { USER_CATEGORIES } from './UserScope';

export type Scope = 'user' | 'project' | 'repo';

export const SCOPES: Scope[] = ['user', 'project', 'repo'];
export const SCOPE_LABEL: Record<Scope, string> = {
  user: 'User',
  project: 'Project',
  repo: 'Repository',
};
export const CATEGORIES = {
  user: USER_CATEGORIES,
  project: PROJECT_CATEGORIES,
  repo: REPO_CATEGORIES,
};
export const isScope = (s: string | null): s is Scope =>
  SCOPES.includes(s as Scope);

export function SearchTelemetry({ scope }: { scope: Scope }) {
  const search = useSettingsSearch();
  const active = search.query.trim() !== '';
  const results = useRef(0);
  results.current = active ? search.countIn(scope) : 0;
  // Keyed on the query only: a scope switch or late row registration does not send it again.
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(
      () => track('settings.search', { results: results.current }),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [active, search.query]);
  return null;
}

/**
 * Opens the section a link asks for. The link may name a row, whose section is known once the row is on the page;
 * each link is followed once, so a section picked after it stays.
 */
export function LinkedCategory({
  link,
  onFound,
}: {
  link: Extract<Screen, { kind: 'settings' }> | null;
  onFound: (scope: Scope, category: string) => void;
}) {
  const { categoryOf } = useSettingsSearch();
  const done = useRef<typeof link>(null);
  const section = link?.section;
  const row = section ? categoryOf(section) : null;
  useLayoutEffect(() => {
    if (!section || done.current === link) return;
    for (const scope of SCOPES) {
      const found = CATEGORIES[scope].find(
        (c) =>
          c.id === section ||
          c.id === row ||
          // One connection's form, inside Projects.
          (c.id === 'ado' && section.startsWith('conn-')),
      );
      if (!found) continue;
      done.current = link;
      onFound(scope, found.id);
    }
  }, [link, section, row, onFound]);
  return null;
}

export function SettingsTree({
  scope,
  activeId,
  onPick,
  empty,
  issues = false,
}: {
  scope: Scope;
  activeId: string | null;
  onPick: (id: string) => void;
  /** The scope shows no settings (no repo to show). */
  empty: boolean;
  /** The scope's project is a GitHub one: its Start section says issues, as the page does. */
  issues?: boolean;
}) {
  const search = useSettingsSearch();
  const searching = search.query.trim() !== '';
  const categories = empty ? [] : CATEGORIES[scope];
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      {categories.map((c) => {
        if (searching && search.categoryCount(c.id).matching === 0) return null;
        return (
          <a
            key={c.id}
            href={`#${c.id}`}
            className={activeId === c.id ? 'active' : undefined}
            aria-current={activeId === c.id ? 'true' : undefined}
            onClick={(e) => {
              e.preventDefault();
              onPick(c.id);
            }}
          >
            {issues && c.id.endsWith('-workitems')
              ? 'Issues on start'
              : c.title}
          </a>
        );
      })}
    </nav>
  );
}

/** "N results in Repository" for each other scope, and the empty state, from the rows every scope registers. */
export function SearchStatus({
  scope,
  scopes,
  onSwitch,
}: {
  scope: Scope;
  scopes: Scope[];
  onSwitch: (s: Scope) => void;
}) {
  const search = useSettingsSearch();
  const go = useStore((s) => s.go);
  const query = search.query.trim();
  if (!query) return null;
  const elsewhere = SETTINGS_PLACES.filter(
    (p) => p.elsewhere && matchesQuery(query, [p.title, ...(p.words ?? [])]),
  );
  const here = search.countIn(scope);
  return (
    <>
      {scopes
        .filter((s) => s !== scope)
        .map((s) => {
          const there = search.countIn(s);
          if (there === 0) return null;
          return (
            <button
              key={s}
              type="button"
              className="link"
              onClick={() => onSwitch(s)}
            >
              {there} {there === 1 ? 'result' : 'results'} in {SCOPE_LABEL[s]}
            </button>
          );
        })}
      {elsewhere.length > 0 && (
        <ul className="settings-elsewhere" aria-label="Set on another page">
          {elsewhere.map(({ section, title, elsewhere: at }) => (
            <li key={section}>
              <button
                type="button"
                className="link"
                onClick={() => at && go(at.screen)}
              >
                {title}
              </button>{' '}
              <span className="muted">in {at?.name}</span>
            </li>
          ))}
        </ul>
      )}
      {here === 0 && elsewhere.length === 0 && (
        <div className="settings-empty">
          No settings match &ldquo;{query}&rdquo;
        </div>
      )}
    </>
  );
}
