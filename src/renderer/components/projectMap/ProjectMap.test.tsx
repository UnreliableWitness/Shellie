// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mapLayout } from './layout';
import { EmptyMap, JoinPicture, NewPicture, ProjectMap } from './ProjectMap';
import { Tile } from './symbols';

const repo = (
  name: string,
  over: Partial<Parameters<typeof ProjectMap>[0]['repositories'][number]> = {},
) => ({
  name,
  note: 'here',
  role: 'work' as const,
  here: true,
  ...over,
});
const tiles = (symbol: string) =>
  document.querySelectorAll(`[data-tile="${symbol}"]`).length;

describe('ProjectMap', () => {
  it('says in words what it shows', () => {
    const { rerender } = render(
      <ProjectMap
        name="Orders"
        repositories={[repo('orders-api'), repo('orders-app', { here: false })]}
      />,
    );
    const label = () => screen.getByRole('img').getAttribute('aria-label');
    expect(label()).toBe(
      'Orders, with orders-api and orders-app. orders-app is not on this computer yet.',
    );
    rerender(<ProjectMap name="Orders" repositories={[repo('orders-api')]} />);
    expect(label()).toBe('Orders, with orders-api.');
    rerender(
      <ProjectMap
        name="Orders"
        repositories={[repo('a', { here: false }), repo('b', { here: false })]}
      />,
    );
    expect(label()).toBe(
      'Orders, with a and b. a and b are not on this computer yet.',
    );
  });

  it.each([
    [1, 1, 0],
    [2, 2, 0],
    [3, 3, 0],
    [6, 6, 0],
    [9, 5, 1],
  ])('draws %i repositories as %i tiles', (n, work, more) => {
    render(
      <ProjectMap
        name="Orders"
        repositories={Array.from({ length: n }, (_, i) => repo(`r${i}`))}
      />,
    );
    expect(tiles('brain')).toBe(1);
    expect(tiles('work')).toBe(work);
    expect(tiles('more')).toBe(more);
    if (more) expect(screen.getByText('and 4 more')).toBeDefined();
  });

  it('draws what is only read as a page, and room for more when asked', () => {
    render(
      <ProjectMap
        name="Orders"
        repositories={[repo('docs', { role: 'reference' })]}
        room
      />,
    );
    expect(tiles('read')).toBe(1);
    expect(tiles('room')).toBe(1);
  });

  it('cuts a name over 18 characters and keeps the whole of it', () => {
    const name = 'customer-portal-frontend';
    render(<ProjectMap name="Orders" repositories={[repo(name)]} />);
    const cut = screen.getByText('customer-portal-f…');
    expect(cut.querySelector('title')?.textContent).toBe(name);
  });

  it('keeps every tile and name clear of the others', () => {
    // A name of 18 characters is at most 136 wide at 14px.
    const clear = (a: number[], b: number[]) =>
      a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
    for (let n = 1; n <= 6; n++) {
      const { brain, places, height } = mapLayout(n);
      expect(places).toHaveLength(n);
      const boxes = [
        [brain.x - 44, brain.y - 44, brain.x + 44, brain.y + 44],
        [brain.x - 68, brain.y + 50, brain.x + 68, brain.y + 84],
        ...places.flatMap((p) => [
          [p.x - 28, p.y - 28, p.x + 28, p.y + 28],
          [p.x - 68, p.label - 13, p.x + 68, p.label + 20],
        ]),
      ];
      for (const [i, a] of boxes.entries()) {
        expect(Math.min(a[0], a[1]), `${n}`).toBeGreaterThanOrEqual(0);
        expect(a[2]).toBeLessThanOrEqual(360);
        expect(a[3]).toBeLessThanOrEqual(height);
        for (const b of boxes.slice(i + 1))
          expect(clear(a, b), `${n}: ${a} and ${b}`).toBe(true);
      }
    }
  });
});

describe('the pictures', () => {
  it('have words', () => {
    render(
      <>
        <JoinPicture />
        <NewPicture />
        <EmptyMap />
      </>,
    );
    expect(
      screen.getAllByRole('img').map((x) => x.getAttribute('aria-label')),
    ).toEqual([
      'You, connected to a brain that already has its repositories',
      'One repository with a new brain, and room for more',
      'An empty map: your project will be drawn here',
    ]);
  });

  it('draw the brain as its icon', () => {
    const icon = new DOMParser().parseFromString(
      readFileSync('assets/bots/snail.svg', 'utf8'),
      'image/svg+xml',
    );
    const { container } = render(<svg>{<Tile symbol="brain" on />}</svg>);
    const circles = (root: ParentNode) =>
      [...root.querySelectorAll('circle')].map((c) =>
        ['cx', 'cy', 'r', 'fill'].map((a) =>
          a === 'fill' ? c.getAttribute(a) : Number(c.getAttribute(a)),
        ),
      );
    expect(circles(container)).toEqual(circles(icon));
  });
});
