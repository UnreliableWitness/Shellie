import { AZURE_OVERVIEW } from '../../../../shared/brainAzure';
import type {
  SystemEnvironment,
  SystemFact,
  SystemPart,
  SystemResource,
} from '../../../../shared/brainSystemMap';
import { kindOf } from './systemKinds';

/** What the details strip is about: the selected card, else the level shown. */
export type SystemSubject =
  | { kind: 'environment' }
  | { kind: 'group'; name: string }
  | { kind: 'resource'; resource: SystemResource }
  | { kind: 'part'; resource: SystemResource; part: SystemPart };

const PAGES_SHOWN = 5;

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

const factWords = (facts: SystemFact[]) =>
  facts
    .filter((f) => f.label !== 'May')
    .map((f) => `${f.label}: ${f.text}`)
    .join(' · ');

/**
 * The connections of a resource that were read, in words, as seen from it: its lines, then the roles of its `May`
 * rows that gave no line (a target whose name is not one resource of the environment), so a role is never lost.
 */
export function connectionWords(
  env: SystemEnvironment,
  r: SystemResource,
): string[] {
  const nameOf = (key: string) =>
    env.resources.find((x) => x.key === key)?.name ?? key;
  const words: string[] = [];
  const drawn = new Set<string>();
  for (const l of env.lines) {
    if (l.from === r.key) {
      const to = nameOf(l.to);
      if (l.kind === 'may') {
        words.push(`may use ${to} as ${l.text}`);
        drawn.add(`${to.toLowerCase()}\n${l.text}`);
      } else if (l.kind === 'runs-in') words.push(`runs in ${to}`);
      else words.push(`${l.text} ${to}`);
    } else if (l.to === r.key) {
      const from = nameOf(l.from);
      if (l.kind === 'may') words.push(`${from} may use this as ${l.text}`);
      else if (l.kind === 'runs-in') words.push(`${from} runs in this`);
      else
        words.push(
          `${l.text.replace(/ points at$/, '')} of ${from} points at this`,
        );
    }
  }
  for (const f of r.facts) {
    if (f.label !== 'May') continue;
    const body = /^(.*) \([^()]*\)$/.exec(f.text)?.[1] ?? f.text;
    const on = body.lastIndexOf(' on ');
    if (on < 0) {
      words.push(`may: ${f.text}`);
      continue;
    }
    const role = body.slice(0, on);
    const target = body.slice(on + ' on '.length);
    const slash = target.indexOf('/');
    const name = slash < 0 ? target : target.slice(0, slash);
    const text = slash < 0 ? role : `${role} on ${target.slice(slash + 1)}`;
    if (!drawn.has(`${name.toLowerCase()}\n${text}`))
      words.push(`may use ${target} as ${role}`);
  }
  return words;
}

/**
 * The strip under the map: what the selected card is, where it is in the brain, its facts, the connections that
 * were read and, for a resource, the pages that name it. Its buttons go a level in or back, or open the file.
 */
export function SystemDetails({
  env,
  subject,
  pagesByResource,
  titles,
  canLookInside,
  canBack,
  onLookInside,
  onBack,
  onRegroup,
  onOpenPage,
  onOpenSource,
}: {
  env: SystemEnvironment;
  subject: SystemSubject;
  pagesByResource: Record<string, string[]>;
  /** Page path to title. */
  titles: ReadonlyMap<string, string>;
  canLookInside: boolean;
  canBack: boolean;
  onLookInside: () => void;
  onBack: () => void;
  /** Shows the resources of the selected one's type as one card again; null when they are not shown one by one. */
  onRegroup: (() => void) | null;
  onOpenPage: (path: string) => void;
  onOpenSource: (path: string) => void;
}) {
  let title: string;
  let kind: string;
  let where: string;
  let file: string | null = null;
  let facts: string;
  let links: string[] | null = null;
  let pages: string[] | null = null;
  switch (subject.kind) {
    case 'environment':
      title = env.name;
      kind = 'environment';
      file = `sources/azure/${env.slug}/${AZURE_OVERVIEW}`;
      where = file;
      facts = [
        env.subscription && `Subscription: ${env.subscription}`,
        env.readOn && `Read on ${env.readOn}`,
        plural(env.resources.length, 'resource', 'resources'),
      ]
        .filter(Boolean)
        .join(' · ');
      break;
    case 'group':
      title = subject.name;
      kind = 'resource group';
      where = `resource group in ${env.name}`;
      facts = plural(
        env.resources.filter((r) => r.group === subject.name).length,
        'resource',
        'resources',
      );
      break;
    case 'resource': {
      const r = subject.resource;
      title = r.name;
      kind = kindOf(r.type).label;
      file = r.file;
      where = r.file;
      facts = factWords(r.facts);
      links = connectionWords(env, r);
      pages = pagesByResource[r.name.toLowerCase()] ?? [];
      break;
    }
    case 'part':
      title = subject.part.name;
      kind = kindOf(subject.part.kind).label;
      where = `read from ${subject.resource.file}`;
      facts = factWords(subject.part.facts);
      links = [];
      break;
  }

  return (
    <section className="brain-system-strip" aria-label="Details">
      <div className="brain-system-strip-text">
        <h3 className="brain-system-strip-title">
          <span>{title}</span>{' '}
          <span className="brain-system-strip-kind">{kind}</span>
        </h3>
        <div className="brain-system-strip-where">{where}</div>
        {facts && <div className="brain-system-strip-facts">{facts}</div>}
        {links && (
          <div className="brain-system-strip-links">
            {links.length === 0 ? (
              <span>No connection was read for this.</span>
            ) : (
              <>
                <span>Read from Azure:</span>
                {links.map((w, i) => (
                  <span key={`${i}:${w}`} className="brain-system-strip-link">
                    {w}
                  </span>
                ))}
              </>
            )}
          </div>
        )}
        {pages && (
          <div className="brain-system-strip-pages">
            {pages.length === 0 ? (
              <span>No page names this resource.</span>
            ) : (
              <>
                <span>Pages that name this resource:</span>
                {pages.slice(0, PAGES_SHOWN).map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="link"
                    onClick={() => onOpenPage(p)}
                  >
                    {titles.get(p) ?? p}
                  </button>
                ))}
                {pages.length > PAGES_SHOWN && (
                  <span>and {pages.length - PAGES_SHOWN} more</span>
                )}
              </>
            )}
          </div>
        )}
      </div>
      <div className="brain-system-strip-actions">
        {canLookInside && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={onLookInside}
          >
            Look inside
          </button>
        )}
        {file && (
          <button
            type="button"
            className="btn"
            onClick={() => onOpenSource(file)}
          >
            Open in the brain
          </button>
        )}
        {onRegroup && (
          <button type="button" className="btn" onClick={onRegroup}>
            Show them as one card
          </button>
        )}
        {canBack && (
          <button type="button" className="btn" onClick={onBack}>
            Back one level
          </button>
        )}
      </div>
    </section>
  );
}
