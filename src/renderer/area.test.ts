import { expect, it } from 'vitest';
import { areaOf } from './area';

it('gives each page its area, and the pages of none nothing', () => {
  expect(areaOf('home')).toBe('work');
  expect(areaOf('sprint')).toBe('sprint');
  expect(areaOf('dream')).toBe('brain');
  expect(areaOf('bot-run')).toBe('bots');
  expect(areaOf('week')).toBe('cost');
  expect(areaOf('settings')).toBeNull();
  expect(areaOf('task')).toBeNull();
});
