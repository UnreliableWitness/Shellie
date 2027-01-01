import { useEffect, useId, useRef, useState } from 'react';
import type { RepositoryChoice } from '../../../shared/addProject';
import { errorMessage } from '../../../shared/errors';
import type { Channels, GithubAuth } from '../../../shared/ipc';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { useStore } from '../../store';
import { BusyBar } from '../brain/BusyBar';
import { GithubBoardField } from '../connect/GithubBoardField';
import { LinkedText } from '../connect/LinkedText';
import { AddSteps } from './AddSteps';

/** A repository as one sign-in reaches it. */
export type Picked = {
  auth: GithubAuth;
  /** Null for a sign-in GitHub has not named yet. */
  login: string | null;
  choice: RepositoryChoice;
};
type Here = Channels['addProject:state']['result'];
type Boards = Channels['github:connect:boards']['result'];
type Added = Channels['addProject:add']['result'];

/** The repository that was picked: its name, the choices that are folded, Add project and what follows it. */
export function AddRepository({
  ways,
  onChange,
  onOpen,
}: {
  /** The sign-ins that reach it, the best first. */
  ways: Picked[];
  onChange: () => void;
  onOpen: (connectionId: string) => void;
}) {
  const [way, setWay] = useState(0);
  const { auth, login, choice } = ways[way];
  const id = useId();
  const connections = useStore((s) => s.connections);
  const repos = useStore((s) => s.repos);
  const setConnections = useStore((s) => s.setConnections);
  const [here, setHere] = useState<Here | null>(null);
  const [title, setTitle] = useState(choice.name);
  const [more, setMore] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const [boards, setBoards] = useState<Boards | null>(null);
  const [boardsFailed, setBoardsFailed] = useState(false);
  const [board, setBoard] = useState<number | null>(null);
  const [move, setMove] = useState(true);
  const [assign, setAssign] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  /** From the press on, before React draws the button off: a second click adds nothing. */
  const pressed = useRef(false);

  useEffect(() => {
    let live = true;
    api()
      .invoke('addProject:state', choice.owner, choice.name)
      .then((h) => live && setHere(h))
      // Not known: the add looks for itself and says what is wrong.
      .catch(() => live && setHere({ projectId: null, here: null }));
    return () => {
      live = false;
    };
  }, [choice.owner, choice.name]);

  useEffect(() => {
    if (!more) return;
    let live = true;
    api()
      .invoke('github:connect:boards', auth, choice.owner)
      .then((b) => live && setBoards(b))
      .catch((e: unknown) => {
        if (!live) return;
        setBoardsFailed(true);
        setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [more, auth, choice.owner]);

  const chosen = boards?.boards.find((b) => b.number === board) ?? null;

  const add = async () => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await api().invoke('addProject:add', {
        auth,
        owner: choice.owner,
        title: title.trim(),
        repositories: [
          {
            name: choice.name,
            role: 'work',
            folder: here?.here ? null : folder,
          },
        ],
        board: chosen,
        workItemOnStart: {
          moveToInProgress: move && chosen !== null,
          assignToMe: assign,
          stateOverrides: {},
        },
      });
      const list = await api()
        .invoke('connections:list')
        .catch(() => [...connections, r.connection]);
      setConnections(list);
      setAdded(r);
    } catch (e) {
      pressed.current = false;
      const secret = 'pat' in auth ? auth.pat : null;
      const said = errorMessage(e);
      setError(secret ? said.split(secret).join('***') : said);
    } finally {
      setBusy(false);
    }
  };

  const chooseFolder = async () => {
    try {
      const f = await api().invoke('repos:pickFolder');
      if (f) setFolder(f);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const inProject = (projectId: string | null): Connection | undefined =>
    projectId ? connections.find((c) => c.id === projectId) : undefined;
  const own = added ? undefined : inProject(here?.projectId ?? null);
  const other = added
    ? undefined
    : inProject(
        repos.find((r) => r.id === here?.here?.repoId)?.connectionId ?? null,
      );
  const taken = own ?? other;

  return (
    <>
      <div className="add-project-picked">
        <span className="repo-choice-name">{choice.name}</span>
        <span className="muted small">
          github.com/{choice.owner}/{choice.name}
        </span>
        {!added && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={onChange}
          >
            Change
          </button>
        )}
      </div>
      {!choice.issues && (
        <p className="muted">
          Issues are off for this repository on GitHub, so there are no work
          items yet.
        </p>
      )}
      {added ? (
        <AddSteps
          connection={added.connection}
          choice={choice}
          repository={added.repositories[0].state}
          onOpen={() => onOpen(added.connection.id)}
        />
      ) : taken ? (
        <div>
          <p>
            {own
              ? `${choice.name} is a project already.`
              : `${choice.name} is in the project ${taken.project} already.`}
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onOpen(taken.id)}
          >
            Open {taken.project}
          </button>
        </div>
      ) : (
        <form
          className="add-project-form"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          {here?.here && (
            <p>
              It is on this computer already, in {here.here.folder}. Shellie
              uses it there and downloads nothing.
            </p>
          )}
          <label htmlFor={`${id}-name`}>Name</label>
          <input
            id={`${id}-name`}
            className="field"
            value={title}
            disabled={busy}
            onChange={(e) => setTitle(e.target.value)}
          />
          {ways.length > 1 ? (
            <>
              <label htmlFor={`${id}-account`}>Account</label>
              <select
                id={`${id}-account`}
                className="field"
                value={way}
                disabled={busy}
                onChange={(e) => {
                  setWay(Number(e.target.value));
                  setBoards(null);
                  setBoard(null);
                }}
              >
                {ways.map((w, i) => (
                  <option key={i} value={i}>
                    {w.login ?? 'The account you just signed in with'}
                  </option>
                ))}
              </select>
            </>
          ) : (
            login && (
              <p className="muted small">Signed in to GitHub as {login}.</p>
            )
          )}
          {!choice.mayPush && (
            <p className="connect-warn">
              This account may read {choice.name}, but not push to it. Tasks
              cannot hand in their work.
            </p>
          )}
          <details
            onToggle={(e) => e.currentTarget.open && setMore(true)}
            className="add-project-choices"
          >
            <summary>More choices</summary>
            <div className="connect-form">
              <GithubBoardField
                owner={choice.owner}
                boards={boards}
                failed={boardsFailed}
                value={board}
                chosen={chosen}
                onChange={setBoard}
              />
              {!here?.here && (
                <>
                  <span className="muted">Folder</span>
                  <div className="add-project-folder">
                    <span className={folder ? 'mono small grow' : 'grow'}>
                      {folder ?? 'Shellie downloads it'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() =>
                        folder ? setFolder(null) : void chooseFolder()
                      }
                    >
                      {folder
                        ? 'Download it instead'
                        : 'Use a folder I already have…'}
                    </button>
                  </div>
                </>
              )}
              <span className="muted">On task start</span>
              <div className="connect-checks">
                {chosen && (
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={move}
                      onChange={(e) => setMove(e.target.checked)}
                    />
                    <span>Move the issue to In Progress on the board</span>
                  </label>
                )}
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={assign}
                    onChange={(e) => setAssign(e.target.checked)}
                  />
                  <span>Assign it to me</span>
                </label>
              </div>
            </div>
          </details>
          {error && (
            <p className="connect-error" role="alert">
              <LinkedText text={error} />
            </p>
          )}
          {busy && <BusyBar text="Adding the project…" />}
          <div className="actions actions-start">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || here === null || !title.trim()}
            >
              Add project
            </button>
          </div>
        </form>
      )}
    </>
  );
}
