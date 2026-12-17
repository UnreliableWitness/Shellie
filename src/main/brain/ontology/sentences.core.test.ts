import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ModuleSchema, type Ontology } from '../../../shared/brainOntology';
import {
  canonicalModule,
  fromSentences,
  ontologyOf,
  toSentences,
} from '../../../shared/ontologySentences';
import { templateFiles } from '../templates';

const EMPTY: Ontology = {
  modules: [],
  types: {},
  relations: {},
  questions: [],
};

describe('the built-in module as sentences', () => {
  const yaml = templateFiles('Sample').find(
    (f) => f.path === 'ontology/core.yaml',
  )!.content;
  const core = ModuleSchema.parse(parse(yaml));

  it('can be said in full and read back', () => {
    const said = toSentences(core, ontologyOf([core]));
    expect(said.sayable).toBe(true);
    const read = fromSentences(said.text, 'core', core.version, EMPTY);
    expect('module' in read && read.module).toEqual(canonicalModule(core));
  });

  it('reads as sentences a person can follow', () => {
    const { text } = toSentences(core, ontologyOf([core]));
    expect(text).toContain('A decision is a page, in files named decision-*.');
    expect(text).toContain('  It is decided in at most one meeting.');
    expect(text).toContain('Anything is about any number of pages.');
    expect(text).toContain('Any fact is owned by at most one text value.');
  });
});
