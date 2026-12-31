import { describe, expect, it } from 'vitest';
import {
  AGENT_IDS,
  AGENT_PICK_ORDER,
  AGENTS,
  isBriefedKind,
  codexOff,
  whyNoCodex,
  whyNoOpencode,
} from './agents';
import { AGENT_TOOLS, perTool, TOOL_NAME } from './agentTools';
import { onlyAgent, setupTabsFrom } from './terminals';
import { setupTabLabels } from './setupSummary';

const at = (version: string | null) =>
  whyNoOpencode({ found: true, version, path: '/bin/opencode' });

describe('whether the OpenCode of this computer can build', () => {
  it('goes by its version, number by number', () => {
    for (const v of ['1.17.20', '1.17.20+a1', '1.19.3', '2.0.0', '1.18.0-beta'])
      expect(at(v), v).toBeNull();
    for (const v of ['1.17.19', '1.17.20-beta.1', '1.16.2', '1.4.17', '0.99.0'])
      expect(at(v), v).toBe(
        `Building needs OpenCode 1.17.20 or later, and this computer has ${v}.`,
      );
    expect(at(null)).toContain('cannot tell which version');
    expect(at('nonsense')).toContain('this computer has nonsense');
  });

  it('says so when it is not there, or not known', () => {
    const none = { found: false, version: null, path: null };
    expect(whyNoOpencode(null)).toContain('still looking');
    expect(whyNoOpencode(none)).toBe('OpenCode is not on this computer.');
    expect(whyNoOpencode({ ...none, timedOut: true })).toContain(
      'could not find out',
    );
  });
});

describe('whether the Codex of this computer can work by itself', () => {
  it('goes by its version, and says when it is not there', () => {
    const codex = (version: string | null) =>
      whyNoCodex({ found: true, version, path: '/bin/codex' });
    expect(codex('0.180.0')).toBeNull();
    expect(codex('0.181.2')).toBeNull();
    expect(codex('0.179.9')).toBe(
      'This needs Codex 0.180.0 or later, and this computer has 0.179.9.',
    );
    expect(codex(null)).toContain('cannot tell which version');
    expect(whyNoCodex(null)).toBe('Shellie is still looking for Codex.');
    expect(whyNoCodex({ found: false, version: null, path: null })).toBe(
      'Codex is not on this computer.',
    );
  });
});

describe('why Codex is off, in a few words', () => {
  it('is said of an older one and of none, not of one nobody could look at', () => {
    const none = { found: false, version: null, path: null };
    const old = { found: true, version: '0.179.0', path: '/bin/codex' };
    expect(codexOff(old)).toBe('Needs Codex 0.180.0 or later');
    expect(codexOff(none)).toBe('not on this computer');
    expect(codexOff({ ...old, version: '0.180.0' })).toBeNull();
    expect(codexOff(null)).toBeNull();
    expect(codexOff({ ...none, timedOut: true })).toBeNull();
  });
});

describe('the agents’ cards', () => {
  it('has one card for every tool that is counted, and one place in the pick order', () => {
    expect(AGENT_IDS.map((id) => AGENTS[id].tool)).toEqual([...AGENT_TOOLS]);
    expect([...AGENT_PICK_ORDER].sort()).toEqual([...AGENT_IDS].sort());
    expect(new Set(AGENT_IDS.map((id) => AGENTS[id].setupFlag)).size).toBe(
      AGENT_IDS.length,
    );
  });

  // These names are in tasks and records on people's computers.
  it('keeps the names that are stored', () => {
    expect(AGENT_IDS).toEqual(['claude', 'copilot', 'opencode', 'codex']);
    expect(perTool((t) => t)).toEqual({
      'claude-code': 'claude-code',
      'copilot-cli': 'copilot-cli',
      opencode: 'opencode',
      codex: 'codex',
    });
    expect(setupTabsFrom(onlyAgent('copilot', true))).toEqual({
      startClaude: false,
      openCopilot: true,
      openOpencode: false,
      openCodex: false,
      openShell: true,
    });
  });

  it('gives each choice its own tab, in order, with the shell last', () => {
    const all = {
      claude: true,
      copilot: true,
      opencode: true,
      codex: true,
      shell: true,
    };
    expect(setupTabLabels(setupTabsFrom(all), 'zsh')).toEqual([
      'Claude Code',
      'Copilot CLI',
      'OpenCode',
      'Codex',
      'zsh',
    ]);
    expect(TOOL_NAME['copilot-cli']).toBe('Copilot CLI');
  });

  it('knows which tabs start with the work item and the brain', () => {
    expect(
      ['claude', 'copilot', 'opencode', 'shell', 'run'].filter(isBriefedKind),
    ).toEqual(['claude', 'opencode']);
  });
});
