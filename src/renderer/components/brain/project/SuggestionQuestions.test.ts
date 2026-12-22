import { describe, expect, it } from 'vitest';
import type { RepositorySuggestion } from '../../../../shared/projectRelations';
import { repoFacts } from '../../../test-helpers/projectViewFixture';
import type { RepositoryDraft } from './partDraft';
import { questionsOf } from './SuggestionQuestions';

const API = 'dev.azure.com/acme/shop/api';
const WEB = 'dev.azure.com/acme/shop/web';
const KIT = 'dev.azure.com/acme/shop/kit';
const WEB_PAGE = 'wiki/shellie-repo-web.md';
const names: Record<string, string> = {
  [API]: 'api',
  [WEB]: 'web',
  [KIT]: 'kit',
};
const nameOf = (id: string) => names[id] ?? null;
// kit is not in the brain: no page to name.
const targets = new Map([[WEB, WEB_PAGE]]);

const S: RepositorySuggestion = {
  repository: API,
  read: true,
  role: { value: 'reference', reason: 'Its README says it is read only.' },
  summary: { value: 'The shop API.', reason: 'The README’s first line.' },
  needs: [
    { tool: 'node', range: '>=22', reason: 'package.json engines.' },
    { tool: 'docker', range: '', reason: 'A Dockerfile.' },
  ],
  relations: [
    {
      relation: 'usesRepositoryAsReference',
      repository: WEB,
      reason: 'Its README points to web.',
    },
    {
      relation: 'callsRepository',
      repository: KIT,
      reason: 'It calls kit.',
    },
  ],
};

const draft = (
  over: Partial<RepositoryDraft['facts']> = {},
  summary = '',
): RepositoryDraft => ({ facts: repoFacts({ role: null, ...over }), summary });

describe('questionsOf', () => {
  it('asks one question per suggestion, in plain words, with its reason', () => {
    const qs = questionsOf(S, draft(), targets, nameOf);
    expect(qs.map((q) => [q.id, q.ask, q.reason])).toEqual([
      [
        'role',
        'Is this right? We only look things up in api.',
        'Its README says it is read only.',
      ],
      [
        'summary',
        'Is this what api is for? The shop API.',
        'The README’s first line.',
      ],
      [
        'need node',
        'Is this right? api needs Node 22 or newer.',
        'package.json engines.',
      ],
      ['need docker', 'Is this right? api needs Docker.', 'A Dockerfile.'],
      [
        `relation usesRepositoryAsReference ${WEB}`,
        'Is this right? api looks things up in web.',
        'Its README points to web.',
      ],
    ]);
  });

  it('leaves out what the draft already says', () => {
    const qs = questionsOf(
      S,
      draft(
        {
          role: 'reference',
          needs: [
            { tool: 'Node', range: '>= 22' },
            { tool: 'docker', range: '*' },
          ],
          usesRepositoryAsReference: [WEB_PAGE],
        },
        'The shop API.',
      ),
      targets,
      nameOf,
    );
    expect(qs).toEqual([]);
  });

  it('asks about another version of a program the draft lists, and Yes changes only its version', () => {
    const d = draft({ needs: [{ tool: 'node', range: '^20.1' }] });
    const q = questionsOf(S, d, targets, nameOf).find(
      (x) => x.id === 'need node',
    )!;
    expect(q.apply(d).facts.needs).toEqual([{ tool: 'node', range: '>=22' }]);
  });

  it('Yes puts one suggestion in the draft and nothing else', () => {
    const d = draft({ needs: [{ tool: 'dotnet', range: '9' }] }, 'Ours.');
    const qs = questionsOf(S, d, targets, nameOf);
    const by = (id: string) => qs.find((q) => q.id === id)!.apply(d);
    expect(by('role')).toEqual({
      ...d,
      facts: { ...d.facts, role: 'reference' },
    });
    expect(by('summary')).toEqual({ ...d, summary: 'The shop API.' });
    expect(by('need node').facts.needs).toEqual([
      { tool: 'dotnet', range: '9' },
      { tool: 'node', range: '>=22' },
    ]);
    const related = by(`relation usesRepositoryAsReference ${WEB}`);
    expect(related.facts.usesRepositoryAsReference).toEqual([WEB_PAGE]);
    expect(related.summary).toBe('Ours.');
    expect(related.facts.role).toBeNull();
  });
});
