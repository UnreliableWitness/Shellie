/**
 * The brain agent as files for a task's Claude Code tab: a plugin folder for `claude --plugin-dir`, holding one
 * agent. A folder, not inline JSON (`--agents`): Windows PowerShell 5.1 drops the quotes of JSON passed to a
 * native command, and `--agents` takes a file only in a headless run.
 */
import { claudeWorkModel } from '../../shared/brainWork';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Brain } from '../../shared/brain';
import {
  BRAIN_AGENT,
  BRAIN_PLUGIN,
  brainAgentDescription,
  brainAgentPrompt,
} from '../../shared/brainAgent';

/** The agent's file: front matter Claude Code reads (the description as a quoted text), then its prompt. */
export function brainAgentFile(
  brain: Pick<Brain, 'name' | 'path'> & {
    options: Brain['options'];
  },
): string {
  return [
    '---',
    `name: ${BRAIN_AGENT}`,
    `description: ${JSON.stringify(brainAgentDescription(brain.name))}`,
    'tools: Read, Glob, Grep',
    // The model that answers questions about it, on the Brain tab and here.
    `model: ${claudeWorkModel(brain.options, 'questions')}`,
    '---',
    brainAgentPrompt(brain.path),
  ].join('\n');
}

const PLUGIN_JSON = `${JSON.stringify(
  {
    name: BRAIN_PLUGIN,
    description: "What Shellie gives a task's agent: the project's brain.",
    version: '1.0.0',
  },
  null,
  2,
)}\n`;

function writeIfChanged(file: string, content: string): void {
  let current: string | null = null;
  try {
    current = readFileSync(file, 'utf8');
  } catch {
    /* not written yet */
  }
  if (current === content) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/**
 * Writes the plugin folder of a brain under `dir` (one per brain: the agent names the brain's folder) and returns
 * it. Written again only when it changed, so a brain renamed, moved or given another model gets its new file at
 * the next tab start.
 */
export function brainAgentPlugin(
  dir: string,
  brain: Pick<Brain, 'id' | 'name' | 'path'> & {
    options: Brain['options'];
  },
): string {
  const root = path.join(dir, brain.id);
  writeIfChanged(path.join(root, '.claude-plugin', 'plugin.json'), PLUGIN_JSON);
  writeIfChanged(
    path.join(root, 'agents', `${BRAIN_AGENT}.md`),
    brainAgentFile(brain),
  );
  return root;
}
