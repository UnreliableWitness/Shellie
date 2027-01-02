/** What Codex may do in a task: its own folders, those and the network, or everything the person can. */
export const CODEX_ACCESS = ['normal', 'network', 'full'] as const;
export type CodexAccess = (typeof CODEX_ACCESS)[number];

const PROFILE = /(^|\s)(-p|--profile)([\s=]|$)/;
/** Options that name what Codex may do. They go over the permissions in the task's file. */
const LEVEL =
  /(^|\s)(-s|--sandbox|--yolo|--full-auto|--dangerously-bypass-approvals-and-sandbox)([\s=]|$)|sandbox_mode|default_permissions/;
/** One that changes the normal level without naming it. The permissions in the file would go over this one. */
const CHANGE = /sandbox_workspace_write/;
const FULL =
  /(^|\s)(--yolo|--dangerously-bypass-approvals-and-sandbox)(\s|$)|danger-full-access/;

/** How a repository's own Codex command says what Codex may do; null when it does not, and the task's access counts. */
export function codexCommandSays(
  own?: string,
): 'level' | 'change' | 'profile' | null {
  if (!own) return null;
  if (PROFILE.test(own)) return 'profile';
  if (LEVEL.test(own)) return 'level';
  return CHANGE.test(own) ? 'change' : null;
}

/** The command lets Codex do everything the person can. */
export const isFullCommand = (own?: string): boolean => FULL.test(own ?? '');

/** What a Codex runs with: an access of ours, or a level of the person's own command that is not full. */
export const CODEX_RUNS = [...CODEX_ACCESS, 'own'] as const;
export type CodexRuns = (typeof CODEX_RUNS)[number];

/** What a Codex that starts now gets. */
export const codexRunsWith = (
  access: CodexAccess | undefined,
  own?: string,
): CodexRuns =>
  isFullCommand(own)
    ? 'full'
    : codexCommandSays(own)
      ? 'own'
      : (access ?? 'normal');
