import { describe, expect, it } from 'vitest';
import { kind, own } from '../../../test-helpers/ontologySample';
import { ONTOLOGY_ICONS, ontologyLook } from './ontologyIcons';

describe('ontologyLook', () => {
  it('draws the module’s icon by name, in the family’s colour', () => {
    expect(ontologyLook(kind('a', { icon: 'cube' }), false)).toEqual({
      icon: ONTOLOGY_ICONS.cube,
      family: 'ontology-page',
    });
    expect(ontologyLook(own('b', { icon: 'arrows' }), false)).toEqual({
      icon: ONTOLOGY_ICONS.arrows,
      family: 'ontology-own',
    });
  });

  it('gives a kind with no icon, or an unknown one, its family’s', () => {
    expect(ontologyLook(kind('a'), false).icon).toBe(ONTOLOGY_ICONS.page);
    expect(
      ontologyLook(kind('a', { kind: 'record', icon: 'no-such-icon' }), false),
    ).toEqual({ icon: ONTOLOGY_ICONS.list, family: 'ontology-record' });
    expect(ontologyLook(own('b', { icon: 'toString' }), false).icon).toBe(
      ONTOLOGY_ICONS.rows,
    );
  });

  it('draws a page inside a kind', () => {
    expect(ontologyLook(kind('a', { icon: 'cube' }), true).icon).toBe(
      ONTOLOGY_ICONS.page,
    );
  });

  it('has every icon the core module names', () => {
    for (const name of [
      'house',
      'people',
      'shield-check',
      'cube',
      'document',
      'target',
      'check-square',
      'warning',
      'question',
      'speech',
    ])
      expect(Object.hasOwn(ONTOLOGY_ICONS, name), name).toBe(true);
  });
});
