import { plural } from '../../../shared/text';
import { parseResourceFile } from './render';

const MAX_LINES = 6;

/**
 * The facts of a resource file by label; a label with several lines (`May`) is their texts joined. A fact kept from an
 * earlier read counts as held: a reader without the rights to it changed nothing.
 */
type Facts = {
  id: string;
  name: string;
  byLabel: Map<string, string>;
  text: string;
};

function facts(text: string): Facts | null {
  const parsed = parseResourceFile(text);
  if (!parsed) return null;
  const byLabel = new Map<string, string>();
  const held = new Set(parsed.lines.map((l) => l.label));
  const kept = parsed.kept.filter((k) => !held.has(k.label));
  for (const l of [...parsed.lines, ...kept])
    byLabel.set(
      l.label,
      [byLabel.get(l.label), l.text].filter((t) => t !== undefined).join('\n'),
    );
  return {
    id: parsed.res.id.toLowerCase(),
    name: parsed.res.name,
    byLabel,
    text,
  };
}

/** The resource files of a version by resource id (lowercase), in file-name order. */
function byId(files: Map<string, string>): Map<string, Facts> {
  const out = new Map<string, Facts>();
  for (const file of [...files.keys()].sort()) {
    const f = facts(files.get(file)!);
    if (f && !out.has(f.id)) out.set(f.id, f);
  }
  return out;
}

/**
 * Plain-words lines for Activity from two versions of an environment's files (file name → content): new resources,
 * removed ones and changed summary lines, or "details changed" when a file changed elsewhere (its properties). Files
 * are matched by resource id, so a file renamed by a name clash is neither new nor removed. The overview says nothing
 * here: the read time is not news.
 */
export function describeChanges(
  environment: string,
  before: Map<string, string>,
  after: Map<string, string>,
): string[] {
  const was = byId(before);
  const now = byId(after);
  const out: string[] = [];
  const added = [...now.keys()].filter((id) => !was.has(id)).length;
  if (added > 0) out.push(`${environment}: ${plural(added, 'new resource')}`);

  for (const [id, old] of was)
    if (!now.has(id)) out.push(`${environment}: ${old.name} removed`);

  for (const [id, cur] of now) {
    const old = was.get(id);
    if (!old) continue;
    const labels = new Set([...old.byLabel.keys(), ...cur.byLabel.keys()]);
    let told = false;
    for (const label of labels) {
      const from = old.byLabel.get(label);
      const to = cur.byLabel.get(label);
      if (from === to) continue;
      told = true;
      if (
        label === 'Sign-in' &&
        from !== undefined &&
        to !== undefined &&
        (from === 'off' || to === 'off')
      )
        out.push(
          `${environment}: sign-in turned ${to === 'off' ? 'off' : 'on'} on ${cur.name}`,
        );
      else out.push(`${environment}: ${label} changed on ${cur.name}`);
    }
    if (!told && old.text !== cur.text)
      out.push(`${environment}: details changed on ${cur.name}`);
  }

  if (out.length <= MAX_LINES) return out;
  return [...out.slice(0, MAX_LINES), `and ${out.length - MAX_LINES} more`];
}
