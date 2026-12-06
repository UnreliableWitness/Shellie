/**
 * The lines a change has on its new side, by file: every line inside a hunk of a unified diff. A comment may be put
 * on those lines and on no others.
 *
 * A hunk's own lines are counted off and never read as headers: an added line `++ b/other.ts` shows in a patch as
 * `+++ b/other.ts`, and must not name a file.
 */
export function changedLines(patch: string): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  let file: string | null = null;
  // Lines of the hunk still to come, on its old and new side.
  let old = 0;
  let fresh = 0;
  for (const line of patch.split('\n')) {
    if (old > 0 || fresh > 0) {
      if (line.startsWith('\\')) continue;
      if (line.startsWith('+')) fresh -= 1;
      else if (line.startsWith('-')) old -= 1;
      else {
        old -= 1;
        fresh -= 1;
      }
      continue;
    }
    if (line.startsWith('diff --git ')) {
      file = null;
      continue;
    }
    if (line.startsWith('+++ ')) {
      const name = line.slice(4).trim();
      // A deleted file has no new side; a name git had to quote is left out.
      file =
        name === '/dev/null' || name.startsWith('"') || !name.startsWith('b/')
          ? null
          : name.slice(2);
      continue;
    }
    const m = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m) continue;
    old = m[1] === undefined ? 1 : Number(m[1]);
    const start = Number(m[2]);
    fresh = m[3] === undefined ? 1 : Number(m[3]);
    if (file === null || fresh === 0) continue;
    const ranges = out.get(file) ?? [];
    ranges.push([start, start + fresh - 1]);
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
