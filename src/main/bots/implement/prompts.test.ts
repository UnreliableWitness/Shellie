import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CLEAR_LIMITS,
  IMPLEMENTER_SIGNATURE,
} from '../../../shared/botImplement';
import { clearPrompt } from './prompts';

const prompt = (o: Partial<Parameters<typeof clearPrompt>[0]> = {}) =>
  clearPrompt({
    job: '  Work as we do here.\n',
    out: '/runs/1/out',
    repos: ['shop-api', 'shop-web'],
    round: 0,
    size: 's',
    risk: 'low',
    ...o,
  });

describe('what the Implementer is told for its check', () => {
  it('holds the job, the report file and every repository', () => {
    const p = prompt();
    expect(p).toContain("team's words\n\nWork as we do here.\n\n##");
    expect(p).toContain(path.join('/runs/1/out', 'report.json'));
    expect(p).toContain('`repos/shop-api`, `repos/shop-web`');
    expect(prompt({ repos: [] })).toContain('There is no code to read');
  });

  it('says what of the brain is there', () => {
    expect(prompt()).not.toContain('related.md');
    expect(
      prompt({
        brain: { sources: false, ontology: true, related: true, ways: false },
      }),
    ).toContain('Start at `brain/related.md`');
  });

  it('asks which ways it follows only when there are any', () => {
    expect(prompt()).not.toMatch(/ways\.md|"ways"/);
    const p = prompt({
      brain: { sources: false, ontology: false, related: false, ways: true },
    });
    expect(p).toContain('Read `brain/ways.md` first');
    expect(p).toContain('"ways": ["wiki/way-<file>.md"]');
    expect(p).toContain('the rules it follows and the ideas it takes');
    expect(p).toContain('leave it empty when none fits');
  });

  it('speaks of earlier answers only when it asked before', () => {
    expect(prompt()).not.toContain(IMPLEMENTER_SIGNATURE);
    expect(prompt()).not.toContain('## Asked before');
    const again = prompt({ round: 1 });
    expect(again).toContain('## Asked before');
    expect(again).toContain(`\`${IMPLEMENTER_SIGNATURE}\``);
  });

  it('takes "fix it anyway" as the answer, also when the item looked fixed', () => {
    const again = prompt({ round: 1 });
    expect(again).toContain('"fix it anyway"');
    expect(again).toContain('That settles every question you asked');
    // The rule that asks whether an item can be closed must not win from the answer to it.
    for (const p of [prompt(), again])
      expect(p).toContain('unless a comment says to do it anyway');
  });

  it('offers every verdict in every round', () => {
    for (const round of [0, 1]) {
      const p = prompt({ round });
      for (const v of ['person', 'feature', 'too-big', 'unclear', 'clear'])
        expect(p).toContain(`\n- \`${v}\`:`);
      expect(p).toContain('"clear | unclear | feature | too-big | person"');
    }
  });

  it('takes a feature, and any size, from a person who started it', () => {
    const p = prompt({ person: true });
    expect(p).not.toContain('`feature`');
    expect(p).toContain('"clear | unclear | too-big | person"');
    expect(p).toContain('a large item or a risky one is yours too');
  });

  it('keeps the bar for asking when the team changed the job', () => {
    expect(prompt({ job: 'j' })).toContain(
      'Apart from asking whether it can be closed, ask only when two readings would give different software',
    );
  });

  it('gives the rating Triage gave, or what stands in for it', () => {
    expect(prompt({ size: 'm', risk: 'medium' })).toContain(
      'Triage rated it size M, risk medium.',
    );
    expect(prompt()).toContain('riskier than Triage said');
    const picked = prompt({ size: null, risk: null });
    expect(picked).not.toContain('Triage');
    expect(picked).toContain('high risk');
    expect(prompt({ size: 's', risk: null })).toContain(
      'Triage rated it size S.',
    );
  });

  it('names the limits the check holds it to', () => {
    const p = prompt();
    for (const max of Object.values(CLEAR_LIMITS))
      expect(p).toMatch(new RegExp(`\\b${max}\\b`));
  });

  it('shows a report that is JSON', () => {
    const shape = /```json\n([\s\S]*?)```/.exec(prompt())?.[1] ?? '';
    expect(Object.keys(JSON.parse(shape))).toEqual([
      'verdict',
      'criteria',
      'repositories',
      'approach',
      'questions',
    ]);
  });
});
