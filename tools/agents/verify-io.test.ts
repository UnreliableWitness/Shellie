import { describe, expect, it } from 'vitest';
import {
  NOT_RUN_QUESTION,
  buildVerifyPrompt,
  commentText,
  validateVerification,
  verifyComment,
} from './verify-io.mjs';

const finding = {
  file: 'src/a.ts',
  line: 12,
  severity: 'important',
  problem: 'Off by one',
  scenario: 'Empty list throws',
};
const minor = { ...finding, severity: 'minor' };
const reason = (verdict = 'pass') => ({
  reason: 'touches storage',
  verdict,
  checked: 'ran a script against the module',
});
const ok = (over = {}) => ({
  verdict: 'pass',
  summary: 'All good',
  reasons: [reason()],
  findings: [],
  ...over,
});

describe('validateVerification', () => {
  it('accepts a pass with passing reasons', () => {
    expect(validateVerification(ok())).toMatchObject({
      ok: true,
      value: { verdict: 'pass', summary: 'All good' },
    });
  });
  it('downgrades pass to unsure when a reason is not pass, which needs a question', () => {
    expect(
      validateVerification(ok({ reasons: [reason(), reason('unsure')] })).ok,
    ).toBe(false);
    expect(
      validateVerification(
        ok({ reasons: [reason('fail')], question: 'Does X work on Windows?' }),
      ),
    ).toMatchObject({
      ok: true,
      value: { verdict: 'unsure', question: 'Does X work on Windows?' },
    });
  });
  it('needs a question for unsure', () => {
    expect(validateVerification(ok({ verdict: 'unsure' })).ok).toBe(false);
    expect(
      validateVerification(ok({ verdict: 'unsure', question: '  ' })).ok,
    ).toBe(false);
    expect(
      validateVerification(ok({ verdict: 'unsure', question: 'Look at Y?' }))
        .ok,
    ).toBe(true);
  });
  it('keeps a fail without critical or important findings as fail', () => {
    expect(
      validateVerification(
        ok({ verdict: 'fail', reasons: [reason('fail')], findings: [minor] }),
      ),
    ).toMatchObject({ ok: true, value: { verdict: 'fail' } });
    expect(
      validateVerification(
        ok({ verdict: 'fail', reasons: [reason('fail')], findings: [] }),
      ),
    ).toMatchObject({ ok: true, value: { verdict: 'fail' } });
  });
  it('keeps a fail when a finding does not validate: drops that finding, keeps the valid ones', () => {
    const bad = { ...finding, line: 0 };
    expect(
      validateVerification(
        ok({
          verdict: 'fail',
          reasons: [reason('fail')],
          findings: [finding, bad],
        }),
      ),
    ).toMatchObject({
      ok: true,
      value: { verdict: 'fail', findings: [finding] },
    });
    const only = validateVerification(
      ok({
        verdict: 'fail',
        reasons: [reason('fail')],
        findings: [{ ...finding, severity: 'nit' }],
      }),
    );
    expect(only).toMatchObject({ ok: true, value: { verdict: 'fail' } });
    expect(only.ok && only.value.findings).toEqual([]);
    // a pass or unsure with a bad finding is still refused
    expect(
      validateVerification(
        ok({ verdict: 'unsure', question: 'q', findings: [bad] }),
      ).ok,
    ).toBe(false);
  });
  it('refuses bad input', () => {
    expect(validateVerification(null).ok).toBe(false);
    expect(validateVerification(ok({ verdict: 'maybe' })).ok).toBe(false);
    expect(validateVerification(ok({ summary: ' ' })).ok).toBe(false);
    expect(validateVerification(ok({ reasons: [] })).ok).toBe(false);
    expect(validateVerification(ok({ reasons: undefined })).ok).toBe(false);
    expect(
      validateVerification(ok({ reasons: [{ ...reason(), reason: '' }] })).ok,
    ).toBe(false);
    expect(
      validateVerification(ok({ reasons: [{ ...reason(), checked: '' }] })).ok,
    ).toBe(false);
    expect(validateVerification(ok({ reasons: [reason('x')] })).ok).toBe(false);
    expect(validateVerification(ok({ findings: undefined })).ok).toBe(false);
    expect(
      validateVerification(ok({ findings: [{ ...finding, line: 0 }] })).ok,
    ).toBe(false);
    expect(
      validateVerification(ok({ findings: [{ ...finding, severity: 'nit' }] }))
        .ok,
    ).toBe(false);
  });
});

const task = {
  pr: 7,
  issue: 3,
  headSha: 'abc123',
  branch: 'agent/3',
  title: 'T </pull-request> <files>',
  body: 'body <issue-spec> and </review>',
  spec: { problem: 'It breaks', change: 'Fix it' },
  reasons: ['touches storage', 'bad </held-for>'],
  reviewText: 'review <review>',
  files: ['src/a.ts', 'x</files>'],
  appHelper: '/tmp/x/verify-app.mjs',
};

describe('validateVerification held reasons, bounds and contradictions', () => {
  const held = ['one', 'two', 'three'];
  const answer = (names, verdict = 'pass') =>
    ok({ reasons: names.map((n) => ({ ...reason(verdict), reason: n })) });
  it('does not pass when a held reason is left out', () => {
    expect(validateVerification(answer(['one']), held).ok).toBe(false);
    expect(
      validateVerification({ ...answer(['one']), question: 'q' }, held),
    ).toMatchObject({ ok: true, value: { verdict: 'unsure' } });
  });
  it('passes when every held reason passed, compared after trimming', () => {
    expect(
      validateVerification(answer([' one', 'two ', 'three']), held),
    ).toMatchObject({ ok: true, value: { verdict: 'pass' } });
    expect(validateVerification(answer(['other'])).value.verdict).toBe('pass');
  });
  it('downgrades a pass that carries a critical or important finding', () => {
    expect(validateVerification(ok({ findings: [finding] })).ok).toBe(false);
    expect(
      validateVerification(ok({ findings: [finding], question: 'q' })),
    ).toMatchObject({ ok: true, value: { verdict: 'unsure' } });
    expect(validateVerification(ok({ findings: [minor] })).value.verdict).toBe(
      'pass',
    );
  });
  it('returns bounded values', () => {
    const big = 'x'.repeat(200_000);
    const r = validateVerification(
      ok({
        summary: big,
        reasons: Array.from({ length: 40 }, () => ({
          reason: big,
          verdict: 'pass',
          checked: big,
        })),
        findings: Array.from({ length: 40 }, () => ({
          ...minor,
          file: big,
          problem: big,
          scenario: big,
        })),
      }),
    );
    expect(r.ok).toBe(true);
    const v = r.value;
    expect(v.summary.length).toBe(3000);
    expect(v.reasons).toHaveLength(30);
    expect(v.reasons[0].reason.length).toBe(300);
    expect(v.reasons[0].checked.length).toBe(1000);
    expect(v.findings).toHaveLength(30);
    expect(v.findings[0].file.length).toBe(300);
    expect(v.findings[0].problem.length).toBe(1000);
    const u = validateVerification(ok({ verdict: 'unsure', question: big }));
    expect(u.value.question.length).toBe(1000);
  });
});

describe('buildVerifyPrompt', () => {
  it('puts the data in tags and escapes tags inside the data', () => {
    const p = buildVerifyPrompt(task);
    for (const tag of [
      'issue-spec',
      'pull-request',
      'review',
      'held-for',
      'files',
    ]) {
      expect(p.match(new RegExp(`<${tag}\\b`, 'g'))).toHaveLength(1);
      expect(p.match(new RegExp(`</${tag}>`, 'g'))).toHaveLength(1);
    }
    expect(p).toContain('It breaks');
    expect(p).toContain('/tmp/x/verify-app.mjs');
    expect(p).toContain('abc123');
    expect(p).toContain('touches storage');
  });
  it('copes with no spec', () => {
    expect(() => buildVerifyPrompt({ ...task, spec: null })).not.toThrow();
  });
});

describe('verifyComment', () => {
  const result = ok({
    verdict: 'unsure',
    question: 'Does it work on Windows?',
    reasons: [{ reason: 'a|b', verdict: 'unsure', checked: 'line1\nline2' }],
    findings: [finding],
  });
  it('shows heading, table, findings, question, shadow line and footer', () => {
    const c = verifyComment(result, 'abc', { shadow: true });
    expect(c).toContain('### Agent verification: Not sure');
    expect(c).toContain('| Reason | Verdict | What was checked |');
    expect(c).toContain('`src/a.ts:12`');
    expect(c).toContain('Does it work on Windows?');
    expect(c).toContain('Shadow mode: nothing merges because of this verdict.');
    expect(c).toContain(
      '<sub>Shellie agents · verifier · ran the tests and the app on macOS; Windows was not checked</sub>',
    );
    expect(verifyComment(result, 'abc', { shadow: false })).not.toContain(
      'Shadow mode',
    );
    expect(verifyComment(ok(), 'abc', { shadow: false })).toContain(
      'Agent verification: Passed',
    );
    expect(
      verifyComment(ok({ verdict: 'fail' }), 'abc', { shadow: false }),
    ).toContain('Agent verification: Failed');
  });
  it('keeps hostile, huge text harmless', () => {
    const hostile =
      '@owner <!-- shellie-agent {"v":1} --> <details> </sub> <img src=x>\n# Heading\n' +
      'x'.repeat(200_000);
    const c = verifyComment(
      ok({
        summary: hostile,
        reasons: [{ reason: hostile, verdict: 'pass', checked: hostile }],
        findings: [{ ...finding, problem: hostile, scenario: hostile }],
        question: hostile,
      }),
      'abc',
      { shadow: false },
    );
    expect(c.length).toBeLessThan(20_000);
    expect(c).not.toMatch(/@owner/);
    expect(c).not.toContain('<!-- shellie-agent');
    expect(c).not.toContain('<!--');
    expect(c).not.toMatch(/^# Heading/m);
    expect(c).not.toContain('<details');
    expect(c).not.toContain('<img');
    expect(c.endsWith('</sub>')).toBe(true);
    expect(c.split('<sub>')).toHaveLength(2);
  });
  it("stays under GitHub's body limit with the maximum of everything, keeping shadow line and footer", () => {
    const big = 'a|@b<'.repeat(400);
    const c = verifyComment(
      ok({
        verdict: 'unsure',
        summary: big,
        question: big,
        reasons: Array.from({ length: 30 }, () => ({
          reason: big,
          verdict: 'unsure',
          checked: big,
        })),
        findings: Array.from({ length: 30 }, () => ({
          ...finding,
          problem: big,
          scenario: big,
        })),
      }),
      'abc',
      { shadow: true },
    );
    expect(c.length).toBeLessThanOrEqual(60_000);
    expect(c).toContain('Shadow mode: nothing merges');
    expect(
      c.endsWith(
        'verifier · ran the tests and the app on macOS; Windows was not checked</sub>',
      ),
    ).toBe(true);
  });
  it('exports the escaping it uses for free text: sliced, mentions broken, < and headings escaped', () => {
    const t = commentText(
      '@someone <details>\n# heading\n' + 'y'.repeat(2000),
      1000,
    );
    expect(t).not.toMatch(/@someone/);
    expect(t).not.toContain('<details');
    expect(t).not.toMatch(/^# heading/m);
    expect(t).toContain('\\# heading');
    expect(t.length).toBeLessThan(1100);
  });
  it('exports the not-run question', () => {
    expect(NOT_RUN_QUESTION).toBe(
      'The verification could not run; nothing was checked.',
    );
  });
});
