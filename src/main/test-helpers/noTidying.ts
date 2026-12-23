import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * A repository that git leaves as it is after a push or a fetch. Else git tidies it in the background, and a clone of
 * the folder at that moment fails: "failed to copy file … No such file or directory".
 */
export async function noTidying(repo: string): Promise<void> {
  for (const [key, value] of [
    ['receive.autogc', 'false'],
    ['maintenance.auto', 'false'],
    ['gc.auto', '0'],
  ])
    await run('git', ['-C', repo, 'config', key, value]);
}
