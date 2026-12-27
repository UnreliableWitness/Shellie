import { describe, expect, it } from 'vitest';
import { isRuleFile } from './ruleFiles';

describe('isRuleFile', () => {
  it.each([
    '.apm/instructions/tests.md',
    '.apm/skills/deploy/SKILL.md',
    '.claude/rules/tests.md',
    '.claude/skills/x/SKILL.md',
    '.github/instructions/tests.instructions.md',
    '.github/copilot-instructions.md',
    'CLAUDE.md',
    'AGENTS.md',
  ])('is one: %s', (file) => {
    expect(isRuleFile(file)).toBe(true);
  });

  it.each([
    '.apm/hooks/a.md',
    '.apm/skills/x/hooks/a.md',
    '.apm/x.json',
    'docs/AGENTS.md',
    '.claude/settings.json',
    '.claude/notes.md',
    'src/.apm/a.md',
    '.github/pull_request_template.md',
  ])('is none: %s', (file) => {
    expect(isRuleFile(file)).toBe(false);
  });
});
