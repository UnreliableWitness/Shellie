import type {
  SystemComponent,
  SystemFlow,
  SystemMap,
} from '../../../shared/systemMap';
import {
  codeName,
  envLabel,
  isCode,
  kindWords,
  parts,
  sourceName,
} from './systemWords';

const MAX = 4;

/** The part and everything under it. */
function subtree(map: SystemMap, id: string): Set<string> {
  const by = new Map(map.components.map((c) => [c.id, c]));
  const out = new Set<string>();
  const queue = [id];
  for (let i = 0; i < queue.length; i++) {
    if (out.has(queue[i])) continue;
    out.add(queue[i]);
    queue.push(...(by.get(queue[i])?.children ?? []));
  }
  return out;
}

/** "carts to E-commerce", each once, with what many flows to the same part carry joined. */
function lines(
  map: SystemMap,
  flows: SystemFlow[],
  other: (f: SystemFlow) => string,
  word: 'to' | 'from',
): string[] {
  const title = new Map(map.components.map((c) => [c.id, c.title]));
  const by = new Map<string, Set<string>>();
  for (const f of flows) {
    const t = title.get(other(f));
    if (!t) continue;
    const set = by.get(t) ?? new Set<string>();
    if (f.what) set.add(f.what);
    by.set(t, set);
  }
  return [...by].map(([t, what]) =>
    what.size ? `${[...what].join(', ')} ${word} ${t}` : `${word} ${t}`,
  );
}

const some = (items: string[]) =>
  items.length > MAX
    ? `${items.slice(0, MAX).join('; ')} and ${items.length - MAX} more`
    : items.join('; ');

function Sources({
  sources,
  onOpen,
}: {
  sources: string[];
  onOpen: (path: string) => void;
}) {
  const pages = sources.filter((s) => !isCode(s));
  const code = sources.filter(isCode);
  if (!sources.length)
    return <p className="muted small">No source is named for it.</p>;
  return (
    <p className="muted small">
      Known from{' '}
      {pages.length > 0 && (
        <>
          {pages.length} {pages.length === 1 ? 'source' : 'sources'}
        </>
      )}
      {pages.length > 0 && code.length > 0 && ' and '}
      {code.length > 0 && 'the code'}:{' '}
      {pages.slice(0, MAX).map((s, i) => (
        <span key={s}>
          {i > 0 && ', '}
          <button type="button" className="link" onClick={() => onOpen(s)}>
            {sourceName(s)}
          </button>
        </span>
      ))}
      {pages.length > MAX && ` and ${pages.length - MAX} more`}
      {pages.length > 0 && code.length > 0 && '; '}
      {/* A file of a repository: named, not opened (it is not in the brain). */}
      {code
        .slice(0, MAX)
        .map((s) => codeName(s))
        .join(', ')}
      {code.length > MAX && ` and ${code.length - MAX} more`}
    </p>
  );
}

/**
 * What is selected on the map, in words: a part (what it is, what it is called in the chosen environment, what it
 * sends and gets, where that is known from, what is wrong with its lines) or a flow.
 */
export function SystemStrip({
  map,
  component,
  flow,
  env,
  onInside,
  onOpenPage,
  onOpenSource,
  onWrong,
}: {
  map: SystemMap;
  component: SystemComponent | null;
  /** A flow as the map shows it: lifted to the level in front. */
  flow: SystemFlow | null;
  /** The chosen environment; null for All. */
  env: string | null;
  onInside: (id: string) => void;
  onOpenPage: (page: string) => void;
  onOpenSource: (path: string) => void;
  onWrong: (title: string) => void;
}) {
  const title = new Map(map.components.map((c) => [c.id, c.title]));
  let body: React.ReactNode = (
    <p className="muted">
      Select a part or a line to see what is known about it.
    </p>
  );
  if (flow) {
    const name = `${title.get(flow.from) ?? '?'} → ${title.get(flow.to) ?? '?'}`;
    body = (
      <>
        <div className="system-strip-main">
          <h2>{name}</h2>
          <p>
            {flow.what ?? 'What travels here is not known.'}
            {flow.how ? ` · ${flow.how}` : ''}
          </p>
          <p className="muted small">
            {flow.known === 'inferred'
              ? 'Inferred: no source states this, the brain suggests it.'
              : 'Stated in the brain.'}
          </p>
          <Sources sources={flow.sources} onOpen={onOpenSource} />
        </div>
        <div className="system-strip-actions">
          <button type="button" className="btn" onClick={() => onWrong(name)}>
            Something is wrong here
          </button>
        </div>
      </>
    );
  } else if (component) {
    const c = component;
    const inside = subtree(map, c.id);
    const sends = lines(
      map,
      map.flows.filter((f) => inside.has(f.from) && !inside.has(f.to)),
      (f) => f.to,
      'to',
    );
    const gets = lines(
      map,
      map.flows.filter((f) => inside.has(f.to) && !inside.has(f.from)),
      (f) => f.from,
      'from',
    );
    const e = env ? c.environments[env] : undefined;
    body = (
      <>
        <div className="system-strip-main">
          <h2>
            {c.title}{' '}
            <span className="muted small">
              {kindWords(c.kind)}
              {c.children.length > 0 && ` · ${parts(c.children.length)}`}
              {c.known === 'inferred' && ' · inferred'}
            </span>
          </h2>
          {env && (
            <p className="system-strip-name">
              {!e ? (
                <span className="muted">Not known for {envLabel(env)}</span>
              ) : e.absent ? (
                <span className="muted">Does not exist in {envLabel(env)}</span>
              ) : (
                <>
                  <code>{e.name ?? 'name not known'}</code>
                  {e.group && (
                    <span className="muted">
                      {' '}
                      · in <code>{e.group}</code>
                    </span>
                  )}
                  {e.declared && e.declared !== e.name && (
                    <span className="muted"> · declared as {e.declared}</span>
                  )}
                  {e.known === 'inferred' && (
                    <span className="muted"> · inferred</span>
                  )}
                </>
              )}
            </p>
          )}
          {c.summary && <p>{c.summary}</p>}
          {(sends.length > 0 || gets.length > 0) && (
            <p className="small">
              {sends.length > 0 && `Sends ${some(sends)}. `}
              {gets.length > 0 && `Gets ${some(gets)}.`}
            </p>
          )}
          <Sources sources={c.sources} onOpen={onOpenSource} />
          {c.problems.map((p) => (
            <p key={p} className="small system-strip-problem">
              {c.title} {p}. Shellie tidies this by itself when it can.
            </p>
          ))}
        </div>
        <div className="system-strip-actions">
          {c.children.length > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onInside(c.id)}
            >
              Look inside
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => onOpenPage(c.page)}
          >
            Open page
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onWrong(c.title)}
          >
            Something is wrong here
          </button>
        </div>
      </>
    );
  }
  return (
    <section className="system-strip" aria-label="Selected">
      {body}
    </section>
  );
}
