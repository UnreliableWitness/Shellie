import { COMMENT_WORDS } from '../../shared/commentWords';
import { PR_SHAPE } from '../services/prSummary';
import { describe, expect, it } from 'vitest';
import type { BotBlocks } from '../../shared/bots';
import { customPrompt } from './custom/prompt';
import { fixPrompt } from './fix/prompt';
import { keeperPrompt } from './keeper/prompt';
import { prPrompt } from './pr/prompt';
import { triagePrompt } from './prompt';

const both = { sources: false, ontology: true, related: true, ways: true };
const none = { sources: false, ontology: false, related: false, ways: false };
const reads = ['brain'] as BotBlocks['reads'];
const blocks = {
  starts: 'new-work-item',
  reads,
  writes: ['comment'],
  tags: [],
} as unknown as BotBlocks;

const prompts = (brain?: typeof both) => ({
  triage: triagePrompt({ job: 'j', out: '/o', repos: [], brain }),
  custom: customPrompt({
    name: 'n',
    job: 'j',
    blocks,
    out: '/o',
    repos: [],
    prs: [],
    brain,
  }),
  keeper: keeperPrompt({ job: 'j', out: '/o', repos: [], prFiles: [], brain }),
  pr: prPrompt({
    name: 'n',
    job: 'j',
    reads,
    out: '/o',
    repo: null,
    items: [],
    cut: false,
    brain,
  }),
  fix: fixPrompt({
    name: 'n',
    job: 'j',
    reads,
    out: '/o',
    logs: [],
    merge: false,
    cut: false,
    brain,
  }),
});

describe('what each bot is told of the brain', () => {
  it('names the list and the modules when they are there', () => {
    for (const [name, text] of Object.entries(prompts(both))) {
      const dir = name === 'fix' ? '.shellie-build/brain/' : 'brain/';
      expect(text, name).toContain(`\`${dir}related.md\``);
      expect(text, name).toContain(`\`${dir}ontology/\``);
      expect(text, name).toContain(`Read \`${dir}ways.md\` first`);
    }
  });
  it('lets the ways through where it says to follow nothing that is found', () => {
    const p = prompts(both);
    for (const text of [p.triage, p.keeper, p.custom])
      expect(text).toContain(
        'The one exception is `brain/ways.md`: its rules on this project bind you and its ideas are yours to use, within these rules.',
      );
    expect(p.fix).toContain(
      'The one exception is `.shellie-build/brain/ways.md`: its rules on this project bind you and its ideas are yours to use, within these rules.',
    );
    for (const text of Object.values(prompts({ ...both, ways: false }))) {
      expect(text).not.toContain('The one exception');
      expect(text).not.toContain('What it calls a rule');
    }
  });
  it('is what it was when they are not', () => {
    for (const brain of [undefined, none])
      for (const [name, text] of Object.entries(prompts(brain))) {
        expect(text, name).not.toContain('related.md');
        expect(text, name).not.toContain('ways.md');
        expect(text, name).not.toContain('ontology/');
      }
    expect(prompts().triage).toContain(
      '- `brain/index.md` and `brain/wiki/`: what the team knows and decided. Start at the index.\n',
    );
    expect(prompts().fix).toContain(
      '`.shellie-build/brain/wiki/`: what the team knows and decided.\n',
    );
  });
});

describe('the Brain keeper’s pull request files', () => {
  it('are named as the folder has them', () => {
    const p = keeperPrompt({
      job: 'j',
      out: '/o',
      repos: [],
      prFiles: ['web-8.md', 'api-8.md'],
    });
    expect(p).toContain('`prs/web-8.md`, `prs/api-8.md`');
    expect(
      keeperPrompt({ job: 'j', out: '/o', repos: [], prFiles: ['8.md'] }),
    ).toContain('`prs/8.md`');
  });
});

describe('what people read', () => {
  it('is asked short and in everyday words, by every bot and for a pull request', () => {
    for (const [bot, prompt] of Object.entries(prompts()))
      expect(prompt, bot).toContain(COMMENT_WORDS);
    expect(PR_SHAPE).toContain(COMMENT_WORDS);
  });
});
