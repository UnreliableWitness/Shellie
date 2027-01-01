import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { NeedKind } from '../../home/needsYou';
import { thingOfNeed } from '../../home/needThing';
import { ThingTile } from './ThingTile';

describe('ThingTile', () => {
  it('draws the thing at its size, and is silent for a screen reader', () => {
    const { container } = render(<ThingTile thing="brain" size={16} />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('width', '16');
    expect(svg.children.length).toBeGreaterThan(1);
  });
});

describe('thingOfNeed', () => {
  it('shows what a line is about, and an alert for what is of no thing', () => {
    const of: [NeedKind, string][] = [
      ['review', 'review'],
      ['dream', 'dream'],
      ['bot', 'bots'],
      ['conflict', 'brain'],
      ['limit', 'cost'],
      ['shellie', 'alert'],
    ];
    for (const [kind, thing] of of) expect(thingOfNeed(kind)).toBe(thing);
  });
});
