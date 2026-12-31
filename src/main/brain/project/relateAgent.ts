/**
 * What a relate job (`/relate`) may do: read the brain and the repositories' folders on this computer, nothing else.
 * It writes nothing: it answers with its suggestions as JSON, and Shellie writes the file. Its input names the
 * repositories.
 */
import { z } from 'zod';
import type { BrainJob } from '../../../shared/brain';
import { slashes } from '../../attention/opencodePlugin';
import { rulePaths } from '../../agents/claudeOutput';
import { askOpencodePermission } from '../ask';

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

/** The only tools a relate run has on Claude Code: it reads and nothing else. Shellie writes its file. */
export const RELATE_TOOLS = 'Read,Glob,Grep';

/**
 * Files in a repository the pass never reads: settings that hold secrets, keys, and git's own folder (a remote URL may
 * carry a token). As gitignore-style patterns under the folder.
 */
export const SECRET_PATHS = [
  '.git/**',
  '**/.git/**',
  '**/.env',
  '**/.env.*',
  '**/*.pem',
  '**/*.key',
  '**/*.pfx',
  '**/*.p12',
  '**/id_rsa*',
  '**/id_ed25519*',
  '**/.npmrc',
  '**/.netrc',
  '**/.pypirc',
  '**/.git-credentials',
  '**/*credentials*',
  '**/*secret*',
  '**/appsettings.*.json',
  '**/local.settings.json',
];

/** Claude Code's flags for the folders: each one added as a working folder (`--add-dir`) to read. */
export function relateClaudeFlags(input: RelateInput): string[] {
  return folders(input).flatMap((d) => ['--add-dir', d]);
}

/**
 * Claude Code's settings for a relate run: the files that may hold secrets denied (`Read` rules, as given and as its
 * real path). There are no writing tools to deny. A settings file, not one flag per rule: 18 rules for each path form
 * of each folder made about 16,000 characters for 4 repositories, past what Windows passes through a `.cmd` shim.
 */
export function relateClaudeSettings(input: RelateInput): {
  permissions: { deny: string[] };
} {
  return {
    permissions: {
      deny: folders(input)
        .flatMap(rulePaths)
        .flatMap((p) => SECRET_PATHS.map((g) => `Read(${p}/${g})`)),
    },
  };
}

/**
 * OpenCode's permissions for a relate run: a question's (nothing edited, no command, no web, no subagent, every rule
 * pattern the configs name denied by name: `askOpencodePermission`), reading the files that may hold secrets denied, and
 * outside the brain only the folders (`external_directory`). The last matching rule wins, so the broad rule comes first.
 */
export function relateOpencodePermission(
  input: RelateInput,
  own: Parameters<typeof askOpencodePermission>[0] = { edit: [], bash: [] },
) {
  const abs = (d: string) => slashes(d).replace(/\/+$/, '');
  return {
    ...askOpencodePermission(own),
    read: <Record<string, 'allow' | 'deny'>>{
      '*': 'allow',
      ...Object.fromEntries(
        [
          ...SECRET_PATHS,
          ...folders(input).flatMap((d) =>
            SECRET_PATHS.map((g) => `${abs(d)}/${g}`),
          ),
        ].map((g) => [g, 'deny' as const]),
      ),
    },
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
