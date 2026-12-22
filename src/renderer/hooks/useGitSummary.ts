import { useEffect, useState } from 'react';
import type { GitSummary } from '../../shared/types';
import { api } from '../api';

const POLL_MS = 5000;

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export function useGitSummary(
  taskId: string,
  worktreeMissing: boolean,
  enabled = true,
  workspaceId?: string,
): GitSummary | null {
  const [git, setGit] = useState<GitSummary | null>(null);

  useEffect(() => {
    if (!enabled) return;
    // A missing worktree has no git state; polling it would only count a failed git call every 5 s (#332).
    if (worktreeMissing) {
      setGit(null);
      return;
    }
    let live = true;
    let asking = 0;
    const refresh = () => {
      asking++;
      return api()
        .invoke('tasks:gitSummary', taskId, workspaceId)
        .then((g) => {
          // The same answer as before keeps its object: the task page is not drawn again for it.
          if (live) setGit((had) => (sameJson(had, g) ? had : g));
        })
        .catch(() => {
          if (live) setGit(null);
        })
        .finally(() => {
          asking--;
        });
    };
    void refresh();
    // Like the other polls, only while the window has focus; a return to it refreshes at once.
    const timer = setInterval(() => {
      // A slow git is waited for, not asked again beside itself.
      if (document.hasFocus() && asking === 0) void refresh();
    }, POLL_MS);
    window.addEventListener('focus', refresh);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [taskId, worktreeMissing, enabled, workspaceId]);

  return git;
}
