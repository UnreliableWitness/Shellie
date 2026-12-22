import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Link } from './partLinks';
import { mapOrder, PartMap, type MapPart } from './PartMap';

const part = (path: string, over: Partial<MapPart> = {}): MapPart => ({
  path,
  name: path,
  line: `What ${path} does.`,
  role: 'work',
  flag: null,
  ...over,
});
const SHOP: MapPart[] = [
  part('web'),
  part('admin'),
  part('api'),
  part('design-kit', { role: 'reference' }),
  part('starter', { role: 'sample' }),
];
const LINKS: Link[] = [
  { from: 'web', relation: 'callsRepository', to: 'api' },
  { from: 'admin', relation: 'callsRepository', to: 'api' },
  { from: 'web', relation: 'dependsOnRepository', to: 'design-kit' },
  { from: 'starter', relation: 'showsHowToUseRepository', to: 'design-kit' },
];

function show(parts = SHOP, links = LINKS, chosen: string | null = 'api') {
  const onPick = vi.fn();
  const r = render(
    <PartMap parts={parts} links={links} chosen={chosen} onPick={onPick} />,
  );
  const column = (name: string) => screen.getByRole('group', { name });
  const names = (name: string) =>
    within(column(name))
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
  return { onPick, column, names, ...r };
}

describe('PartMap', () => {
  it('puts each part in its column: people use, the work behind, what we look things up in', () => {
    const { names } = show();
    expect(names('People use these')).toEqual(['web', 'admin']);
    expect(names('These do the work behind them')).toEqual(['api']);
    expect(names('We look things up in these')).toEqual([
      'design-kit',
      'starter',
    ]);
  });

  it('heads the left column "We work on these" when no relation is known, with no empty column', () => {
    const { names } = show(SHOP.slice(0, 3), []);
    expect(names('We work on these')).toEqual(['web', 'admin', 'api']);
    expect(
      screen.queryByRole('group', { name: 'People use these' }),
    ).toBeNull();
    expect(
      screen.queryByRole('group', { name: 'These do the work behind them' }),
    ).toBeNull();
  });

  it('gives the map order left to right, top to bottom', () => {
    expect(mapOrder(SHOP, LINKS)).toEqual([
      'web',
      'admin',
      'api',
      'design-kit',
      'starter',
    ]);
  });

  it('shows each card as a button with its name, its line and its flag in words; the chosen one pressed', async () => {
    const { onPick } = show(
      SHOP.map((p) => (p.path === 'admin' ? { ...p, flag: 'Not saved' } : p)),
    );
    const admin = screen.getByRole('button', { name: 'admin' });
    expect(admin).toHaveAccessibleDescription('What admin does. Not saved');
    expect(admin.getAttribute('aria-pressed')).toBe('false');
    expect(
      screen.getByRole('button', { name: 'api' }).getAttribute('aria-pressed'),
    ).toBe('true');
    await userEvent.click(admin);
    expect(onPick).toHaveBeenCalledWith('admin');
  });

  it('writes the own name whole, the shared start before it, with the whole name as its tooltip', () => {
    show(
      [
        part('shop-customer-portal-frontend-12', {
          name: 'shop-customer-portal-frontend-12',
        }),
        part('shop-customer-portal-backend', {
          name: 'shop-customer-portal-backend',
        }),
      ],
      [],
    );
    const card = screen.getByRole('button', {
      name: 'shop-customer-portal-frontend-12',
    });
    expect(card.getAttribute('title')).toBe('shop-customer-portal-frontend-12');
    expect(
      [...card.querySelector('.part-map-title')!.children].map(
        (c) => c.textContent,
      ),
    ).toEqual(['shop customer portal · ', 'frontend-12']);
  });

  it('says every line as a sentence for a screen reader', () => {
    show();
    const list = screen.getByRole('list', { name: 'How the parts fit' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual([
      'web gets its data from api',
      'admin gets its data from api',
      'web cannot work without design-kit',
      'starter is an example of how to use design-kit',
    ]);
  });

  it('says so when nothing is written down about how the parts fit', () => {
    show(SHOP.slice(0, 2), []);
    expect(screen.getByText('Nothing written down yet.')).toBeTruthy();
  });

  it('draws "needs it to work" solid and "only looks at it" dashed, with the words on hover', () => {
    const { container } = show();
    const lines = [...container.querySelectorAll('path.part-map-line')];
    expect(lines).toHaveLength(4);
    expect(lines.map((l) => l.classList.contains('is-looks'))).toEqual([
      false,
      false,
      false,
      true,
    ]);
    // The chosen part's lines stand out.
    expect(lines.map((l) => l.classList.contains('is-on'))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(container.querySelector('title')!.textContent).toBe(
      'web gets its data from api',
    );
    expect(screen.getByText('needs it to work')).toBeTruthy();
    expect(screen.getByText('only looks at it')).toBeTruthy();
  });

  it('with more than twelve parts shows only the chosen part’s lines, the list still says all', () => {
    const many = Array.from({ length: 13 }, (_, i) => part(`p${i}`));
    const links: Link[] = [
      { from: 'p0', relation: 'callsRepository', to: 'p1' },
      { from: 'p2', relation: 'callsRepository', to: 'p3' },
    ];
    const { container } = show(many, links, 'p1');
    expect(container.querySelectorAll('path.part-map-line')).toHaveLength(1);
    expect(
      within(
        screen.getByRole('list', { name: 'How the parts fit' }),
      ).getAllByRole('listitem'),
    ).toHaveLength(2);
    expect(container.querySelector('.part-map')!.classList).toContain(
      'is-many',
    );
  });

  it('measures the cards again when a line changes the columns, with as many lines as before', () => {
    const two = [part('a'), part('b')];
    const { rerender } = show(
      two,
      [{ from: 'a', relation: 'callsRepository', to: 'b' }],
      'a',
    );
    const measured = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    rerender(
      <PartMap
        parts={two}
        links={[{ from: 'b', relation: 'callsRepository', to: 'a' }]}
        chosen="a"
        onPick={vi.fn()}
      />,
    );
    expect(
      within(screen.getByRole('group', { name: 'People use these' }))
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['b']);
    expect(measured).toHaveBeenCalled();
    measured.mockRestore();
  });

  it('never runs a line under a card of a column between its ends, and spreads arrows that meet one side of a card', () => {
    // Cards 150 wide in columns 200 apart, 60 high in rows 80 apart.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const column = Number(this.dataset.column ?? NaN);
        if (Number.isNaN(column)) return new DOMRect(0, 0, 0, 0);
        const row = [
          ...this.parentElement!.querySelectorAll('[data-path]'),
        ].indexOf(this);
        return new DOMRect(column * 200, row * 80, 150, 60);
      });
    const { container } = show(
      [part('web'), part('api'), part('kit', { role: 'reference' })],
      [
        { from: 'web', relation: 'callsRepository', to: 'api' },
        { from: 'web', relation: 'dependsOnRepository', to: 'kit' },
      ],
      'web',
    );
    rect.mockRestore();
    const [toApi, toKit] = [
      ...container.querySelectorAll('path.part-map-line'),
    ].map((l) => l.getAttribute('d')!);
    const points = (d: string) => {
      const n = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      return n.flatMap((_, i) => (i % 2 ? [] : [{ x: n[i], y: n[i + 1] }]));
    };
    // api's card: x 200 to 350, y 0 to 60. No piece of web → kit crosses it.
    const p = points(toKit);
    for (let i = 1; i < p.length; i++) {
      const [a, b] = [p[i - 1], p[i]];
      const acrossX = Math.max(a.x, b.x) > 200 && Math.min(a.x, b.x) < 350;
      const acrossY = Math.max(a.y, b.y) > 0 && Math.min(a.y, b.y) < 60;
      expect(acrossX && acrossY).toBe(false);
    }
    // It ends on kit's left edge; both lines leave web's right edge at different heights.
    expect(p.at(-1)).toEqual({ x: 400, y: 30 });
    expect(points(toApi)[0].x).toBe(150);
    expect(p[0].x).toBe(150);
    expect(points(toApi)[0].y).not.toBe(p[0].y);
  });

  it('moves between the cards with the arrow keys', async () => {
    show();
    screen.getByRole('button', { name: 'web' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'admin' }),
    );
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'api' }),
    );
    await userEvent.keyboard('{ArrowRight}{ArrowDown}');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'starter' }),
    );
    await userEvent.keyboard('{ArrowUp}{ArrowLeft}');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'api' }),
    );
  });
});
