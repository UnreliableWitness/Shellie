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

describe("Shellie's project module as sentences", () => {
  const yaml = templateFiles('Sample').find(
    (f) => f.path === 'ontology/shellie-project.yaml',
  )!.content;
  const project = ModuleSchema.parse(parse(yaml));

  it('can be said in full and read back', () => {
    const said = toSentences(project, ontologyOf([project]));
    expect(said.sayable).toBe(true);
    const read = fromSentences(
      said.text,
      'shellie-project',
      project.version,
      EMPTY,
    );
    expect('module' in read && read.module).toEqual(canonicalModule(project));
  });

  it('reads as sentences a person can follow', () => {
    const { text } = toSentences(project, ontologyOf([project]));
    expect(text).toContain('A shellie project is a page.');
    expect(text).toContain('A shellie repository is a page.');
    expect(text).toContain(
      'Anything lives in repository any number of shellie repositories.',
    );
    expect(text).toContain(
      '  It depends on repository any number of shellie repositories.',
    );
    expect(text).toContain(
      '  It calls repository any number of shellie repositories.',
    );
    expect(text).toContain(
      '  It uses repository as reference any number of shellie repositories.',
    );
    expect(text).toContain(
      '  It shows how to use repository any number of shellie repositories.',
    );
  });
});
