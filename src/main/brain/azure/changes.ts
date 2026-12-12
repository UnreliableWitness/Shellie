import { plural } from '../../../shared/text';
import { parseResourceFile } from './render';

const MAX_LINES = 6;

/**
 * The facts of a resource file by label; a label with several lines (`May`) is their texts joined. A fact kept from an
 * earlier read counts as held: a reader without the rights to it changed nothing.
 */
function facts(
  text: string,
): { name: string; byLabel: Map<string, string> } | null {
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
  return { name: parsed.res.name, byLabel };
}

/**
 * Plain-words lines for Activity from two versions of an environment's files (file name → content): new resources,
 * removed ones and changed summary lines. The overview and the properties block say nothing here: the read time and
 * the raw detail are not news.
 */
export function describeChanges(
  environment: string,
  before: Map<string, string>,
  after: Map<string, string>,
): string[] {
  const out: string[] = [];
  let added = 0;
  for (const [file, text] of after)
    if (!before.has(file) && facts(text)) added++;
  if (added > 0) out.push(`${environment}: ${plural(added, 'new resource')}`);

  for (const file of [...before.keys()].sort()) {
    if (after.has(file)) continue;
    const old = facts(before.get(file)!);
    if (old) out.push(`${environment}: ${old.name} removed`);
  }

  for (const file of [...after.keys()].sort()) {
    const was = before.get(file);
    if (was === undefined) continue;
    const old = facts(was);
    const now = facts(after.get(file)!);
    if (!old || !now) continue;
    const labels = new Set([...old.byLabel.keys(), ...now.byLabel.keys()]);
    for (const label of labels) {
      const from = old.byLabel.get(label);
      const to = now.byLabel.get(label);
      if (from === to) continue;
      if (
        label === 'Sign-in' &&
        from !== undefined &&
        to !== undefined &&
        (from === 'off' || to === 'off')
      )
        out.push(
          `${environment}: sign-in turned ${to === 'off' ? 'off' : 'on'} on ${now.name}`,
        );
      else out.push(`${environment}: ${label} changed on ${now.name}`);
    }
  }

  if (out.length <= MAX_LINES) return out;
  return [...out.slice(0, MAX_LINES), `and ${out.length - MAX_LINES} more`];
}
