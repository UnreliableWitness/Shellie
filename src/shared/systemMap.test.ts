import { describe, expect, it } from 'vitest';
import { componentId } from './systemMap';

describe('componentId', () => {
  it('reads a page however it was named', () => {
    for (const ref of [
      'wiki/component-website.md',
      'component-website.md',
      'component-website',
      ' Component-Website ',
      './component-website.md',
    ])
      expect(componentId(ref)).toBe('component-website');
  });
});
