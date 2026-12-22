import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Link } from './partLinks';
import {
  mapOrder,
  pairLinks,
  PartMap,
  relationTag,
  type MapPart,
} from './PartMap';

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
    expect(admin).toHaveAccessibleDescription(
      'What admin does. It gets its data from api. Not saved',
    );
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
    const { container } = show(SHOP, LINKS, 'design-kit');
    const lines = [...container.querySelectorAll('path.part-map-line')];
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => l.classList.contains('is-looks'))).toEqual([
      false,
      true,
    ]);
    expect(container.querySelector('title')!.textContent).toBe(
      'web cannot work without design-kit',
    );
    expect(screen.getByText('needs it to work')).toBeTruthy();
    expect(screen.getByText('only looks at it')).toBeTruthy();
    expect(
      screen.getByText('Lines show for the chosen part only.'),
    ).toBeTruthy();
  });

  it("draws only the chosen part's lines", () => {
    const parts = [part('a'), part('b'), part('c')];
    const links: Link[] = [
      { from: 'a', relation: 'callsRepository', to: 'b' },
      { from: 'b', relation: 'callsRepository', to: 'c' },
    ];
    const count = (chosen: string | null, ps = parts, ls = links) => {
      const { container, unmount } = show(ps, ls, chosen);
      const n = container.querySelectorAll('path.part-map-line').length;
      unmount();
      return n;
    };
    expect(count('a')).toBe(1);
    expect(count('b')).toBe(2);
    expect(count(null)).toBe(0);
    const many = Array.from({ length: 13 }, (_, i) => part(`p${i}`));
    const manyLinks: Link[] = [
      { from: 'p0', relation: 'callsRepository', to: 'p1' },
      { from: 'p1', relation: 'callsRepository', to: 'p2' },
      { from: 'p3', relation: 'callsRepository', to: 'p4' },
    ];
    expect(count('p1', many, manyLinks)).toBe(2);
    expect(count(null, many, manyLinks)).toBe(0);
  });

  it('draws one line per pair, solid when any relation needs it', () => {
    const parts = [part('a'), part('b')];
    const solid = show(
      parts,
      [
        { from: 'a', relation: 'callsRepository', to: 'b' },
        { from: 'b', relation: 'showsHowToUseRepository', to: 'a' },
      ],
      'a',
    );
    let lines = solid.container.querySelectorAll('path.part-map-line');
    expect(lines).toHaveLength(1);
    expect(lines[0].classList.contains('is-looks')).toBe(false);
    solid.unmount();
    const looks = show(
      parts,
      [
        { from: 'a', relation: 'usesRepositoryAsReference', to: 'b' },
        { from: 'b', relation: 'showsHowToUseRepository', to: 'a' },
      ],
      'a',
    );
    lines = looks.container.querySelectorAll('path.part-map-line');
    expect(lines).toHaveLength(1);
    expect(lines[0].classList.contains('is-looks')).toBe(true);
  });

  it('pairLinks keeps the relation that is not a looks one', () => {
    const l1: Link = {
      from: 'b',
      relation: 'showsHowToUseRepository',
      to: 'a',
    };
    const l2: Link = { from: 'a', relation: 'callsRepository', to: 'b' };
    expect(pairLinks([l1, l2], 'a')).toEqual([l2]);
    expect(pairLinks([l1, l2], null)).toEqual([]);
    expect(pairLinks([l1], 'z')).toEqual([]);
  });

  it('tags related cards with how they relate and dims the others', () => {
    const parts = [part('a'), part('b'), part('c'), part('d')];
    show(
      parts,
      [
        { from: 'a', relation: 'callsRepository', to: 'b' },
        { from: 'c', relation: 'usesRepositoryAsReference', to: 'a' },
      ],
      'a',
    );
    const card = (n: string) => screen.getByRole('button', { name: n });
    expect(card('b')).toHaveTextContent('a gets its data from it');
    expect(card('c')).toHaveTextContent('It looks things up in a');
    expect(card('b')).toHaveAccessibleDescription(/a gets its data from it/);
    expect(card('d').classList.contains('is-dim')).toBe(true);
    for (const n of ['a', 'b', 'c'])
      expect(card(n).classList.contains('is-dim')).toBe(false);
  });

  it('with no part chosen dims and tags nothing', () => {
    show(SHOP, LINKS, null);
    for (const b of screen.getAllByRole('button')) {
      expect(b.classList.contains('is-dim')).toBe(false);
      expect(b.querySelector('.part-map-tag')).toBeNull();
    }
  });

  it('relationTag lets a needs relation win over a looks one', () => {
    const nameOf = (p: string) => p;
    const links: Link[] = [
      { from: 'a', relation: 'usesRepositoryAsReference', to: 'b' },
      { from: 'a', relation: 'dependsOnRepository', to: 'b' },
    ];
    expect(relationTag(links, 'a', 'b', nameOf)).toBe(
      'a cannot work without it',
    );
    expect(relationTag(links, 'a', 'z', nameOf)).toBeNull();
    expect(relationTag(links, null, 'b', nameOf)).toBeNull();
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

  it('measures the cards again when the chosen part changes, as their tags come and go', () => {
    const parts = [part('a'), part('b'), part('c')];
    const links: Link[] = [{ from: 'a', relation: 'callsRepository', to: 'b' }];
    const { rerender } = show(parts, links, 'a');
    const measured = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    rerender(
      <PartMap parts={parts} links={links} chosen="c" onPick={vi.fn()} />,
    );
    expect(measured).toHaveBeenCalled();
    measured.mockClear();
    rerender(
      <PartMap
        parts={parts.map((p) =>
          p.path === 'b' ? { ...p, line: 'A longer line now.' } : p,
        )}
        links={links}
        chosen="c"
        onPick={vi.fn()}
      />,
    );
    expect(measured).toHaveBeenCalled();
    measured.mockRestore();
  });

  it('watches each card for a change of size, not only the field', () => {
    const watched: Element[] = [];
    const was = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      observe(el: Element) {
        watched.push(el);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      show();
    } finally {
      globalThis.ResizeObserver = was;
    }
    for (const name of ['web', 'admin', 'api', 'design-kit', 'starter'])
      expect(watched).toContain(screen.getByRole('button', { name }));
  });

  it('draws a line within one column on the side where fewer of the chosen part’s lines run', () => {
    // Three columns 200 apart, cards 150 wide and 60 high in rows 80 apart.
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
    // dxp in the middle: two lines to the right column, one to template below it in its own column.
    const { container } = show(
      [
        part('fabric'),
        part('dxp'),
        part('template'),
        part('wiki', { role: 'reference' }),
        part('schema', { role: 'reference' }),
      ],
      [
        { from: 'fabric', relation: 'callsRepository', to: 'dxp' },
        { from: 'dxp', relation: 'callsRepository', to: 'template' },
        { from: 'dxp', relation: 'usesRepositoryAsReference', to: 'wiki' },
        { from: 'dxp', relation: 'dependsOnRepository', to: 'schema' },
        { from: 'wiki', relation: 'showsHowToUseRepository', to: 'dxp' },
      ],
      'dxp',
    );
    rect.mockRestore();
    expect(
      within(
        screen.getByRole('group', { name: 'These do the work behind them' }),
      )
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['dxp', 'template']);
    const ds = [...container.querySelectorAll('g')].map((g) => ({
      says: g.querySelector('title')!.textContent,
      d: g.querySelector('path.part-map-line')!.getAttribute('d')!,
    }));
    const start = (says: string) => {
      const n = ds
        .find((x) => x.says === says)!
        .d.match(/-?\d+(\.\d+)?/g)!
        .map(Number);
      return { x: n[0], y: n[1], bend: n[2] };
    };
    // fabric is on dxp's left: one line left, two right, so the line to template goes out left (x 200), not right.
    const toTemplate = start('dxp gets its data from template');
    expect(toTemplate.x).toBe(200);
    expect(toTemplate.bend).toBeLessThan(200);
    // The two lines on dxp's right leave in the order of their ends: wiki (row 0) above schema (row 1).
    const toWiki = start('dxp looks things up in wiki');
    const toSchema = start('dxp cannot work without schema');
    expect(toWiki.x).toBe(350);
    expect(toSchema.x).toBe(350);
    expect(toWiki.y).toBeLessThan(toSchema.y);
    expect(toSchema.y - toWiki.y).toBe(20);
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
