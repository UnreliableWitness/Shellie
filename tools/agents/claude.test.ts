import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  agentEnv,
  claudeArgs,
  parseClaudeResult,
  systemPrompt,
} from './claude.mjs';
import { TRIAGE_ALLOWED_TOOLS } from './triage.mjs';

// shape captured from Claude Code 2.1.310 (`claude -p --output-format json --json-schema ...`), trimmed
const success = JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: false,
  api_error_status: null,
  num_turns: 2,
  result: '{"decision":"ask"}',
  structured_output: { decision: 'ask', questions: ['Which repo?'] },
  usage: {
    input_tokens: 2,
    cache_creation_input_tokens: 76373,
    cache_read_input_tokens: 10,
    output_tokens: 278,
  },
});

describe('agentEnv', () => {
  it('refuses to run when an API key is set (subscription only)', () => {
    expect(() =>
      agentEnv({ ANTHROPIC_API_KEY: 'sk-x', CLAUDE_CODE_OAUTH_TOKEN: 't' }),
    ).toThrow(/subscription only/);
  });
  it('removes GitHub and Actions tokens and keeps the subscription token', () => {
    const env = agentEnv({
      CLAUDE_CODE_OAUTH_TOKEN: 't',
      GH_TOKEN: 'g',
      GITHUB_TOKEN: 'g',
      GH_ENTERPRISE_TOKEN: 'g',
      AGENTS_GH_TOKEN: 'g',
      ACTIONS_RUNTIME_TOKEN: 'a',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'a',
      PATH: '/bin',
    });
    expect(env).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: 't', PATH: '/bin' });
  });
});

describe('claudeArgs', () => {
  it('builds a print-mode call with the limits and never --bare', () => {
    const args = claudeArgs({
      model: 'claude-sonnet-5-5',
      maxTurns: 30,
      tools: ['Read', 'Grep'],
      allowedTools: ['Read', 'Grep'],
      schema: '{"type":"object"}',
      systemPromptFile: '.claude/skills/sdlc-triage/SKILL.md',
    });
    expect(args).not.toContain('--bare');
    expect(args.join(' ')).toContain('--max-turns 30');
    expect(args.join(' ')).toContain('--model claude-sonnet-5-5');
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--restricted');
    expect(args[args.indexOf('--json-schema') + 1]).toBe('{"type":"object"}');
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Grep');
  });
});

describe('parseClaudeResult', () => {
  it('reads the structured output and the tokens', () => {
    expect(parseClaudeResult(success)).toEqual({
      ok: true,
      output: { decision: 'ask', questions: ['Which repo?'] },
      tokens: 76663,
      limited: false,
    });
  });
  it('flags a usage limit by status or by text', () => {
    const r = parseClaudeResult(
      JSON.stringify({
        is_error: true,
        api_error_status: 429,
        result: 'Too many requests',
      }),
    );
    expect(r).toMatchObject({ ok: false, limited: true });
    const t = parseClaudeResult(
      JSON.stringify({
        is_error: true,
        result: 'Claude AI usage limit reached|1792998000',
      }),
    );
    expect(t.limited).toBe(true);
  });
  it('is not ok for other errors, missing output or broken JSON', () => {
    expect(
      parseClaudeResult(JSON.stringify({ is_error: true, result: 'boom' })),
    ).toMatchObject({ ok: false, limited: false, error: 'boom' });
    expect(
      parseClaudeResult(JSON.stringify({ is_error: false, result: 'text' })).ok,
    ).toBe(false);
    expect(parseClaudeResult('not json')).toMatchObject({
      ok: false,
      limited: false,
    });
  });
});

describe('triage tools', () => {
  it('allows only read-only git commands that cannot start a program', () => {
    expect(
      TRIAGE_ALLOWED_TOOLS.some((t: string) => t.includes('git grep')),
    ).toBe(false);
    expect(TRIAGE_ALLOWED_TOOLS).toContain('Grep');
  });
});

describe('systemPrompt', () => {
  it('hands over CLAUDE.md and the learned rules, which --restricted leaves out, behind the skill', () => {
    const root = mkdtempSync(join(tmpdir(), 'prompt-'));
    expect(systemPrompt('SKILL', root)).toBe('SKILL');
    writeFileSync(join(root, 'CLAUDE.md'), 'Conventions.');
    mkdirSync(join(root, '.claude/rules'), { recursive: true });
    writeFileSync(join(root, '.claude/rules/learned.md'), 'Learned.');
    const text = systemPrompt('SKILL', root);
    const at = ['SKILL', 'Conventions.', 'Learned.'].map((t) =>
      text.indexOf(t),
    );
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at[0]).toBe(0);
  });
});
