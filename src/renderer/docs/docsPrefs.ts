import { asRecord } from '../../shared/guards';
import { readJson, readText, writeStored } from '../localStorage';
import { readFlag, writeFlag } from '../uiPrefs';

export type DocView = 'rendered' | 'source';
type DocState = { path: string | null; view: DocView; scroll: number };

export function readDocState(taskId: string): DocState {
  const v = asRecord(readJson(`shellie.docs.${taskId}`));
  return {
    path: typeof v?.path === 'string' ? v.path : null,
    view: v?.view === 'source' ? 'source' : 'rendered',
    scroll: typeof v?.scroll === 'number' && v.scroll >= 0 ? v.scroll : 0,
  };
}
export const writeDocState = (taskId: string, state: DocState): void =>
  writeStored(`shellie.docs.${taskId}`, JSON.stringify(state));

export const readListCollapsed = (): boolean =>
  readFlag('shellie.docs.listCollapsed');
export const writeListCollapsed = (v: boolean): void =>
  writeFlag('shellie.docs.listCollapsed', v);

export const readSendTarget = (taskId: string): string | null =>
  readText(`shellie.docs.sendTo.${taskId}`);
export const writeSendTarget = (taskId: string, id: string): void =>
  writeStored(`shellie.docs.sendTo.${taskId}`, id);

/** The file list shows the task's session docs (default) or every doc in the worktree. */
export type DocsMode = 'session' | 'all';
export const readDocsMode = (taskId: string): DocsMode =>
  readText(`shellie.docs.mode.${taskId}`) === 'all' ? 'all' : 'session';
export const writeDocsMode = (taskId: string, mode: DocsMode): void =>
  writeStored(`shellie.docs.mode.${taskId}`, mode);
