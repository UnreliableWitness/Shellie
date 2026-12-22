// Splits the test files over CI's parts by how long each file took on CI, instead of vitest's split by file count
// (which gave Windows parts of 650, 1303 and 1320 s). The times are in tools/ci/test-timings.json, one table per
// system; tools/ci/test-timings.mjs rewrites it from a CI run's reports.

/**
 * What a file costs beyond its measured time: starting its worker and environment (jsdom for the renderer) is not in
 * vitest's report. Without it the part that got the ~400 small renderer files was the slowest every run (2026-12-22).
 */
export const PER_FILE_SECONDS = 1;

/**
 * Splits files into `count` parts of about the same time: the longest file first, each into the part with the least
 * time so far (ties: the lowest part); a file's time is its measured seconds plus PER_FILE_SECONDS. Files without a measured time (new ones) are then dealt out one per
 * part in turn, so they spread by count. Every part computes the same split, because the input is sorted by path
 * first.
 * @param {string[]} files paths relative to the repo, with forward slashes
 * @param {Record<string, number>} seconds measured seconds per path
 * @param {number} count number of parts
 * @returns {string[][]} the files of each part, part 1 first
 */
export function splitByTime(files, seconds, count) {
  const unique = [...new Set(files)].sort();
  const known = unique
    .filter((f) => Object.hasOwn(seconds, f))
    .sort((a, b) => seconds[b] - seconds[a]);
  const parts = Array.from({ length: count }, () => ({ files: [], total: 0 }));
  for (const f of known) {
    let best = parts[0];
    for (const p of parts) if (p.total < best.total) best = p;
    best.files.push(f);
    best.total += seconds[f] + PER_FILE_SECONDS;
  }
  unique
    .filter((f) => !Object.hasOwn(seconds, f))
    .forEach((f, i) => parts[i % count].files.push(f));
  return parts.map((p) => p.files);
}

/** The timings table for a system: `win32`, `darwin` or `linux`; another system falls back to darwin's. */
export function timingsFor(table, platform) {
  return table?.[platform] ?? table?.darwin ?? {};
}

/** A test file's path relative to the repo with forward slashes, from vitest's absolute path. */
export function relativePath(root, file) {
  const r = root.replace(/\\/g, '/').replace(/\/$/, '');
  const f = file.replace(/\\/g, '/');
  return f.startsWith(`${r}/`) ? f.slice(r.length + 1) : f;
}
