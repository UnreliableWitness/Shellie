import { Add12Regular, ChevronDown12Regular } from '@fluentui/react-icons';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  type ProjectRepository,
  useReason,
} from '../../shared/proposedRepository';
import type { TaskView } from '../../shared/types';
import {
  activeWorkspaces,
  HOME_ID,
  repoColor,
  type WorkspaceView,
} from '../../shared/workspaces';
import { useLatest } from '../hooks/useLatest';
import { api, tryInvoke } from '../api';
import { useGitSummary } from '../hooks/useGitSummary';
import { useContributeCommands } from '../commands/registry';
import type { Command } from '../commands/types';
import { useStore } from '../store';
import { RepoMark } from './RepoMark';

/** A button that opens a small menu under itself; fixed-positioned because the task row clips overflow. */
function PopMenu({
  label,
  trigger,
  className,
  disabled = false,
  busy = null,
  onOpen,
  itemsKey,
  children,
}: {
  label: string;
  trigger: ReactNode;
  className?: string;
  disabled?: boolean;
  /** What it is doing now, shown and named in place of the label while it works. */
  busy?: string | null;
  onOpen?: () => void;
  /** Changes when items arrive after the menu opened, so the first one gets the focus then. */
  itemsKey?: unknown;
  children: (close: () => void) => ReactNode;
}) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const open = at !== null;
  useEffect(() => {
    if (!open) return;
    menu.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
      ?.focus();
  }, [open, itemsKey]);
  useEffect(() => {
    if (!at) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t))
        setAt(null);
    };
    const onResize = () => setAt(null);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onResize);
    };
  }, [at]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label={busy ?? label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-busy={busy ? true : undefined}
        disabled={disabled}
        onClick={() => {
          if (at) return setAt(null);
          const r = button.current?.getBoundingClientRect();
          if (r) onOpen?.();
          if (r)
            setAt({
              left: Math.max(4, Math.min(r.left, window.innerWidth - 284)),
              top: r.bottom + 2,
            });
        }}
      >
        {trigger}
      </button>
      {at && (
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          className="menu terminal-menu"
          style={{ left: at.left, top: at.top }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setAt(null);
              button.current?.focus();
            }
          }}
        >
          {children(() => setAt(null))}
        </div>
      )}
    </>
  );
}

function Item({
  onClick,
  disabled = false,
  note,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  /** A second line under the title: why it is off. */
  note?: string | null;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="menu-item"
      disabled={disabled}
      onClick={onClick}
    >
      <span className="menu-title">{children}</span>
      {note && <span className="menu-desc">{note}</span>}
    </button>
  );
}

const UP = String.fromCharCode(0x2191);
const DOWN = String.fromCharCode(0x2193);
const BULLET = String.fromCharCode(0x2022);
const ELLIPSIS = String.fromCharCode(0x2026);

/** "↑ahead ↓behind •changes" of one repo's worktree, polled while the repos menu is open. */
function RepoGit({ task, w }: { task: TaskView; w: WorkspaceView }) {
  const git = useGitSummary(task.id, task.worktreeMissing, true, w.id);
  if (!git) return null;
  return (
    <span className="mono small muted ws-chip-git">
      {`${UP}${git.ahead} ${DOWN}${git.behind} ${BULLET}${git.files.length}`}
    </span>
  );
}

/** One "3 repos" chip for a task with more than one; its menu has each repo's git state and actions. A single-repo task shows nothing. */
export function WorkspaceChips({ task }: { task: TaskView }) {
  const notify = useStore((s) => s.notify);
  const repos = useStore((s) => s.repos);
  const setTab = useStore((s) => s.setTab);
  const workspaces = activeWorkspaces(task);
  if (workspaces.length < 2) return null;
  const ready = task.status === 'ready';
  const nameOf = (w: WorkspaceView) =>
    repos.find((r) => r.id === w.repoId)?.name ?? w.branch;
  return (
    <PopMenu
      label="Repos of this task"
      className="btn btn-sm chip ws-chip"
      trigger={
        <>
          <span className="ws-chip-marks">
            {workspaces.map((w) => (
              <RepoMark key={w.id} color={repoColor(task, w.id)} />
            ))}
          </span>
          {`${workspaces.length} repos`}
          <ChevronDown12Regular aria-hidden="true" />
        </>
      }
    >
      {(close) =>
        workspaces.map((w) => {
          const name = nameOf(w);
          return (
            <div
              key={w.id}
              role="group"
              aria-label={name}
              className="ws-menu-repo"
            >
              <div className="ws-menu-head">
                <RepoMark color={repoColor(task, w.id)} />
                <span className="ws-menu-name">{name}</span>
                <RepoGit task={task} w={w} />
              </div>
              <Item
                onClick={() => {
                  close();
                  void tryInvoke(async () => {
                    const created = await api().invoke(
                      'terminals:open',
                      task.id,
                      { kind: 'shell', label: 'shell', workspaceId: w.id },
                    );
                    setTab(task.id, created.id);
                  }, notify);
                }}
              >
                New shell here
              </Item>
              <Item
                onClick={() => {
                  close();
                  void tryInvoke(
                    () => api().invoke('tasks:openInEditor', task.id, w.id),
                    notify,
                  );
                }}
              >
                Open in editor
              </Item>
              <Item
                onClick={() => {
                  close();
                  void tryInvoke(
                    () => api().invoke('editor:showFolder', task.id, w.id),
                    notify,
                  );
                }}
              >
                Open folder
              </Item>
              {w.id !== HOME_ID && ready && (
                <Item
                  onClick={() => {
                    close();
                    void tryInvoke(
                      () =>
                        api().invoke('tasks:removeWorkspace', task.id, w.id),
                      notify,
                    );
                  }}
                >
                  Remove from task
                </Item>
              )}
            </div>
          );
        })
      }
    </PopMenu>
  );
}

/**
 * "Use another repository" on a task-folder task: the project's repositories not in the task, reference and sample
 * ones (and ones not on this computer) shown but off with their reason. A use fetches, makes the worktree and runs
 * setup, so the button stays busy until it is done. Absent on a task made before task folders.
 */
export function UseRepositoryMenu({ task }: { task: TaskView }) {
  const notify = useStore((s) => s.notify);
  // Null while it reads; 'failed' when the project's repositories could not be read.
  const [rows, setRows] = useState<ProjectRepository[] | 'failed' | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  if (!task.taskFolder || task.status !== 'ready') return null;
  const load = () => {
    setRows(null);
    void tryInvoke(
      () => api().invoke('tasks:projectRepositories', task.id),
      notify,
    ).then((list) => setRows(list ? list.filter((r) => !r.inTask) : 'failed'));
  };
  const use = async (r: ProjectRepository) => {
    setAdding(r.name);
    const done = await tryInvoke(
      () => api().invoke('tasks:useRepository', task.id, r.repoId),
      notify,
    );
    setAdding(null);
    if (done)
      notify(
        'info',
        done.already
          ? `${r.name} was already in this task.`
          : `${r.name} is in this task.`,
      );
  };
  return (
    <PopMenu
      label="Use another repository"
      className="btn btn-sm chip ws-chip"
      disabled={adding !== null}
      busy={adding ? `Adding ${adding}${ELLIPSIS}` : null}
      onOpen={load}
      itemsKey={rows}
      trigger={
        adding ? (
          `Adding ${adding}${ELLIPSIS}`
        ) : (
          <>
            <Add12Regular aria-hidden="true" />
            Repository
          </>
        )
      }
    >
      {(close) =>
        rows === null ? (
          <div className="menu-note muted small">{`Reading the project${ELLIPSIS}`}</div>
        ) : rows === 'failed' ? (
          <div className="menu-note muted small">
            Could not read the project&apos;s repositories.
          </div>
        ) : rows.length === 0 ? (
          <div className="menu-note muted small">
            No other repositories in this project.
          </div>
        ) : (
          rows.map((r) => {
            const why = useReason(r);
            return (
              <Item
                key={r.repoId}
                disabled={why !== null}
                note={why}
                onClick={() => {
                  close();
                  void use(r);
                }}
              >
                {r.name}
              </Item>
            );
          })
        )
      }
    </PopMenu>
  );
}

/** Offers two commands for the task's repos (the task menu and the palette list them): look for other repos, or join a worktree by hand. Renders nothing. */
export function WorkspaceCommands({
  task,
  offers,
}: {
  task: TaskView;
  /** Whether its items are also offered as commands: only for the task on screen. */
  offers: boolean;
}) {
  const notify = useStore((s) => s.notify);
  const scan = async () => {
    const added = await tryInvoke(
      () => api().invoke('tasks:scanWorkspaces', task.id),
      notify,
    );
    // Main announces each repo it adds; only the empty result needs a word here.
    if (added && added.length === 0)
      notify('info', 'No other repos found for this task');
  };
  const add = async () => {
    const folder = await tryInvoke(
      () => api().invoke('repos:pickFolder'),
      notify,
    );
    if (!folder) return;
    await tryInvoke(
      () => api().invoke('tasks:addWorkspace', task.id, folder),
      notify,
    );
  };
  const latest = useLatest({ scan, add });
  const commands = useMemo<Command[]>(
    () =>
      !offers
        ? []
        : [
            {
              id: 'task.scan',
              title: 'Scan for other repos',
              group: 'task',
              run: () => void latest.current.scan(),
            },
            {
              id: 'task.addWorktree',
              title: 'Add a worktree',
              group: 'task',
              run: () => void latest.current.add(),
            },
          ],
    [offers],
  );
  useContributeCommands('task.menu', commands);
  return null;
}
