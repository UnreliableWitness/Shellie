import {
  PR_LIMITS,
  type PrFinding,
  type PrReport,
} from '../../../shared/botPr';

const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/** Whether an object a model said is a pull request bot's report. */
export const isPrReport = (r: Record<string, unknown>): boolean =>
  r.nothing === true || 'summary' in r;

/**
 * Checks what a pull request bot's agent handed back. A finding is kept only when its file and line are in the
 * change: Azure DevOps would take a comment on any file and line, also ones the pull request does not have.
 */
export function checkPrReport(
  raw: unknown,
  world: {
    /** Whether the change has that line of that file on its new side. */
    inChange: (file: string, line: number) => boolean;
    /** The folder the repo is in, as the agent may have named it before the file. */
    repo: string | null;
  },
): PrReport | { failed: string } {
  const r = obj(raw);
  if (!r) return { failed: 'no report' };
  if (r.nothing === true) return { nothing: true };
  const summary = text(r.summary);
  if (!summary) return { failed: 'no summary' };
  const findings: PrFinding[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const x of Array.isArray(r.findings) ? r.findings : []) {
    const f = obj(x);
    const says = f ? text(f.says) : null;
    let file = f ? text(f.file) : null;
    const line = f?.line;
    if (file) {
      file = file.replaceAll('\\', '/').replace(/^\/+/, '');
      const prefix = world.repo ? `repos/${world.repo}/` : null;
      if (prefix && file.startsWith(prefix)) file = file.slice(prefix.length);
    }
    const key = `${file}:${String(line)}`;
    if (
      says &&
      file &&
      typeof line === 'number' &&
      Number.isInteger(line) &&
      world.inChange(file, line) &&
      !seen.has(key) &&
      findings.length < PR_LIMITS.findings
    ) {
      seen.add(key);
      findings.push({ file, line, says });
    } else dropped += 1;
  }
  return { nothing: false, summary, findings, dropped };
}
