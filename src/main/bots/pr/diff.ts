/**
 * The lines a change has on its new side, by file: every line inside a hunk of a unified diff. A comment may be put
 * on those lines and on no others.
 */
export function changedLines(patch: string): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  let file: string | null = null;
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++ ')) {
      const name = line.slice(4).trim();
      // A deleted file has no new side; a name git had to quote is left out.
      file =
        name === '/dev/null' || name.startsWith('"')
          ? null
          : name.replace(/^b\//, '');
      continue;
    }
    if (line.startsWith('diff --git ')) {
      file = null;
      continue;
    }
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m || file === null) continue;
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (count === 0) continue;
    const ranges = out.get(file) ?? [];
    ranges.push([start, start + count - 1]);
    out.set(file, ranges);
  }
  return out;
}

export const inChange = (
  lines: Map<string, [number, number][]>,
  file: string,
  line: number,
): boolean =>
  (lines.get(file) ?? []).some(([from, to]) => line >= from && line <= to);
