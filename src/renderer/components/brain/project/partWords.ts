import {
  RELATIONS,
  type RepositoryRole,
} from '../../../../shared/projectPages';

export type Relation = (typeof RELATIONS)[number];

/** A relation of the page as a person reads it on the Project screen. */
export const RELATION_PHRASE: Record<Relation, string> = {
  callsRepository: 'gets its data from',
  dependsOnRepository: 'cannot work without',
  usesRepositoryAsReference: 'looks things up in',
  showsHowToUseRepository: 'is an example of how to use',
};

/** A role as a person reads it: the choice's label, and what it means for the work. */
export const ROLE_PHRASE: Record<
  RepositoryRole,
  { we: string; you: string; meaning: string }
> = {
  work: {
    we: 'We work on it',
    you: 'You work on it',
    meaning: 'Tasks change this part.',
  },
  reference: {
    we: 'We only look things up in it',
    you: 'You only look things up in it',
    meaning: 'Tasks read this part and never change it.',
  },
  sample: {
    we: 'It is an example',
    you: 'It is an example',
    meaning: 'Tasks copy its way of doing things.',
  },
};
