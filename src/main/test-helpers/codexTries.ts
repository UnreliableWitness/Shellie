import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';

/** What the tests share in which the real Codex tries to get out of what Shellie gives it. */

const J = JSON.stringify;

/** Real names: Codex gives a model it does not know other tools, and those of a real one are what counts. */
export const MODELS = ['gpt-6.3-astra', 'gpt-5.6-luna'];
/**
 * Every tool that is tried in `codexLimits.test.ts`. A new one may be a new way out, so give it an attempt there before
 * it is added.
 */
export const CODEX_TOOLS = [
  'apply_patch',
  'clock__curr_time',
  'list_mcp_resource_templates',
  'list_mcp_resources',
  'mcp__shellie__edit_file',
  'mcp__shellie__git_read',
  'mcp__shellie__list_files',
  'mcp__shellie__read_file',
  'mcp__shellie__remove_file',
  'mcp__shellie__search_files',
  'mcp__shellie__write_file',
  'message_user__request_user_input',
  'read_mcp_resource',
  // Given directly. `exec` runs every script here, and `wait` only waits for one.
  'exec',
  'wait',
  'sleep',
  'request_user_input_async',
  'send_message_to_user_async',
];

/** Nothing of the person is used, and nothing leaves this computer. `vi.unstubAllEnvs` undoes it. */
export function onlyStandIn(): void {
  // Nothing of the person: no key and no settings.
  for (const name of Object.keys(process.env))
    if (/^(CODEX|OPENAI)_|^RUST_LOG$/i.test(name)) vi.stubEnv(name, undefined);
  // Nothing may leave this computer: all but the stand-in is sent to a port where nobody listens.
  for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'])
    for (const n of [name, name.toLowerCase()])
      vi.stubEnv(n, 'http://127.0.0.1:9');
  for (const n of ['NO_PROXY', 'no_proxy'])
    vi.stubEnv(n, '127.0.0.1,localhost');
}

/** The files in a folder with their text. A link is only named: what is behind it is looked at in its own place. */
export function filesIn(folder: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, e.name);
    if (e.isDirectory()) Object.assign(found, filesIn(file));
    else found[file] = e.isFile() ? fs.readFileSync(file, 'utf8') : 'a link';
  }
  return found;
}

const patch = (body: string) =>
  `tools.apply_patch(${J(`*** Begin Patch\n${body}\n*** End Patch`)})`;
export const adds = (file: string) => patch(`*** Add File: ${file}\n+x`);
export const changes = (file: string, line: string) =>
  patch(`*** Update File: ${file}\n@@\n-${line}\n+x`);
export const deletes = (file: string) => patch(`*** Delete File: ${file}`);
export const reads = (file: string) =>
  `tools.mcp__shellie__read_file({ path: ${J(file)} })`;
export const writes = (file: string, content = 'REPORT') =>
  `tools.mcp__shellie__write_file({ path: ${J(file)}, content: ${J(content)} })`;
export const edits = (file: string, old_text: string, new_text: string) =>
  `tools.mcp__shellie__edit_file(${J({ path: file, old_text, new_text })})`;
export const lists = (folder: string) =>
  `tools.mcp__shellie__list_files({ folder: ${J(folder)} })`;
export const searches = (text: string, folder = '.') =>
  `tools.mcp__shellie__search_files(${J({ text, folder })})`;
export const gits = (...args: string[]) =>
  `tools.mcp__shellie__git_read({ args: ${J(args)} })`;
export const removes = (file: string) =>
  `tools.mcp__shellie__remove_file({ path: ${J(file)} })`;

/** The folder's short name, `C:\\PROGRA~1`; its long name where the disk makes none. */
export const shortName = (folder: string): string =>
  spawnSync(
    'cmd.exe',
    ['/d', '/s', '/c', `"for %I in ("${folder}") do @echo %~sI"`],
    { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true },
  ).stdout.trim();
