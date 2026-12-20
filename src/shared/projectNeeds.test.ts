import { describe, expect, it } from 'vitest';
import {
  KNOWN_TOOLS,
  knownTool,
  parseRange,
  rangeWords,
  satisfies,
} from './projectNeeds';

const holds = (range: string, version: string) => {
  const r = parseRange(range);
  if (!r) throw new Error(`could not read ${range}`);
  return satisfies(version, r);
};

describe('KNOWN_TOOLS', () => {
  it('lists the eight tools Shellie reads itself', () => {
    expect(KNOWN_TOOLS.map((t) => t.id)).toEqual([
      'node',
      'dotnet',
      'python',
      'java',
      'go',
      'docker',
      'git',
      'az',
    ]);
    for (const t of KNOWN_TOOLS) expect(t.installUrl).toMatch(/^https:\/\//);
  });
});

describe('knownTool', () => {
  it('finds a tool by id or alias, case ignored', () => {
    expect(knownTool('node')?.id).toBe('node');
    expect(knownTool('NodeJS')?.id).toBe('node');
    expect(knownTool('.NET')?.id).toBe('dotnet');
    expect(knownTool('python3')?.id).toBe('python');
    expect(knownTool('JDK')?.id).toBe('java');
    expect(knownTool('golang')?.id).toBe('go');
    expect(knownTool('azure-cli')?.id).toBe('az');
    expect(knownTool(' Git ')?.id).toBe('git');
  });
  it('gives null for a tool outside the table', () => {
    expect(knownTool('rust')).toBeNull();
    expect(knownTool('node; rm -rf /')).toBeNull();
    expect(knownTool('')).toBeNull();
  });
});

describe('parseRange and satisfies', () => {
  it('reads a bare version as that version or newer', () => {
    expect(holds('22', '22.0.0')).toBe(true);
    expect(holds('22', '23.1.0')).toBe(true);
    expect(holds('22', '21.9.9')).toBe(false);
    expect(holds('9.0', '9.0.4')).toBe(true);
    expect(holds('22.1.0', '22.1.0')).toBe(true);
    expect(holds('22.1.0', '22.0.9')).toBe(false);
    expect(holds('v22', 'v22.3.0')).toBe(true);
  });
  it('reads >=, >, <=, < and =', () => {
    expect(holds('>=22', '22.0.0')).toBe(true);
    expect(holds('>=22', '21.7.3')).toBe(false);
    expect(holds('>= 22', '22.0.0')).toBe(true);
    expect(holds('>22.1.0', '22.1.1')).toBe(true);
    expect(holds('>22.1.0', '22.1.0')).toBe(false);
    // A partial version is all of that version: >9 is 10 or newer, <=9 is any 9 or older.
    expect(holds('>9', '9.5.0')).toBe(false);
    expect(holds('>9', '10.0.0')).toBe(true);
    expect(holds('<=9', '9.5.0')).toBe(true);
    expect(holds('<=9', '10.0.0')).toBe(false);
    expect(holds('<22', '21.9.0')).toBe(true);
    expect(holds('<22', '22.0.0')).toBe(false);
    expect(holds('=9.0.1', '9.0.1')).toBe(true);
    expect(holds('=9.0.1', '9.0.2')).toBe(false);
    expect(holds('=9', '9.4.0')).toBe(true);
    expect(holds('=9', '10.0.0')).toBe(false);
  });
  it('reads two comparators with a space as both', () => {
    expect(holds('>=17 <22', '17.0.2')).toBe(true);
    expect(holds('>=17 <22', '21.0.1')).toBe(true);
    expect(holds('>=17 <22', '22.0.0')).toBe(false);
    expect(holds('>=17 <22', '11.0.0')).toBe(false);
  });
  it('reads ^ and ~ as npm does', () => {
    expect(holds('^20.1', '20.1.0')).toBe(true);
    expect(holds('^20.1', '20.9.0')).toBe(true);
    expect(holds('^20.1', '20.0.9')).toBe(false);
    expect(holds('^20.1', '21.0.0')).toBe(false);
    expect(holds('^0.2.3', '0.2.9')).toBe(true);
    expect(holds('^0.2.3', '0.3.0')).toBe(false);
    expect(holds('^0.0.3', '0.0.4')).toBe(false);
    expect(holds('~3.11', '3.11.9')).toBe(true);
    expect(holds('~3.11', '3.12.0')).toBe(false);
    expect(holds('~3.11', '3.10.0')).toBe(false);
    expect(holds('~3', '3.12.0')).toBe(true);
    expect(holds('~3', '4.0.0')).toBe(false);
    expect(holds('~3.11.2', '3.11.1')).toBe(false);
  });
  it('reads 9.x and 9.* as any 9', () => {
    for (const r of ['9.x', '9.*', '9.X']) {
      expect(holds(r, '9.0.0')).toBe(true);
      expect(holds(r, '9.4.1')).toBe(true);
      expect(holds(r, '10.0.0')).toBe(false);
      expect(holds(r, '8.0.4')).toBe(false);
    }
    expect(holds('3.11.x', '3.11.4')).toBe(true);
    expect(holds('3.11.x', '3.12.0')).toBe(false);
    expect(holds('*', '0.0.1')).toBe(true);
  });
  it('compares by numeric parts, ignoring a v and anything after the numbers', () => {
    expect(holds('>=9', '9.0.100-preview.7')).toBe(true);
    expect(holds('>=2.45', '2.45.1.windows.1')).toBe(true);
    expect(holds('>=1.22', 'go1.22.3')).toBe(false); // not a version: a tool's reader strips its own words
    expect(holds('>=1.22', '1.22rc1')).toBe(true);
    expect(holds('>=3.10', '3.9.18')).toBe(false); // numbers, not text: 9 < 10
    expect(holds('>=22', 'unknown')).toBe(false);
  });
  it('gives null for a range it cannot read', () => {
    for (const r of [
      '',
      '  ',
      'latest',
      '>=17 <22 <23',
      '>=',
      '22 || 20',
      '1.2.3.4',
      '>=9-preview',
      '17 - 21',
      '^9.x.1',
      '9.x.1',
      '~>3',
    ])
      expect(parseRange(r), r).toBeNull();
  });
});

describe('rangeWords', () => {
  it('says the range in plain words', () => {
    expect(rangeWords('22')).toBe('22 or newer');
    expect(rangeWords('>=22')).toBe('22 or newer');
    expect(rangeWords('>22.1.0')).toBe('newer than 22.1.0');
    expect(rangeWords('>9')).toBe('10 or newer');
    expect(rangeWords('<22')).toBe('below 22');
    expect(rangeWords('<=22.1.0')).toBe('22.1.0 or older');
    expect(rangeWords('<=9')).toBe('below 10');
    expect(rangeWords('9.x')).toBe('any 9');
    expect(rangeWords('9.*')).toBe('any 9');
    expect(rangeWords('^9')).toBe('any 9');
    expect(rangeWords('~3.11')).toBe('any 3.11');
    expect(rangeWords('=9')).toBe('any 9');
    expect(rangeWords('=9.0.1')).toBe('exactly 9.0.1');
    expect(rangeWords('>=17 <22')).toBe('at least 17 and below 22');
    expect(rangeWords('^20.1')).toBe('at least 20.1 and below 21');
    expect(rangeWords('>17.0.0 <=21.5.0')).toBe(
      'above 17.0.0 and at most 21.5.0',
    );
    expect(rangeWords('>17 <=21.5.0')).toBe('at least 18 and at most 21.5.0');
    expect(rangeWords('*')).toBe('any version');
  });
  it('gives the text as written for a range it cannot read', () => {
    expect(rangeWords(' latest ')).toBe('latest');
  });
});
