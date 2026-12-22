import { describe, expect, it } from 'vitest';
import { partColumns, type PartInput } from './parts';

const part = (
  path: string,
  role: PartInput['role'] = 'work',
  relations: PartInput['relations'] = [],
): PartInput => ({ path, role, relations });

describe('partColumns', () => {
  it('stands the seven parts of the mockup in its three columns', () => {
    expect(
      partColumns([
        part('web', 'work', [
          { kind: 'callsRepository', to: 'api' },
          { kind: 'usesRepositoryAsReference', to: 'design-kit' },
        ]),
        part('admin', 'work', [{ kind: 'callsRepository', to: 'api' }]),
        part('api', 'work', [{ kind: 'dependsOnRepository', to: 'stock' }]),
        part('stock'),
        part('design-kit', 'reference'),
        part('starter', 'sample'),
      ]),
    ).toEqual({
      left: ['web', 'admin'],
      middle: ['api', 'stock'],
      right: ['design-kit', 'starter'],
    });
  });

  it('stands every work part left without relations, and one without a role with them', () => {
    expect(partColumns([part('a'), part('b', null)])).toEqual({
      left: ['a', 'b'],
      middle: [],
      right: [],
    });
  });

  it('puts only what others get data from or depend on in the middle', () => {
    expect(
      partColumns([
        part('a', 'work', [
          { kind: 'usesRepositoryAsReference', to: 'b' },
          { kind: 'showsHowToUseRepository', to: 'b' },
          { kind: 'callsRepository', to: 'a' },
          { kind: 'callsRepository', to: 'gone' },
        ]),
        part('b'),
      ]).middle,
    ).toEqual([]);
  });

  it('keeps a reference right when others depend on it', () => {
    expect(
      partColumns([
        part('a', 'work', [{ kind: 'dependsOnRepository', to: 'kit' }]),
        part('kit', 'reference'),
      ]),
    ).toEqual({ left: ['a'], middle: [], right: ['kit'] });
  });

  it('puts the part with more lines higher, ties in the order given', () => {
    const lines = new Map([
      ['b', 1],
      ['c', 3],
      ['a', 1],
    ]);
    expect(partColumns([part('b'), part('c'), part('a')], lines).left).toEqual([
      'c',
      'b',
      'a',
    ]);
  });
});
