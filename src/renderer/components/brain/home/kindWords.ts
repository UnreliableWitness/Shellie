import type { BrainPageType } from '../../../../shared/brain';

/** Every kind of page in plain words: of one page, and of all of them. */
export const KIND_WORDS: Record<BrainPageType, { one: string; many: string }> =
  {
    shellieProject: { one: 'The project', many: 'The project' },
    shellieRepository: {
      one: 'Part of the project',
      many: 'Parts of the project',
    },
    subject: { one: 'Subject', many: 'Subjects' },
    account: { one: 'People and companies', many: 'People and companies' },
    scope: { one: 'What we agreed', many: 'Agreements' },
    component: { one: 'How it is built', many: 'How it is built' },
    shellieService: { one: 'Service that runs', many: 'Services that run' },
    shellieSystem: {
      one: 'System a service uses',
      many: 'Systems the services use',
    },
    glossary: { one: 'Words we use', many: 'Words we use' },
    decision: { one: 'Decision', many: 'Decisions' },
    meeting: { one: 'Meeting', many: 'Meetings' },
    lesson: { one: 'Lesson from a task', many: 'Lessons' },
    way: { one: 'Way of working', many: 'Ways of working' },
    digest: { one: 'Weekly summary', many: 'Weekly summaries' },
    other: { one: 'Other page', many: 'Other pages' },
  };

/** The kinds a star can have, in the order of the legend. */
export const LEGEND_KINDS: readonly BrainPageType[] = [
  'decision',
  'meeting',
  'subject',
  'scope',
  'component',
  'shellieService',
  'shellieSystem',
  'account',
  'lesson',
  'way',
  'glossary',
  'digest',
  'other',
];
