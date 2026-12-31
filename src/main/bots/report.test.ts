import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkReport, linesIn, readReport, reportSaid } from './report';

const world = {
  itemId: 7,
  hasPage: (p: string) => p === 'wiki/exports.md',
  fileLines: (repo: string, file: string) =>
    repo === 'api' && file === 'src/upload.ts' ? 100 : null,
  hasItem: (id: number) => id === 412 || id === 7,
};
const good = {
  size: 'l',
  risk: 'medium',
  summary: 'Short.',
  brain: [{ page: 'wiki/exports.md', says: 'One.' }],
  code: [
    { repo: 'api', file: 'src/upload.ts', lines: [10, 42], says: 'Here.' },
  ],
  closeTo: [{ id: 412, why: 'Same file.' }],
  missing: ['Who asks.'],
};
const ok = (raw: unknown) => {
  const r = checkReport(raw, world);
  if ('failed' in r) throw new Error(r.failed);
  return r;
};

describe('checking a report', () => {
  it('passes a report whose every line points at something real', () => {
    expect(ok(good)).toEqual({ ...good, dropped: 0 });
  });
  it('drops a brain page that is not there', () => {
    const r = ok({ ...good, brain: [{ page: 'wiki/made-up.md', says: 'x' }] });
    expect(r.brain).toEqual([]);
    expect(r.dropped).toBe(1);
  });
  it('drops files that are not there or reach outside the repo', () => {
    const files = ['src/none.ts', '../api/src/upload.ts', '/etc/passwd'];
    const r = ok({
      ...good,
      code: [
        ...files.map((file) => ({ repo: 'api', file, says: 'x' })),
        { repo: 'other', file: 'src/upload.ts', says: 'x' },
      ],
    });
    expect(r.code).toEqual([]);
    expect(r.dropped).toBe(4);
  });
  it('keeps the file and drops a line range past its end', () => {
    for (const lines of [
      [90, 101],
      [0, 5],
      [42, 10],
    ]) {
      const r = ok({
        ...good,
        code: [{ repo: 'api', file: 'src/upload.ts', lines, says: 'x' }],
      });
      expect(r.code).toEqual([
        { repo: 'api', file: 'src/upload.ts', says: 'x' },
      ]);
      expect(r.dropped).toBe(0);
    }
  });
  it('drops work items that do not exist, and the item itself', () => {
    const r = ok({
      ...good,
      closeTo: [
        { id: 999, why: 'x' },
        { id: 7, why: 'itself' },
        { id: 412, why: 'real' },
        { id: 412, why: 'twice' },
      ],
    });
    expect(r.closeTo).toEqual([{ id: 412, why: 'real' }]);
    expect(r.dropped).toBe(3);
  });
  it('keeps five lines of a list and drops empty ones', () => {
    const r = ok({
      ...good,
      missing: ['', '  ', ...Array.from({ length: 7 }, (_, i) => `m${i}`)],
    });
    expect(r.missing).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
    // Two empty lines and the two that did not fit.
    expect(r.dropped).toBe(4);
  });
  it('fails without a valid size or risk, or without a summary', () => {
    expect(checkReport({ ...good, size: 'xl' }, world)).toEqual({
      failed: 'no valid size or risk',
    });
    expect(checkReport({ ...good, risk: undefined }, world)).toEqual({
      failed: 'no valid size or risk',
    });
    expect(checkReport({ ...good, summary: '  ' }, world)).toEqual({
      failed: 'no summary',
    });
    expect(checkReport(null, world)).toEqual({ failed: 'no report' });
    expect(checkReport('text', world)).toEqual({ failed: 'no report' });
  });
  it('lists of the wrong shape count as empty, not as a failure', () => {
    const r = ok({
      ...good,
      brain: 'none',
      code: [{ repo: 1 }],
      closeTo: null,
    });
    expect([r.brain, r.code, r.closeTo]).toEqual([[], [], []]);
  });
});

describe('reading the report file', () => {
  it('reads JSON, and null for a missing or broken file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-botrep-'));
    expect(await readReport(dir)).toBeNull();
    await fs.writeFile(path.join(dir, 'report.json'), '{"size":');
    expect(await readReport(dir)).toBeNull();
    await fs.writeFile(path.join(dir, 'report.json'), '{"size":"s"}');
    expect(await readReport(dir)).toEqual({ size: 's' });
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('a report said instead of written', () => {
  const report = { size: 'm', risk: 'low', summary: 'A "quoted" thing.' };
  const fenced = `Here it is:\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\``;
  const opencode = (text: string) =>
    JSON.stringify({
      type: 'text',
      sessionID: 's',
      part: { type: 'text', text },
    });
  const claude = (text: string) =>
    JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'tool_use' }, { type: 'text', text }] },
    });

  const codex = (type: string, text: string) =>
    JSON.stringify({ type: 'item.completed', item: { type, text } });

  it('is found in the text an agent printed, fenced or bare', () => {
    expect(reportSaid(codex('agent_message', fenced))).toEqual(report);
    expect(reportSaid(codex('reasoning', fenced))).toBeNull();
    expect(reportSaid(opencode(fenced))).toEqual(report);
    expect(reportSaid(claude(fenced))).toEqual(report);
    // Another kind's report is known by what that kind says it holds.
    const nothing = '{"result":"nothing"}';
    expect(reportSaid(opencode(nothing))).toBeNull();
    expect(reportSaid(opencode(nothing), (r) => 'result' in r)).toEqual({
      result: 'nothing',
    });
    expect(reportSaid(opencode(JSON.stringify(report)))).toEqual(report);
    expect(
      reportSaid(JSON.stringify({ type: 'result', result: fenced })),
    ).toEqual(report);
  });

  it('is nothing for other lines, other text and other JSON', () => {
    for (const line of [
      'not json',
      opencode('I will read the brain first.'),
      opencode('```json\n{"size":\n```'),
      opencode('```json\n{"files":["a"]}\n```'),
      opencode('```json\n[1,2]\n```'),
      JSON.stringify({ type: 'tool_use', part: { text: fenced } }),
      JSON.stringify({ type: 'step_finish', part: { tokens: { total: 1 } } }),
    ])
      expect(reportSaid(line)).toBeNull();
  });
});

it('takes the lines an agent named only when the file has them, in order', () => {
  expect(linesIn([1, 9], 9)).toEqual([1, 9]);
  for (const odd of [[0, 3], [5, 4], [1, 10], [1.5, 2], [1], '1-2', undefined])
    expect(linesIn(odd, 9)).toBeUndefined();
});
