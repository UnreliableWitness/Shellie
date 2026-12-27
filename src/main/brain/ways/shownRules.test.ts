import { describe, expect, it } from 'vitest';
import { RULES_MAX, shownRules, type RepoRules } from './shownRules';

const repo = (
  rules: RepoRules['rules'],
  over: Partial<RepoRules> = {},
): RepoRules => ({ repoId: 'r1', repo: 'shop', rules, ...over });
const same = (s: string) => s;
const long = (word: string, n: number) => `${word} `.repeat(n).trim();

describe('shownRules', () => {
  it('gives each rule an id, with its repository and file', () => {
    const { text, byId } = shownRules(
      [
        repo([{ file: 'AGENTS.md', text: 'Mock every call.' }]),
        repo([{ file: 'CLAUDE.md', text: 'Use tabs.' }], {
          repoId: 'r2',
          repo: 'web',
        }),
      ],
      ['a call'],
      same,
    );
    expect(text).toEqual({
      rules: [
        { id: 'R1', repo: 'shop', file: 'AGENTS.md', text: 'Mock every call.' },
        { id: 'R2', repo: 'web', file: 'CLAUDE.md', text: 'Use tabs.' },
      ],
    });
    expect(byId.get('R2')).toEqual({
      repoId: 'r2',
      repo: 'web',
      file: 'CLAUDE.md',
      text: 'Use tabs.',
    });
  });

  it('says nothing when there are none, or only empty ones', () => {
    expect(shownRules([], [], same).text).toEqual({});
    expect(
      shownRules([repo([{ file: 'AGENTS.md', text: ' \n' }])], [], same).text,
    ).toEqual({});
  });

  it('takes secrets and what a person does not see out', () => {
    const { text, byId } = shownRules(
      [repo([{ file: 'AGENTS.md', text: 'Use hunter2.<!-- hidden -->' }])],
      [],
      (s) => s.replaceAll('hunter2', '•••'),
    );
    expect(text.rules?.[0].text).toBe('Use •••.');
    expect(byId.get('R1')?.text).toBe('Use •••.');
  });

  it('shows a long file by its sections', () => {
    const { byId } = shownRules(
      [
        repo([
          {
            file: 'CLAUDE.md',
            text: `Intro.\n\n## Tests\n\n${long('mock', 600)}\n\n\`\`\`sh\n# no heading\n\`\`\`\n\n## Money\n\n${long('euro', 600)}`,
          },
        ]),
      ],
      [],
      same,
    );
    expect([...byId.values()].map((r) => r.text.split('\n')[0])).toEqual([
      'Intro.',
      '## Tests',
      '## Money',
    ]);
  });

  it('leaves out those furthest from the work when all is too much', () => {
    const rules = Array.from({ length: 12 }, (_, i) => ({
      file: `.apm/r${i}.md`,
      text: `# Rule ${i}\n\n${long(i === 9 ? 'invoice' : 'other', 450)}`,
    }));
    const { text, byId } = shownRules(
      [repo(rules)],
      ['The invoice is wrong'],
      same,
    );
    expect(text.rules?.map((r) => r.file)).toContain('.apm/r9.md');
    expect(JSON.stringify(text.rules).length).toBeLessThanOrEqual(RULES_MAX);
    expect(text.rules!.length).toBeLessThan(12);
    expect([...byId.keys()]).toEqual(text.rules!.map((r) => r.id));
  });
});
