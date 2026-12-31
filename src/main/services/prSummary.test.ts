import { rulesIn } from '../test-helpers/opencodeRules';
import { AGENT, onlyTools } from '../agents/opencodeUnattended';
import { describe, expect, it } from 'vitest';
import {
  PR_PROMPT_MAX,
  PR_SUMMARY_MAX,
  prSummaryFlags,
  prSummaryPrompt,
  tidySummary,
  TURN_CUT,
  TURNS_MAX,
  WORK_ITEM_MAX,
  prOpencodeArgs,
  prOpencodeEnv,
  type PrSummaryContext,
} from './prSummary';

const ctx: PrSummaryContext = {
  heading:
    'Bug 8221: PDP Variant selector | color selections point to same sku',
  log: '- abc1234 Map each colour to its own SKU\n  The selector reused the first variant.',
  stat: ' src/variant.ts | 12 ++++++------\n 1 file changed',
  diff: 'diff --git a/src/variant.ts b/src/variant.ts\n+const sku = variant.sku;',
  workItem:
    '## Work item\n\n### Description\n\nEvery colour button opens the first SKU.\n\n### Acceptance criteria\n\nEach colour opens its own SKU.',
  turns: [
    {
      who: 'Developer',
      text: 'The colour buttons all open the same SKU, fix that',
    },
    {
      who: 'Claude',
      text: 'The selector reused variants[0]; I map each colour to its SKU and added a test.',
    },
  ],
  style: null,
};

describe('prSummaryPrompt', () => {
  it('holds the work item text, the session, the commits, the stat and the diff', () => {
    const p = prSummaryPrompt(ctx);
    expect(p).toContain(ctx.heading);
    expect(p).toContain('Each colour opens its own SKU.');
    expect(p).toContain('Developer: The colour buttons all open the same SKU');
    expect(p).toContain('Agent: The selector reused variants[0]');
    expect(p).toContain('## How it works');
    expect(p).toContain('## How it was verified');
    expect(p).toContain('Map each colour to its own SKU');
    expect(p).toContain('1 file changed');
    expect(p).toContain('+const sku = variant.sku;');
    expect(p).toContain('## What changed');
    expect(p).toContain('## Why');
    expect(p).not.toContain('style guide');
  });

  it("adds the repo's own style when it has one", () => {
    const p = prSummaryPrompt({ ...ctx, style: 'Write in Dutch.' });
    expect(p).toContain('Write in Dutch.');
  });

  it('says so when nothing was said in the sessions', () => {
    expect(prSummaryPrompt({ ...ctx, turns: [] })).toContain('(none recorded)');
  });

  it('keeps the newest turns within the budget, oldest first, each cut', () => {
    const turns = Array.from({ length: 100 }, (_, i) => ({
      who: i % 2 ? ('Agent' as const) : ('Developer' as const),
      text: `turn-${i} ${'x'.repeat(2000)}`,
    }));
    const p = prSummaryPrompt({ ...ctx, turns });
    const section = p.slice(
      p.indexOf('# What was done'),
      p.indexOf('# Commits'),
    );
    expect(section.length).toBeLessThan(TURNS_MAX + 200);
    expect(section).toContain('turn-99');
    expect(section).not.toContain('turn-0 ');
    expect(section).toMatch(/earlier turns left out/);
    expect(section.indexOf('turn-98')).toBeLessThan(section.indexOf('turn-99'));
    const line = section.split('\n').find((l) => l.includes('turn-99'))!;
    expect(line.length).toBeLessThanOrEqual('Agent: '.length + TURN_CUT);
  });

  it('cuts a long work item', () => {
    const p = prSummaryPrompt({ ...ctx, workItem: 'w'.repeat(50_000) });
    expect(p.split('w'.repeat(100)).length).toBeLessThan(
      WORK_ITEM_MAX / 100 + 2,
    );
    expect(p).toContain('[cut]');
  });

  it('works without a work item file', () => {
    expect(prSummaryPrompt({ ...ctx, workItem: null })).toContain(
      `# Work item\n${ctx.heading}\n\n# What was done`,
    );
  });

  it('stays within the prompt budget, cutting the diff first', () => {
    const p = prSummaryPrompt({
      ...ctx,
      diff: 'd'.repeat(500_000),
      log: 'l'.repeat(100_000),
      workItem: 'w'.repeat(100_000),
      turns: Array.from({ length: 200 }, () => ({
        who: 'Developer' as const,
        text: 'r'.repeat(800),
      })),
    });
    expect(p.length).toBeLessThanOrEqual(PR_PROMPT_MAX);
    expect(p).toContain('[cut]');
    expect(p).toContain(ctx.heading);
    expect(p).toContain('## Why');
  });
});

describe('tidySummary', () => {
  it('drops a fence around the text and a title line', () => {
    expect(
      tidySummary(
        '```markdown\n# Fix the selector\n\n## What changed\n- x\n```',
      ),
    ).toBe('## What changed\n- x');
  });

  it('cuts at a line under the limit', () => {
    const text = tidySummary(
      Array.from({ length: 400 }, (_, i) => `- line ${i}`).join('\n'),
    );
    expect(text.length).toBeLessThanOrEqual(PR_SUMMARY_MAX);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('prSummaryFlags', () => {
  it('runs Claude Code once, printing JSON, without tools that write and without saving the session', () => {
    const f = prSummaryFlags();
    expect(f).toContain('-p');
    expect(f.join(' ')).toContain('--output-format json');
    expect(f).toContain('--no-session-persistence');
    expect(f).toContain('--strict-mcp-config');
    expect(f.join(' ')).toMatch(/--tools Read,Grep,Glob/);
    expect(f.join(' ')).toMatch(/--max-budget-usd \d/);
    // Flags only: the prompt goes through stdin, never the command line.
    expect(f.every((x) => x.length < 40)).toBe(true);
  });

  it('runs the chosen model, Sonnet by default', () => {
    expect(prSummaryFlags().join(' ')).toContain('--model sonnet');
    expect(prSummaryFlags('haiku').join(' ')).toContain('--model haiku');
    expect(prSummaryFlags('haiku').join(' ')).toContain(
      '--max-budget-usd 0.50',
    );
  });
});

describe('the OpenCode writer', () => {
  it('runs once with json events and its own title, prompt on stdin', () => {
    expect(prOpencodeArgs()).toEqual([
      'run',
      '--format',
      'json',
      '--agent',
      AGENT,
      '--title',
      'Shellie PR description',
    ]);
  });

  it('may only read: edit, bash and webfetch are denied', () => {
    const env = prOpencodeEnv('/w', { A: '1' });
    expect(env.A).toBe('1');
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT)).toEqual(
      onlyTools({
        edit: 'deny',
        bash: 'deny',
        webfetch: 'deny',
        task: 'deny',
      }),
    );
    expect(
      rulesIn(prOpencodeEnv('/w', {}, ['.env']).OPENCODE_CONFIG_CONTENT).read,
    ).toMatchObject({ '*': 'allow', '*.env': 'deny', '.env': 'deny' });
  });
});
