import { describe, expect, it } from 'vitest';
import { keeperPrompt } from './prompt';

describe("the keeper's instructions", () => {
  it('say how to hand over a system map line, and still forbid writing frontmatter', () => {
    const text = keeperPrompt({
      job: 'Keep the brain right.',
      prs: [8],
      repos: [],
      out: '/tmp/out',
    } as unknown as Parameters<typeof keeperPrompt>[0]);
    expect(text).toContain('"sends"');
    expect(text).toMatch(/at most 5/);
    expect(text).toContain('Never touch frontmatter');
  });
});
