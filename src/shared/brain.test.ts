import { describe, expect, it } from 'vitest';
import {
  BRAIN_AGENT_LABELS,
  BrainOptionsSchema,
  BrainSchema,
  BrainsFileSchema,
  agentReady,
  BrainStateSchema,
  BRAIN_JOB_KINDS,
  findingKey,
  TIDY_KINDS,
  tidyReady,
  azureReady,
  ontologyReady,
  askPrompt,
  brainIdOf,
  brainTaskId,
  isOpencodeModel,
  opencodeModelArg,
  opencodeReady,
  isLetter,
  isLongRead,
  SourceTypeSchema,
} from './brain';
import { brainModelPatch, brainModels } from './brainWork';

describe('brain shared types', () => {
  it('knows the ontology from templates v18', () => {
    expect(ontologyReady({ templatesVersion: 17 })).toBe(false);
    expect(ontologyReady({ templatesVersion: 18 })).toBe(true);
  });

  it("'dream' parses as a source type", () => {
    expect(SourceTypeSchema.parse('dream')).toBe('dream');
  });
  it('a long read or a letter is one file name deep, with forward slashes only', () => {
    expect(isLongRead('reads/order-to-invoice.md')).toBe(true);
    expect(isLongRead('reads/letters/2026-11-10-x.md')).toBe(false);
    expect(isLetter('reads/letters/2026-11-10-x.md')).toBe(true);
    // On Windows a backslash is a separator: `..\` would leave the folder.
    expect(isLongRead('reads/..\\wiki\\a.md')).toBe(false);
    expect(isLetter('reads/letters/..\\..\\a.md')).toBe(false);
  });
  it('brainIdOf reads the prefix', () => {
    expect(brainIdOf('brain:abc')).toBe('abc');
    expect(brainIdOf('task-1')).toBeNull();
    expect(brainIdOf(undefined)).toBeNull();
    expect(brainIdOf(brainTaskId('x'))).toBe('x');
  });
  it('BrainSchema fills defaults', () => {
    const b = BrainSchema.parse({
      id: 'b1',
      name: 'Acme',
      connectionId: 'c1',
      project: 'Acme',
      path: '/x',
      createdAt: 't',
    });
    expect(b.options).toEqual({
      contextInTaskMd: true,
      addDirForClaude: true,
      syncAfterRefresh: false,
      weeklyDigest: false,
      writeLongReads: false,
      tidyByItself: true,
      waysByItself: true,
      proposeOntology: true,
      sendToPhone: false,
      dailyTokenCap: 500000,
      openBrainTerminalOnStart: false,
      model: 'sonnet',
      agent: 'claude',
      opencodeModel: null,
    });
    expect(b.wiki).toBeNull();
    expect(b.terminal).toBeNull();
    expect(b.templatesVersion).toBe(0);
  });
  it('BrainOptionsSchema defaults to Claude Code with no OpenCode model', () => {
    const o = BrainOptionsSchema.parse({});
    expect(o.agent).toBe('claude');
    expect(o.opencodeModel).toBeNull();
  });
  it('accepts only a plain provider/model as an OpenCode model', () => {
    for (const m of [
      'opencode/big-pickle',
      'anthropic/claude-sonnet-4.5',
      'ollama/llama3:8b',
      'openrouter/anthropic/claude-sonnet-4.5',
    ])
      expect(isOpencodeModel(m)).toBe(true);
    for (const m of [
      'big-pickle',
      'a/b c',
      'openrouter/x/y z',
      'openrouter/x/"y"',
      'openrouter/x/y&calc',
      'a/b" & calc',
      'a/b|x',
      'a/b%PATH%',
      '/b',
      'a/',
      '-m/x y',
    ])
      expect(isOpencodeModel(m)).toBe(false);
    expect(opencodeModelArg('opencode/big-pickle')).toBe('opencode/big-pickle');
    expect(opencodeModelArg('a/b" & calc')).toBeNull();
    expect(opencodeModelArg(null)).toBeNull();
  });
  it('opencodeReady needs skills version 7', () => {
    expect(opencodeReady({ templatesVersion: 6 })).toBe(false);
    expect(opencodeReady({ templatesVersion: 7 })).toBe(true);
  });
  it('labels the agents', () => {
    expect(BRAIN_AGENT_LABELS).toEqual({
      claude: 'Claude Code',
      opencode: 'OpenCode',
      codex: 'Codex',
    });
  });
  it('BrainStateSchema accepts an empty object', () => {
    expect(BrainStateSchema.parse({}).findings).toEqual([]);
  });
});

describe('askPrompt', () => {
  it('is the /ask command on Claude Code and plain text on OpenCode', () => {
    expect(askPrompt('claude', 'who owns billing?')).toBe(
      '/ask who owns billing?',
    );
    expect(askPrompt('opencode', 'who owns billing?')).toBe(
      'Load the ask skill and answer from this brain, reading only: who owns billing?',
    );
  });
});

describe('findingKey', () => {
  it('tells two findings on one page apart by their detail', () => {
    const a = {
      kind: 'broken-link',
      page: 'wiki/a.md',
      detail: 'x.md does not exist',
    } as const;
    expect(findingKey(a)).toBe(findingKey({ ...a }));
    expect(findingKey(a)).not.toBe(
      findingKey({ ...a, detail: 'y.md does not exist' }),
    );
  });
});

describe('azure', () => {
  it('needs skills v17: older skills fold sources/azure/ into wiki pages', () => {
    expect(azureReady({ templatesVersion: 16 })).toBe(false);
    expect(azureReady({ templatesVersion: 17 })).toBe(true);
  });
});

describe('tidy', () => {
  it('needs skills v11, is on by default, and takes only what a program can name exactly', () => {
    expect(tidyReady({ templatesVersion: 10 })).toBe(false);
    expect(tidyReady({ templatesVersion: 11 })).toBe(true);
    expect(BrainOptionsSchema.parse({}).tidyByItself).toBe(true);
    expect([...TIDY_KINDS].sort()).toEqual([
      'broken-link',
      'frontmatter',
      'stale',
    ]);
    expect(BRAIN_JOB_KINDS).toContain('tidy');
  });
});

describe('a brain from a newer Shellie', () => {
  const stored = {
    id: 'b1',
    name: 'Acme',
    connectionId: 'c1',
    project: 'Acme',
    path: '/x',
    createdAt: 't',
  };
  const tab = { id: 't', label: 'Brain' };
  const newer = () =>
    BrainSchema.parse({
      ...stored,
      options: { agent: 'codex-next', dailyTokenCap: 7 },
    });

  it('keeps a brain whose agent only a newer Shellie knows, and holds its jobs', () => {
    const b = newer();
    expect(b.options).toMatchObject({
      agent: 'claude',
      newerAgent: 'codex-next',
      dailyTokenCap: 7,
    });
    expect(agentReady(b)).toBe(false);
  });

  it('still holds it after a save', () => {
    const saved = JSON.stringify({ brains: [newer()] });
    const [b] = BrainsFileSchema.parse(JSON.parse(saved)).brains;
    expect(b!.options.newerAgent).toBe('codex-next');
    expect(agentReady(b!)).toBe(false);
  });

  it('goes back to that agent once this Shellie knows it', () => {
    const o = BrainOptionsSchema.parse({
      agent: 'claude',
      newerAgent: 'opencode',
    });
    expect(o.agent).toBe('opencode');
    expect(o.newerAgent).toBeUndefined();
  });

  it('goes back to Codex, with its model', () => {
    const o = BrainOptionsSchema.parse({
      agent: 'claude',
      newerAgent: 'codex',
      codexModel: 'gpt-6.3-astra',
    });
    expect(o).toMatchObject({ agent: 'codex', codexModel: 'gpt-6.3-astra' });
    expect(o.newerAgent).toBeUndefined();
    expect(agentReady({ options: o, templatesVersion: 1 })).toBe(true);
  });

  it('has no model for any work meanwhile', () => {
    const o = {
      ...newer().options,
      workModels: { reading: 'claude-code:opus' },
    };
    expect(brainModels(o)).toEqual([null]);
  });

  it('forgets it when a person picks another model', () => {
    const o = newer().options;
    for (const model of ['claude-code:opus', 'zai/glm-5']) {
      const picked = BrainOptionsSchema.parse({
        ...o,
        ...brainModelPatch(o, null, model),
      });
      expect(picked.newerAgent).toBeUndefined();
    }
    // A model for one kind of work does not say what the brain runs on.
    expect(
      brainModelPatch(o, 'reading', 'claude-code:opus'),
    ).not.toHaveProperty('newerAgent');
  });

  it('leaves out a brain terminal of an unknown agent', () => {
    expect(
      BrainSchema.parse({ ...stored, terminal: { ...tab, kind: 'x' } })
        .terminal,
    ).toBeNull();
    expect(
      BrainSchema.parse({ ...stored, terminal: { ...tab, kind: 'claude' } })
        .terminal,
    ).toMatchObject({ kind: 'claude' });
  });
});
