/**
 * What a relate job (`/relate`) is given beyond a brain job's usual rights: the repositories' folders on this computer,
 * to read and never to write, and in the brain the one file it may write. Its input names the repositories.
 */
import { z } from 'zod';
import type { BrainJob } from '../../../shared/brain';
import { RELATIONS_FILE } from '../../../shared/projectRelations';
import { slashes } from '../../attention/opencodePlugin';
import { rulePaths } from '../../bots/claudeBot';
import { brainOpencodePermission } from '../templates';

/** A repository the pass is told about: its identity, its folder on this computer (null: not here), its role now. */
const InputSchema = z
  .array(
    z.strictObject({
      repository: z.string().min(1),
      folder: z.string().min(1).nullable(),
      role: z.enum(['work', 'reference', 'sample']).nullable(),
    }),
  )
  .min(1);
export type RelateInput = z.infer<typeof InputSchema>;

/** OpenCode's `--command` runs a backtick snippet in its argument and attaches an `@path`: such text is never handed over. */
export const unsafeText = (s: string) => /[`@]/.test(s);

/** The repositories a relate job lists; a throw when its input cannot be read. */
export function relateInput(job: Pick<BrainJob, 'input'>): RelateInput {
  let raw: unknown;
  try {
    raw = JSON.parse(job.input ?? '');
  } catch {
    raw = null;
  }
  const r = InputSchema.safeParse(raw);
  if (
    !r.success ||
    r.data.some(
      (x) =>
        unsafeText(x.repository) || (x.folder !== null && unsafeText(x.folder)),
    )
  )
    throw new Error('The repositories to read could not be read.');
  return r.data;
}

const folders = (input: RelateInput) =>
  input.flatMap((r) => (r.folder ? [r.folder] : []));

/**
 * Claude Code's flags for the folders: each one added as a working folder (`--add-dir`), and every way of writing a
 * file denied there, as its real path and as given.
 */
export function relateClaudeFlags(input: RelateInput): string[] {
  const dirs = folders(input);
  return [
    ...dirs.flatMap((d) => ['--add-dir', d]),
    ...dirs
      .flatMap(rulePaths)
      .flatMap((p) =>
        ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].flatMap((t) => [
          '--disallowedTools',
          `${t}(${p}/**)`,
        ]),
      ),
  ];
}

/**
 * OpenCode's permissions for a relate job: the brain's own, but edits only to `brain/project-relations.json`, and the
 * folders outside the brain readable (`external_directory`) and nothing else outside it. The last matching rule wins,
 * so the deny-all rules come first.
 */
export function relateOpencodePermission(input: RelateInput) {
  const base = brainOpencodePermission();
  const abs = (d: string) => slashes(d).replace(/\/+$/, '');
  return {
    ...base,
    edit: { '*': 'deny' as const, [RELATIONS_FILE]: 'allow' as const },
    external_directory: {
      '*': 'deny' as const,
      ...Object.fromEntries(
        folders(input).flatMap((d) => [
          [abs(d), 'allow' as const],
          [`${abs(d)}/**`, 'allow' as const],
        ]),
      ),
    },
  };
}
