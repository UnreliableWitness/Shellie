import type {
  OntologyKind,
  OntologyLine,
  OntologyMap,
} from '../../shared/brainOntologyMap';

/** Test data for the Ontology tab: names here are fixtures, as the project's rule allows. */

export function kind(
  name: string,
  over: Partial<OntologyKind> = {},
): OntologyKind {
  return {
    name,
    kind: 'page',
    module: 'core',
    own: false,
    proposed: false,
    description: `What a ${name} is.`,
    icon: null,
    count: 1,
    pages: 1,
    missing: 0,
    inside: [],
    issues: [],
    examples: [],
    sameAs: null,
    sentences: `A ${name} is a page.`,
    used: true,
    ...over,
  };
}

export const line = (name: string, from: string, to: string): OntologyLine => ({
  name,
  from,
  to,
  proposed: false,
});

export const own = (name: string, over: Partial<OntologyKind> = {}) =>
  kind(name, { module: 'erp-sync', own: true, kind: 'record', ...over });

/** The mock's sample brain (Main.dc.html): core in the template's order, one own module, its six relations. */
export function sample(): OntologyMap {
  return {
    kinds: [
      kind('account', { icon: 'house' }),
      kind('subject', { icon: 'document' }),
      kind('scope', { icon: 'target' }),
      kind('component', { icon: 'cube', count: 5, pages: 5 }),
      kind('decision', {
        icon: 'shield-check',
        count: 8,
        pages: 8,
        inside: [
          {
            page: 'wiki/decision-ax-master.md',
            title: 'AX is master',
            count: 1,
            missing: 0,
          },
          {
            page: 'wiki/decision-sap-number.md',
            title: 'SAP customer number',
            count: 1,
            missing: 1,
          },
        ],
      }),
      kind('meeting', { icon: 'people', count: 4, pages: 4 }),
      kind('action', {
        icon: 'check-square',
        kind: 'record',
        count: 9,
        pages: 4,
        missing: 2,
      }),
      kind('risk', {
        icon: 'warning',
        kind: 'record',
        count: 4,
        pages: 3,
        missing: 1,
        issues: ['1 has no owner'],
      }),
      kind('question', {
        icon: 'question',
        kind: 'record',
        count: 7,
        pages: 4,
      }),
      kind('request', { icon: 'speech', kind: 'record', count: 5, pages: 3 }),
      own('gap', { icon: 'dashed-square', count: 6, pages: 2 }),
      own('mapping', {
        icon: 'arrows',
        count: 23,
        pages: 3,
        missing: 3,
        issues: ['3 point at a field that does not exist'],
        inside: [
          {
            page: 'wiki/tessera.md',
            title: 'Tessera',
            count: 7,
            missing: 2,
          },
          { page: 'wiki/sap.md', title: 'SAP S/4HANA', count: 9, missing: 1 },
          {
            page: 'wiki/ax.md',
            title: 'Dynamics AX 2012',
            count: 7,
            missing: 0,
          },
        ],
      }),
      own('field', { icon: 'rows', count: 58, pages: 4, missing: 9 }),
    ],
    lines: [
      line('decidedIn', 'decision', 'meeting'),
      line('about', 'decision', 'component'),
      line('answeredBy', 'question', 'decision'),
      line('decidedBy', 'mapping', 'decision'),
      line('about', 'gap', 'mapping'),
      line('mapTo', 'mapping', 'field'),
    ],
    questions: [
      {
        text: 'Which mappings have no decision?',
        kinds: ['mapping', 'decision'],
        lines: ['decidedBy'],
        rule: 'missing',
        about: 'decidedBy',
        total: 23,
        failing: 15,
      },
      {
        text: 'Which fields does nothing map?',
        kinds: ['field', 'mapping'],
        lines: ['mapTo'],
        rule: 'incoming',
        about: 'mapTo',
        total: 58,
        failing: 9,
      },
      {
        text: 'Which risks have no owner?',
        kinds: ['risk'],
        lines: [],
        rule: 'missing',
        about: 'ownedBy',
        total: 4,
        failing: 1,
      },
    ],
    proposal: null,
    hiddenCoreKinds: ['lesson', 'glossary', 'digest'],
    proposalInvalid: null,
    backfill: null,
    canTakeBack: false,
    proposeGaveUp: false,
    proposedBefore: true,
    keptHere: true,
    keeper: null,
  };
}
