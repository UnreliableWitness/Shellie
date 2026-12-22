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

  it('cuts a long name in the middle, keeping its end, with the whole name as its tooltip', () => {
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
      card.querySelector('.part-map-title')!.lastElementChild!.textContent,
    ).toBe('-12');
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
