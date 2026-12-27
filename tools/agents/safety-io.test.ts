import { describe, expect, it } from 'vitest';
import { areaFor, AREAS, toSarif, validateSafety } from './safety-io.mjs';

const finding = (over = {}) => ({
  rule: 'path-traversal',
  file: 'src/main/a.ts',
  line: 3,
  severity: 'high',
  title: 'A page name leaves the folder',
  problem: 'p',
  scenario: 's',
  suggestion: 'c',
  ...over,
});
const alert = (number: number, id = `old:${number}`) => ({
  number,
  rule: {
    id,
    description: 'Old one',
    help: 'help text',
    severity: 'error',
    security_severity_level: 'high',
  },
  most_recent_instance: {
    location: { path: 'src/main/b.ts', start_line: 9 },
    message: { text: 'old message' },
  },
});

describe('toSarif', () => {
  it('keeps every open alert that was not seen to be gone, so GitHub does not close it as fixed', () => {
    const { sarif, added, gone } = toSarif(
      { findings: [finding()], known: [{ number: 1, still: false }] },
      [alert(1), alert(2)],
    );
    expect(sarif.runs[0].results.map((r: any) => r.ruleId)).toEqual([
      'old:2',
      'path-traversal:src/main/a.ts',
    ]);
    expect([added, gone]).toEqual([1, 1]);
    expect(sarif.runs[0].tool.driver.rules[0].help.text).toBe('help text');
  });
  it('the same weakness again is not a second alert', () => {
    const { sarif, added } = toSarif({ findings: [finding()], known: [] }, [
      alert(1, 'path-traversal:src/main/a.ts'),
    ]);
    expect(sarif.runs[0].results).toHaveLength(1);
    expect(added).toBe(0);
  });
});

describe('validateSafety', () => {
  const ok = () => true;
  it('drops findings without a real place, and fails when nothing is left of them', () => {
    const v = validateSafety(
      { findings: [finding(), finding({ line: 0 })], known: [] },
      5,
      ok,
    );
    expect(v.ok && v.value.findings).toHaveLength(1);
    expect(
      validateSafety({ findings: [finding()], known: [] }, 5, () => false),
    ).toEqual({ ok: false });
    expect(validateSafety({ findings: [], known: [] }, 5, ok).ok).toBe(true);
    expect(validateSafety({ findings: [] }, 5, ok).ok).toBe(false);
  });
});

it('reads another part of the app each week, all of them in turn', () => {
  const seen = new Set(
    AREAS.map((_, i) => areaFor(new Date(Date.UTC(2026, 11, 27 + i * 7)))),
  );
  expect(seen.size).toBe(AREAS.length);
});
