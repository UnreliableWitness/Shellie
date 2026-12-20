import { describe, expect, it } from 'vitest';
import { pathTextKey } from './samePath';

describe('pathTextKey', () => {
  it.each([
    ['C:\\Users\\An\\x', 'c:/users/an/X/', true],
    ['\\\\server\\Share\\x', '//server/share/x', false],
    ['\\\\server\\Share\\x', '\\\\SERVER\\share\\x\\', true],
    ['/od/x/', '/od/x', true],
    ['/od/X', '/od/x', false],
  ])('%s and %s: %s', (a, b, same) => {
    expect(pathTextKey(a) === pathTextKey(b)).toBe(same);
  });
});
