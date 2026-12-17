import type {
  OntologyKind,
  OntologyMap,
  OntologyText,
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
    extended: false,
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
        sentences:
          'A decision is a page, in files named decision-*.\n  It is decided in at most one meeting.',
        icon: 'shield-check',
        count: 8,
        pages: 8,
        inside: [
          {
            page: 'wiki/decision-ax-master.md',
            title: 'AX is master',
            count: 1,
            missing: 0,
            issues: [],
          },
          {
            page: 'wiki/decision-sap-number.md',
            title: 'SAP customer number',
            count: 1,
            missing: 1,
            issues: ['It has no decided in.'],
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
      kind('digest', { count: 0, pages: 0, used: false }),
      own('gap', { icon: 'dashed-square', count: 6, pages: 2 }),
      own('mapping', {
        sentences:
          'A mapping is a fact inside any page, in its mappings list.\n  It must have a source.',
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
            issues: ['It has no decided in.'],
          },
          {
            page: 'wiki/sap.md',
            title: 'SAP S/4HANA',
            count: 9,
            missing: 1,
            issues: ['1 has no decided by.'],
          },
          {
            page: 'wiki/ax.md',
            title: 'Dynamics AX 2012',
            count: 7,
            missing: 0,
            issues: [],
          },
        ],
      }),
      own('field', { icon: 'rows', count: 58, pages: 4, missing: 9 }),
    ],
    relations: [
      {
        name: 'decidedIn',
        sentence: 'A decision is decided in at most one meeting.',
        own: false,
      },
      {
        name: 'mapTo',
        sentence: 'A mapping has as map to exactly one field.',
        own: true,
      },
    ],
    questions: [
      {
        text: 'Which mappings have no decision?',
        type: 'mapping',
        rule: 'missing',
        about: 'decidedBy',
        total: 23,
        failing: 15,
      },
      {
        text: 'Which fields does nothing map?',
        type: 'field',
        rule: 'incoming',
        about: 'mapTo',
        total: 58,
        failing: 9,
      },
      {
        text: 'Which risks have no owner?',
        type: 'risk',
        rule: 'missing',
        about: 'ownedBy',
        total: 4,
        failing: 1,
      },
    ],
    proposal: null,
    proposalInvalid: null,
    backfill: null,
    canTakeBack: false,
    proposeGaveUp: false,
    proposedBefore: true,
    keptHere: true,
    keeper: null,
  };
}

/** The sample brain's ontology as text. */
export function sampleText(over: Partial<OntologyText> = {}): OntologyText {
  return {
    own: 'A gap is a fact inside any page, in its gaps list.\n\nA mapping is a fact inside any page, in its mappings list.\n  It must have a source.',
    ownFile: 'ontology/erp-sync.yaml',
    builtIn:
      'An account is a page, in files named account-*.\n\nA decision is a page, in files named decision-*.\n  It is decided in at most one meeting.',
    yaml: 'module: erp-sync\nversion: 2\n',
    sayable: true,
    version: 2,
    ...over,
  };
}
