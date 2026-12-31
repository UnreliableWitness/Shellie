import { describe, expect, it } from 'vitest';
import { recipeOf, sinceRecipe, STEPS } from './liveSteps';

const known = new Map([
  ['shop', ['GET /cart', 'POST /orders', 'POST /pay']],
  ['mail', []],
  ['courier', ['GET /track']],
]);
const at = '2026-12-31T10:00:00.000Z';
const step = (
  name: string,
  ...parts: [string, (string | null)[] | null][]
) => ({
  name,
  about: `${name} it.`,
  parts: parts.map(([service, routes]) => ({ service, routes })),
});
const make = (steps: unknown, names: unknown = {}) =>
  recipeOf({ steps, names }, { known, at });

describe('a recipe of an agent', () => {
  it('keeps only services and routes there are, each route in the first step that has it', () => {
    const r = make(
      [
        step(
          'Order',
          ['shop', ['POST /orders', 'GET /secret']],
          ['gone', null],
        ),
        step('Pay', ['shop', ['POST /orders', 'POST /pay']]),
        step('Nothing', ['shop', ['POST /pay']], ['gone', null]),
        step('Deliver', ['courier', null]),
      ],
      { shop: 'Our  shop\n', gone: 'Gone', mail: 7 },
    )!;
    expect(r.steps.map((s) => [s.name, s.parts])).toEqual([
      ['Order', [{ service: 'shop', routes: ['POST /orders'] }]],
      ['Pay', [{ service: 'shop', routes: ['POST /pay'] }]],
      ['Deliver', [{ service: 'courier', routes: null }]],
    ]);
    expect(r.names).toEqual({ shop: 'Our shop' });
    expect(r.knew).toEqual(['shop', 'mail', 'courier']);
    expect(r.at).toBe(at);
  });

  it('gives a step all that is left of a service, and no later step a service that is in one', () => {
    const r = make([
      step('Order', ['shop', ['POST /orders']]),
      step('Rest', ['shop', null]),
      step('Deliver', ['courier', null]),
      step('Again', ['courier', ['GET /track']], ['mail', null]),
    ])!;
    expect(r.steps[1]!.parts).toEqual([
      { service: 'shop', routes: ['GET /cart', 'POST /pay'] },
    ]);
    expect(r.steps[3]!.parts).toEqual([{ service: 'mail', routes: null }]);
  });

  it('cuts what is too long, and takes no more steps than fit', () => {
    const many = new Map(
      Array.from({ length: 12 }, (_, i) => [`s${i}`, []] as const),
    );
    const r = recipeOf(
      { steps: [...many.keys()].map((k) => step('x'.repeat(99), [k, null])) },
      { known: many, at },
    )!;
    expect(r.steps).toHaveLength(STEPS.most);
    expect(r.steps[0]!.name).toHaveLength(STEPS.name);
  });

  it.each([
    null,
    'text',
    {},
    { steps: 'x' },
    { steps: [null, 3, { name: 'A' }, { parts: [] }] },
    { steps: [step('Only', ['shop', null])] },
  ])('is none without two steps: %j', (raw) => {
    expect(recipeOf(raw, { known, at })).toBeNull();
  });
});

describe('a recipe in the brain', () => {
  const kept = make([
    step('Order', ['shop', ['POST /orders']]),
    step('Deliver', ['courier', null]),
  ])!;
  it('is read back as it was written, also when a route has another name now', () => {
    expect(recipeOf(JSON.parse(JSON.stringify(kept)), null)).toEqual(kept);
    expect(recipeOf({ ...kept, version: 2 }, null)).toBeNull();
  });
  it('tells what came and went since', () => {
    expect(sinceRecipe(kept, known)).toEqual({ services: 0, routes: 0 });
    expect(
      sinceRecipe(
        kept,
        new Map([
          ['shop', ['POST /orders/:value']],
          ['new', []],
        ]),
      ),
    ).toEqual({ services: 1, routes: 1 });
  });
});
