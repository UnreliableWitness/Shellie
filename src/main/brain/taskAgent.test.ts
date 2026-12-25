import { BrainOptionsSchema } from '../../shared/brain';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { brainAgentFile, brainAgentPlugin } from './taskAgent';

const brain = {
  id: 'b1',
  name: 'Acme: "ERP"',
  path: '/brains/acme',
  options: BrainOptionsSchema.parse({}),
};

describe('the brain agent as a Claude Code plugin', () => {
  const dirs: string[] = [];
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-agent-'));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true });
  });

  it('writes front matter Claude Code can read: the name, a read-only toolset and the brain model', () => {
    const text = brainAgentFile(brain);
    const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text)!;
    const data = parse(m[1]) as Record<string, string>;
    expect(data.name).toBe('brain');
    expect(data.tools).toBe('Read, Glob, Grep');
    expect(data.model).toBe('sonnet');
    // A name with a colon and quotes stays one description.
    expect(data.description).toContain("the project's brain (Acme: ERP)");
    expect(m[2]).toContain('the brain in the folder /brains/acme');
  });

  it('writes one plugin folder per brain and returns it', () => {
    const dir = tmp();
    const root = brainAgentPlugin(dir, brain);
    expect(root).toBe(path.join(dir, 'b1'));
    const plugin = JSON.parse(
      fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'),
    ) as { name: string };
    expect(plugin.name).toBe('shellie');
    expect(fs.readFileSync(path.join(root, 'agents', 'brain.md'), 'utf8')).toBe(
      brainAgentFile(brain),
    );
  });

  it('writes the agent again only when the brain changed', () => {
    const dir = tmp();
    const file = path.join(brainAgentPlugin(dir, brain), 'agents', 'brain.md');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(file, old, old);
    brainAgentPlugin(dir, brain);
    expect(fs.statSync(file).mtimeMs).toBe(old.getTime());
    brainAgentPlugin(dir, {
      ...brain,
      options: {
        ...brain.options,
        workModels: { questions: 'claude-code:haiku' },
      },
    });
    expect(fs.readFileSync(file, 'utf8')).toContain('model: haiku');
  });
});
