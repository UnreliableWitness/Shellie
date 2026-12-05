import { describe, expect, it } from 'vitest';
import { stepOf } from './progress';

const use = (tool: string, input: object) =>
  JSON.stringify({ type: 'tool_use', part: { tool, state: { input } } });
const W = '/Users/a/Library/Shellie/bots/c1/work';

describe('what a bot run is doing', () => {
  it('names what it reads', () => {
    expect(stepOf(use('read', { filePath: `${W}/item.md` }))).toEqual({
      step: 'Reading the work item',
      read: null,
    });
    expect(stepOf(use('read', { filePath: `${W}/items.md` }))?.step).toBe(
      'Looking for similar items',
    );
    expect(
      stepOf(use('read', { filePath: `${W}/brain/wiki/exports.md` })),
    ).toEqual({
      step: 'Reading the brain: wiki/exports.md',
      read: 'brain/wiki/exports.md',
    });
    expect(
      stepOf(use('read', { filePath: `${W}/repos/api/src/upload.ts` })),
    ).toEqual({
      step: 'Reading api/src/upload.ts',
      read: 'repos/api/src/upload.ts',
    });
  });
  it('reads Windows paths too', () => {
    expect(
      stepOf(
        use('read', {
          filePath: 'C:\\Users\\a\\Shellie\\bots\\c1\\work\\brain\\index.md',
        }),
      )?.read,
    ).toBe('brain/index.md');
  });
  it('names searches by where they look', () => {
    expect(
      stepOf(use('grep', { pattern: 'x', path: `${W}/brain` }))?.step,
    ).toBe('Searching the brain');
    expect(stepOf(use('glob', { pattern: '**/*' }))?.step).toBe(
      'Searching the code',
    );
    expect(stepOf(use('grep', { pattern: 'x', path: 'repos/api' }))?.step).toBe(
      'Searching the code',
    );
  });
  it('names the report', () => {
    expect(stepOf(use('write', { filePath: '/x/out/report.json' }))?.step).toBe(
      'Writing what it found',
    );
  });
  it('says nothing for what is not a step', () => {
    expect(stepOf('not json')).toBeNull();
    expect(stepOf(JSON.stringify({ type: 'step_start' }))).toBeNull();
    expect(stepOf(use('read', { filePath: '/etc/hosts' }))).toBeNull();
    expect(stepOf(use('todowrite', {}))).toBeNull();
  });
});
