import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendDropLog, dropLogLine } from './dropLog';

const record = {
  types: ['Files', 'text/uri-list'],
  items: [{ kind: 'file', type: 'application/vnd.ms-outlook' }],
  files: [{ ext: 'msg', bytes: 2048, hasPath: false }],
};

describe('drop log', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-droplog-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes nothing unless SHELLIE_DROP_LOG=1', () => {
    appendDropLog(dir, {}, record);
    appendDropLog(dir, { SHELLIE_DROP_LOG: '0' }, record);
    expect(fs.existsSync(path.join(dir, 'drop-log.txt'))).toBe(false);
  });

  it('appends one line per drop with time, types, items and files', () => {
    const env = { SHELLIE_DROP_LOG: '1' };
    const now = new Date('2026-12-22T10:00:00Z');
    appendDropLog(dir, env, record, now);
    appendDropLog(dir, env, { ...record, files: [] }, now);
    const lines = fs
      .readFileSync(path.join(dir, 'drop-log.txt'), 'utf8')
      .trimEnd()
      .split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      '2026-12-22T10:00:00.000Z types=[Files,text/uri-list] items=[file:application/vnd.ms-outlook] files.length=1 files=[msg/2048B/path=no]',
    );
    expect(lines[1]).toContain('files.length=0');
  });

  it('marks the line noted as a drag entered the view', () => {
    const now = new Date('2026-12-22T10:00:00Z');
    expect(
      dropLogLine({ stage: 'enter', types: ['FileGroupDescriptorW'] }, now),
    ).toBe(
      '2026-12-22T10:00:00.000Z stage=enter types=[FileGroupDescriptorW] items=[] files.length=0 files=[]\n',
    );
    expect(dropLogLine({ stage: 'drop', types: [] }, now)).not.toContain(
      'stage',
    );
  });

  it('never carries a name or path, and ignores what is not a record', () => {
    const line = dropLogLine(
      {
        types: ['C:\\Users\\anna\\secret.msg'],
        items: [],
        files: [
          {
            ext: 'msg',
            bytes: 1,
            hasPath: true,
            name: 'anna@customer.example.msg',
            path: 'C:\\x.msg',
          },
        ],
      },
      new Date(0),
    );
    expect(line).not.toMatch(/anna|secret|customer|\\|C:/);
    expect(dropLogLine(null, new Date(0))).toBeNull();
    expect(dropLogLine('x', new Date(0))).toBeNull();
  });
});
