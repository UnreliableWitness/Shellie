import { ChevronDown12Regular } from '@fluentui/react-icons';
import { useState } from 'react';
import {
  CODEX_ACCESS,
  type CodexAccess,
  codexCommandSays,
  codexRunsWith,
} from '../../shared/codexAccess';
import type { TaskView, TerminalDef } from '../../shared/types';
import { activeHome, activeWorkspaces } from '../../shared/workspaces';
import { api, tryInvoke } from '../api';
import { useStore } from '../store';
import { PopupMenu, usePopup } from './ui';

const WORDS: Record<CodexAccess, { name: string; what: string }> = {
  normal: {
    name: 'Normal',
    what: 'The task’s folders. No network, unless your own Codex settings open it.',
  },
  network: {
    name: '+ Network',
    what: 'Downloads and local servers work too. Secret files stay closed.',
  },
  full: {
    name: 'Full access',
    what: 'Everything you can do on this computer, such as starting Chromium. Codex can read secret files.',
  },
};

/**
 * What Codex may do in this task, while one of its Codex tabs is in front. Changing it starts those tabs again on
 * their conversation, so it asks first when Codex is busy.
 */
export function CodexAccessButton({
  task,
  tab,
}: {
  task: TaskView;
  /** The Codex tab in front. */
  tab: TerminalDef;
}) {
  const notify = useStore((s) => s.notify);
  const go = useStore((s) => s.go);
  const workspace =
    activeWorkspaces(task).find((w) => w.id === tab.workspaceId) ??
    activeHome(task);
  const repo = useStore((s) => s.repos.find((r) => r.id === workspace.repoId));
  const codexTabs = task.terminals.filter((t) => t.kind === 'codex');
  const busy = useStore((s) =>
    codexTabs.some(
      (t) =>
        s.working.includes(t.id) || s.attention[t.id]?.reason === 'blocked',
    ),
  );
  const { anchor, setAnchor, open, setOpen, close } = usePopup();
  const [asking, setAsking] = useState<CodexAccess | null>(null);
  const [switching, setSwitching] = useState(false);

  const own = repo?.agentCommands?.codex;
  const says = codexCommandSays(own);
  const access = task.codexAccess ?? 'normal';
  // A Codex that runs since before the command changed still has what it was started with.
  const runs = tab.codexRuns ?? codexRunsWith(access, own);
  const isFull = runs === 'full';
  const now = runs === 'own' ? 'your own command' : WORDS[runs].name;

  const done = () => {
    close();
    setAsking(null);
    anchor?.focus();
  };
  const set = async (next: CodexAccess) => {
    done();
    setSwitching(true);
    await tryInvoke(
      () => api().invoke('tasks:setCodexAccess', task.id, next),
      notify,
    );
    setSwitching(false);
  };
  const choose = (next: CodexAccess) => {
    if (next === access && next === runs) return done();
    if (busy) return setAsking(next);
    void set(next);
  };

  return (
    <>
      <button
        ref={setAnchor}
        type="button"
        className={`btn btn-subtle btn-sm codex-access${isFull ? ' is-full' : ''}`}
        title="What Codex may do in this task"
        aria-haspopup="menu"
        aria-expanded={open}
        // Not `disabled`: that would drop the keyboard's focus.
        aria-disabled={switching}
        onClick={() => {
          if (switching) return;
          setAsking(null);
          setOpen(!open);
        }}
      >
        {`Codex: ${now}`}
        <ChevronDown12Regular aria-hidden="true" />
      </button>
      {/* A key per step: each puts the focus on its own first item. */}
      <PopupMenu
        key={asking ? 'ask' : 'choose'}
        label="What Codex may do in this task"
        anchor={anchor}
        open={open}
        onClose={close}
      >
        <div className="codex-access-menu">
          {says && repo ? (
            <>
              <p className="codex-access-note small">
                {`The Codex command of ${repo.name} says what Codex may do:`}
                <code className="mono">{own}</code>
                {runs !== codexRunsWith(access, own) &&
                  'This tab started before that, and keeps what it had until it starts again.'}
              </p>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  close();
                  go({
                    kind: 'settings',
                    section: 'repo-agents-commands',
                    repoId: repo.id,
                  });
                }}
              >
                Change the command
              </button>
            </>
          ) : asking ? (
            <>
              <p className="codex-access-note small">
                Codex is busy, or waits for your answer. Changing this stops
                what it is doing now; the conversation stays.
              </p>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={done}
              >
                Not now
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => void set(asking)}
              >
                {`Stop it and change to ${WORDS[asking].name}`}
              </button>
            </>
          ) : (
            <>
              {CODEX_ACCESS.map((a) => (
                <button
                  key={a}
                  type="button"
                  role="menuitemradio"
                  aria-checked={a === runs}
                  className="menu-item"
                  onClick={() => choose(a)}
                >
                  <span>{WORDS[a].name}</span>
                  <span className="small muted">{WORDS[a].what}</span>
                </button>
              ))}
              <p className="codex-access-note small muted">
                {codexTabs.length > 1
                  ? 'For this task only. Its Codex tabs restart; Codex may ask which conversation to go on with.'
                  : 'For this task only. Codex restarts and goes on with this conversation.'}
              </p>
            </>
          )}
        </div>
      </PopupMenu>
    </>
  );
}
