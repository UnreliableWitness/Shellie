import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  parseProjectLink,
  type BlockedOwner,
  type RepositoryChoice,
} from '../../../shared/addProject';
import { repoJoinLink } from '../../../shared/brainShare';
import { errorMessage } from '../../../shared/errors';
import type { Channels, GithubAuth } from '../../../shared/ipc';
import type { RepositoryRole } from '../../../shared/projectPages';
import { andList, plural, sameName } from '../../../shared/text';
import type { Connection } from '../../../shared/types';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import { api } from '../../api';
import { useBrains } from '../../hooks/useBrains';
import { useStore } from '../../store';
import { BusyBar } from '../brain/BusyBar';
import { GithubBoardField } from '../connect/GithubBoardField';
import { LinkedText } from '../connect/LinkedText';
import { useGithubForm } from '../connect/useGithubForm';
import { EmptyMap, ProjectMap } from '../projectMap/ProjectMap';
import { AccountTrouble } from './AccountTrouble';
import { Blocked, BlockedLines } from './Blocked';
import { ChoiceList, ChoiceSkeleton, type RowState } from './ChoiceList';
import {
  groupsOf,
  identityOf,
  joinedAs,
  keyOf,
  projectMadeWith,
  roleNote,
  teamsWith,
  waysToAll,
  type Group,
  type Pick,
  type Reached,
  type Way,
} from './choice';
import { SetUpPage } from './SetUpPage';
import { SignInPage } from './SignInPage';
import { joinOf, TeamHasIt } from './TeamHasIt';
import { useAccounts } from './useAccounts';
import { useProjectHere } from './useProjectHere';
import { useSlow } from './useSlow';
import { useTeamProjects, type Owner } from './useTeamProjects';

/** A link is taken once the typing pauses: half an address is no answer. */
const PAUSE_MS = 300;
const TITLE = 'Which repositories are part of the project?';
const SUB = 'One is fine. They are all equal: there is no main one.';

type Wanted = { owner: string; name: string };
type Boards = Channels['github:connect:boards']['result'];
type View =
  | { kind: 'list' }
  | { kind: 'team'; r: Reached }
  | {
      kind: 'blocked';
      blocked: Omit<BlockedOwner, 'owner'> & { owner: string | null };
      wanted?: Wanted;
    }
  | { kind: 'unreached'; wanted: Wanted; why: string | null };

/**
 * Which repositories a project starts with, all of one owner: ticked in the lists of what the sign-ins reach, or by a
 * pasted link. It tells when the team has one of them in a project already, before anything is made. Everything chosen
 * stays while the person signs in, asks an approval or looks at the team's project.
 */
export function ChooseRepositories({
  to,
  link: first = '',
  onAdded,
  onBack,
}: {
  /** The project they are added to; absent: they begin a new one, or go to one picked here. */
  to?: Connection;
  /** A repository's address to start with. */
  link?: string;
  /** They are in the project: a new one, or `to`. */
  onAdded: (project: Connection) => void;
  onBack: () => void;
}) {
  const id = useId();
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const connections = useStore((s) => s.connections);
  const local = useBrains();
  const setConnections = useStore((s) => s.setConnections);
  const from = useStore((s) =>
    s.screen.kind === 'add-project' ? s.screen.from : undefined,
  );
  const { accounts, read, reload, signedIn } = useAccounts();
  // Main holds one sign-in: this one and a Fix sign-in in the list close each other.
  const [signing, setSigning] = useGithubForm('add-project');
  const [view, setView] = useState<View>({ kind: 'list' });
  const [text, setText] = useState(first);
  const [finding, setFinding] = useState<Wanted | null>(null);
  const [extra, setExtra] = useState<Reached[]>([]);
  const [picks, setPicks] = useState<Pick[]>([]);
  /** What main said of a ticked one: the project here that has it. */
  const [inProject, setInProject] = useState<Record<string, string>>({});
  const [title, setTitle] = useState<string | null>(null);
  const [into, setInto] = useState('');
  /** Only this computer gets them: the project's brain does not. */
  const [alone, setAlone] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Add project was pressed before it was known whether the team has one of them. */
  const [waits, setWaits] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** From the press on, before React draws the button off: a second press adds nothing. */
  const pressed = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const only = to?.github?.owner;
  const groups = useMemo(() => {
    const all = groupsOf(accounts ?? [], extra);
    if (!only) return all;
    return all
      .filter((g) => sameName(g.owner, only))
      .map((g) => ({ ...g, rows: g.rows.filter((r) => !r.choice.brain) }));
  }, [accounts, extra, only]);
  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);

  // Owners with a brain in sight, and the one chosen from: those can have the project already.
  const chosenOwner = picks[0]?.choice.owner;
  const owners = useMemo(
    () =>
      // For a project that is there, the team's others do not matter.
      (only ? [] : groups).flatMap((g): Owner[] => {
        const r =
          g.rows.find((x) => x.choice.brain) ??
          (g.owner === chosenOwner ||
          extra.some((x) => x.choice.owner === g.owner)
            ? g.rows[0]
            : undefined);
        return r
          ? [
              {
                owner: r.choice.owner,
                kind: r.choice.ownerKind,
                auth: r.ways[0].auth,
              },
            ]
          : [];
      }),
    [groups, chosenOwner, extra, only],
  );
  const team = useTeamProjects(owners);

  const openProject = useCallback(
    (c: Connection) => {
      useStore.getState().setConnectionId(c.id);
      go({ kind: 'project' });
    },
    [go],
  );
  const join = (choice: RepositoryChoice) =>
    go(
      joinOf(
        repoJoinLink(choice.address.replace(/\.git$/, '')),
        from,
        useStore.getState().screen,
      ),
    );

  const projectOf = (r: Reached): Connection | undefined =>
    projectMadeWith(connections, r.choice) ??
    connections.find((c) => c.id === inProject[r.key] || c.id === joined(r));
  /** The project here of a brain of the team, for the brain's own row and for the repositories it works on. */
  const joined = (r: Reached): string | null =>
    r.choice.brain
      ? joinedAs(local, remoteIdentity(r.choice.address))
      : (teamsWith(team.of(r.choice.owner), r.choice)
          .work.map((b) => joinedAs(local, identityOf(b.joinLink)))
          .find((id) => id !== null) ?? null);
  const teamsOf = (r: Pick | Reached) =>
    teamsWith(team.of(r.choice.owner), r.choice);

  const tick = (r: Reached, alone = false) => {
    setError(null);
    setSaid(null);
    setPicks((all) =>
      all.some((p) => p.key === r.key)
        ? all.map((p) =>
            p.key === r.key ? { ...p, alone: p.alone || alone } : p,
          )
        : [
            ...all,
            {
              key: r.key,
              choice: r.choice,
              role: 'work',
              folder: null,
              here: null,
              alone,
            },
          ],
    );
    api()
      .invoke('addProject:states', r.choice.owner, [r.choice.name])
      // Not known: the add looks for itself and says what is wrong.
      .then(([one]) => one ?? { projectId: null, here: null })
      .catch(() => ({ projectId: null, here: null }))
      .then((here) => {
        if (!live.current) return;
        const { projectId } = here;
        if (projectId) {
          setInProject((all) => ({ ...all, [r.key]: projectId }));
          setPicks((all) => all.filter((p) => p.key !== r.key));
        } else
          setPicks((all) =>
            all.map((p) => (p.key === r.key ? { ...p, here } : p)),
          );
      });
  };
  const change = (key: string, over: Partial<Pick>) =>
    setPicks((all) => all.map((p) => (p.key === key ? { ...p, ...over } : p)));

  // A link's repository: as soon as its owner's projects are known, the team's comes first.
  const [pasted, setPasted] = useState<string | null>(null);
  useEffect(() => {
    if (!pasted || team.looking) return;
    setPasted(null);
    const r = rows.find((x) => x.key === pasted);
    if (r && !busy && view.kind === 'list' && teamsOf(r).work.length > 0) {
      setPicks((all) => all.filter((p) => p.key !== pasted));
      setView({ kind: 'team', r });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pasted, team.looking, rows]);

  const take = (choice: RepositoryChoice, ways: Way[]) => {
    if (choice.brain) return join(choice);
    const r = { key: keyOf(choice), choice, ways };
    setText('');
    if (to && only && !sameName(only, choice.owner)) {
      setView({ kind: 'list' });
      setSaid(
        `${choice.name} is of ${choice.owner}. The repositories of ${to.project} are all of ${only}.`,
      );
      return;
    }
    setExtra((all) => [r, ...all.filter((x) => x.key !== r.key)]);
    setView({ kind: 'list' });
    const mine = projectMadeWith(connections, choice);
    if (mine) return;
    const owner = picks[0]?.choice.owner;
    if (owner && !sameName(owner, choice.owner)) {
      setSaid(
        `${choice.name} is of ${choice.owner}. A project’s repositories have one owner, so untick the others first.`,
      );
      return;
    }
    tick(r);
    setPasted(r.key);
  };

  const latest = useRef(0);
  /** Asks every sign-in for the repository. A public one answers all of them. */
  const find = async (
    w: Wanted,
    using: readonly { auth: GithubAuth; login: string | null }[],
  ): Promise<boolean> => {
    const n = ++latest.current;
    setFinding(w);
    let why: string | null = null;
    let blocked: BlockedOwner | null = null;
    const ways: Way[] = [];
    const found: RepositoryChoice[] = [];
    await Promise.all(
      using.map(async ({ auth, login }) => {
        try {
          const r = await api().invoke(
            'addProject:find',
            auth,
            w.owner,
            w.name,
          );
          if ('why' in r) {
            blocked ??= r;
            return;
          }
          found.push(r);
          ways.push({ auth, login, mayPush: r.mayPush });
        } catch (e) {
          why ??= errorMessage(e);
        }
      }),
    );
    if (n !== latest.current || !live.current) return false;
    setFinding(null);
    if (found.length > 0) {
      ways.sort((a, b) => Number(b.mayPush) - Number(a.mayPush));
      take(found.find((f) => f.mayPush) ?? found[0], ways);
      return true;
    }
    setView(
      blocked
        ? { kind: 'blocked', blocked, wanted: w }
        : { kind: 'unreached', wanted: w, why },
    );
    return false;
  };

  const link = parseProjectLink(text);
  const wanted =
    link && link !== 'other' && link.kind === 'github' ? link : null;
  const wantedKey = wanted && `${wanted.owner}/${wanted.name}`;
  const known = useRef({ accounts, find });
  known.current = { accounts, find };
  const ready = accounts !== null;
  useEffect(() => {
    latest.current++;
    setFinding(null);
    if (!wantedKey || !ready) return;
    const [owner, name] = wantedKey.split('/');
    const t = setTimeout(
      () =>
        void known.current.find({ owner, name }, known.current.accounts ?? []),
      PAUSE_MS,
    );
    return () => clearTimeout(t);
  }, [wantedKey, ready]);

  const words = link
    ? []
    : text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = groups
    .map((g): Group => ({
      ...g,
      rows: g.rows.filter(
        (r) =>
          picks.some((p) => p.key === r.key) ||
          words.every((w) => r.key.includes(w)),
      ),
    }))
    .filter((g) => g.rows.length > 0);
  const reading = accounts?.some((a) => a.state === 'reading') ?? true;
  const slow = useSlow(reading);

  const ways = waysToAll(
    picks.flatMap((p) => rows.find((r) => r.key === p.key) ?? []),
  );
  const [wayAt, setWayAt] = useState(0);
  const way: Way | undefined = ways[wayAt] ?? ways[0];

  const [moreOpen, setMoreOpen] = useState(false);
  const [boards, setBoards] = useState<Boards | null>(null);
  const [boardsFailed, setBoardsFailed] = useState(false);
  const [board, setBoard] = useState<number | null>(null);
  const [move, setMove] = useState(true);
  const [assign, setAssign] = useState(true);
  const wayKey = way && JSON.stringify(way.auth);
  useEffect(() => {
    setBoards(null);
    setBoardsFailed(false);
    setBoard(null);
    if (!moreOpen || !chosenOwner || !wayKey) return;
    let on = true;
    api()
      .invoke(
        'github:connect:boards',
        JSON.parse(wayKey) as GithubAuth,
        chosenOwner,
      )
      .then((b) => on && setBoards(b))
      .catch((e: unknown) => {
        if (!on) return;
        setBoardsFailed(true);
        setError(errorMessage(e));
      });
    return () => {
      on = false;
    };
  }, [moreOpen, chosenOwner, wayKey]);
  const chosenBoard = boards?.boards.find((b) => b.number === board) ?? null;

  const name = title ?? picks[0]?.choice.name ?? '';
  const homes = chosenOwner
    ? connections.filter(
        (c) => c.github && sameName(c.github.owner, chosenOwner),
      )
    : [];
  const home = to ?? homes.find((c) => c.id === into);
  const nothingToChange =
    !home && picks.length > 0 && picks.every((p) => p.role !== 'work');
  const mayAdd =
    picks.length > 0 &&
    picks.every((p) => p.here !== null) &&
    !nothingToChange &&
    !busy &&
    !waits &&
    way !== undefined &&
    (home !== undefined || name.trim() !== '');

  const add = async (looked = false) => {
    if (pressed.current || !way) return;
    // The team's project comes before a second one: its answer is waited for.
    if (!home && !looked && team.waits(picks[0].choice.owner))
      return setWaits(true);
    setWaits(false);
    const theirs = home
      ? undefined
      : picks.find((p) => !p.alone && teamsOf(p).work.length > 0);
    const r = theirs && rows.find((x) => x.key === theirs.key);
    if (r) return setView({ kind: 'team', r });
    pressed.current = true;
    setBusy(true);
    setError(null);
    const repositories = picks.map((p) => ({
      name: p.choice.name,
      role: p.role,
      folder: p.here?.here ? null : p.folder,
    }));
    try {
      if (home) {
        const { note } = await api().invoke('addProject:into', {
          connectionId: home.id,
          auth: way.auth,
          repositories,
          everyone: !alone,
        });
        if (note) notify('warn', note);
        if (to) onAdded(to);
        else openProject(home);
        return;
      }
      const r = await api().invoke('addProject:add', {
        auth: way.auth,
        owner: picks[0].choice.owner,
        title: name.trim(),
        repositories,
        board: chosenBoard,
        workItemOnStart: {
          moveToInProgress: move && chosenBoard !== null,
          assignToMe: assign,
          stateOverrides: {},
        },
      });
      const list = await api()
        .invoke('connections:list')
        .catch(() => [...connections, r.connection]);
      setConnections(list);
      onAdded(r.connection);
    } catch (e) {
      pressed.current = false;
      const secret = 'pat' in way.auth ? way.auth.pat : null;
      const why = errorMessage(e);
      setError(secret ? why.split(secret).join('***') : why);
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const addNow = useRef(add);
  addNow.current = add;
  const answered = waits && (!chosenOwner || home || !team.waits(chosenOwner));
  useEffect(() => {
    if (!answered) return;
    setWaits(false);
    if (chosenOwner && !home) void addNow.current();
  }, [answered, chosenOwner, home]);
  const longWait = useSlow(waits);

  const map = to ? (
    <IntoMap to={to} picks={picks} />
  ) : picks.length > 0 ? (
    <ProjectMap
      name={(home?.project ?? name.trim()) || 'Your project'}
      repositories={picks.map((p) => ({
        name: p.choice.name,
        note: roleNote(p.role),
        role: p.role,
        here: false,
      }))}
      room={picks.length === 1}
    />
  ) : (
    <EmptyMap />
  );
  const toList = () => {
    setSigning(false);
    setText('');
    setView({ kind: 'list' });
  };

  if (view.kind === 'team')
    return (
      <TeamHasIt
        name={view.r.choice.name}
        brains={teamsOf(view.r).work}
        onAlone={() => {
          tick(view.r, true);
          setView({ kind: 'list' });
        }}
        onBack={() => setView({ kind: 'list' })}
      />
    );
  const signIn = (auth: GithubAuth) => {
    setSigning(false);
    signedIn(auth);
    if (view.kind !== 'unreached') return;
    setView({ kind: 'list' });
    void find(view.wanted, [{ auth, login: null }]);
  };
  if (view.kind === 'unreached') {
    const { owner, name: repo } = view.wanted;
    return (
      <SignInPage
        title={`Sign in to open ${owner}/${repo}`}
        sub={
          accounts?.length
            ? 'No sign-in here can open it. Use an account that can.'
            : 'The link leads there. Only people with access can open it.'
        }
        error={accounts?.length ? view.why : null}
        owner={owner}
        map={<EmptyMap />}
        onSignedIn={signIn}
        onBack={toList}
      />
    );
  }
  if (view.kind === 'blocked') {
    const { blocked, wanted: w } = view;
    const own = accounts?.find((a) =>
      a.repositories.some((r) => a.login && sameName(r.owner, a.login)),
    );
    return (
      <Blocked
        blocked={blocked}
        onCheck={async () => {
          const all = accounts ?? [];
          const answers = await Promise.all(all.map((a) => read(a)));
          if (w) return find(w, all);
          const solved =
            blocked.owner !== null &&
            answers.some((a) => a !== null) &&
            !answers.some((a) =>
              a?.some((b) => sameName(b.owner, blocked.owner!)),
            );
          if (solved || blocked.owner === null) toList();
          return solved;
        }}
        onOwn={
          own &&
          (() => {
            setView({ kind: 'list' });
            setText(`${own.login}/`);
          })
        }
        onBack={toList}
      />
    );
  }
  // While it is being added main lets go of the sign-in: that is no reason to ask for one.
  if (signing || (accounts !== null && accounts.length === 0 && !busy))
    return (
      <SignInPage
        error={error}
        map={map}
        onSignedIn={signIn}
        onBack={signing && accounts?.length ? toList : onBack}
      />
    );

  const stateOf = (r: Reached): RowState => {
    const picked = picks.length > 0;
    const project = projectOf(r);
    return {
      project,
      already: to !== undefined && project?.id === to.id,
      teams: teamsOf(r).work,
      off:
        picked && !sameName(r.choice.owner, chosenOwner!)
          ? 'A project’s repositories have one owner.'
          : picked &&
              !ways.some((w) =>
                r.ways.some(
                  (x) => JSON.stringify(x.auth) === JSON.stringify(w.auth),
                ),
              )
            ? 'Another of your accounts reaches this one.'
            : undefined,
    };
  };
  const empty = !reading && !link && shown.length === 0;
  const readOnly = picks.flatMap((p) =>
    teamsOf(p).read.map(
      (b) =>
        `Your team’s project ${b.project} also reads ${p.choice.name}. That changes nothing here.`,
    ),
  );
  const logins = (accounts ?? []).flatMap((a) => a.login ?? []);
  const blockedOwners = (accounts ?? []).flatMap((a) => a.blocked);
  const another = (
    <button type="button" className="link" onClick={() => setSigning(true)}>
      {empty ? 'Sign in with another account' : 'sign in with another account'}
    </button>
  );
  const approve = (label: string) => (
    <button
      type="button"
      className="link"
      onClick={() =>
        setView({
          kind: 'blocked',
          blocked: { owner: null, why: 'approval', url: null },
        })
      }
    >
      {label}
    </button>
  );
  const downloads = picks.filter((p) => !p.here?.here && !p.folder);
  const used = picks.flatMap((p) => {
    const folder = p.here?.here?.folder ?? p.folder;
    return folder ? [{ name: p.choice.name, folder }] : [];
  });

  return (
    <SetUpPage
      title={to ? `Add to ${to.project}` : TITLE}
      sub={to ? 'Tick a repository, or paste its link.' : SUB}
      at={to ? undefined : 0}
      map={map}
      actions={
        <>
          <button
            type="submit"
            form={`${id}-form`}
            className="btn btn-primary"
            disabled={!mayAdd}
          >
            {home ? `Add to ${home.project}` : 'Add project'}
          </button>
          {waits && longWait && (
            <button
              type="button"
              className="btn"
              onClick={() => void add(true)}
            >
              Add it without looking
            </button>
          )}
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={onBack}
          >
            Back
          </button>
          {waits && (
            <span role="status" className="muted">
              Looking if your team has this already…
            </span>
          )}
        </>
      }
    >
      {team.failed && (
        <section role="status" className="card set-up-box set-up-ask">
          <div className="set-up-note">
            <span>
              <strong>
                Shellie could not check if your team has this already
              </strong>
              <br />
              <span className="muted">
                GitHub did not answer. You can go on, and still join your team
                later.
              </span>
            </span>
            <button type="button" className="btn" onClick={team.again}>
              Try again
            </button>
          </div>
        </section>
      )}
      <div className="set-up-field">
        <label htmlFor={`${id}-search`}>Search, or paste a link</label>
        <input
          id={`${id}-search`}
          className="field"
          type="text"
          placeholder="orders, or github.com/acme/orders"
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the one thing to do on this page
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSaid(null);
          }}
        />
      </div>
      {link === 'other' && (
        <p className="connect-warn">
          Shellie works with GitHub and Azure DevOps only.
        </p>
      )}
      {link && link !== 'other' && link.kind === 'azure-devops' && (
        <div className="set-up-buttons">
          <span>This is on Azure DevOps.</span>
          <button
            type="button"
            className="btn"
            onClick={() =>
              go({
                kind: 'connect',
                from: from ?? 'settings',
                provider: 'azure-devops',
                organizationUrl: link.organizationUrl,
              })
            }
          >
            Go on with {link.organizationUrl.split('/').pop()}
          </button>
        </div>
      )}
      {finding && (
        <BusyBar text={`Looking for ${finding.owner}/${finding.name}…`} />
      )}
      {said && (
        <p role="status" className="connect-warn">
          {said}
        </p>
      )}
      {(accounts ?? [])
        .filter((a) => a.state === 'failed')
        .map((a) => (
          <AccountTrouble
            key={a.key}
            account={a}
            onAgain={() => void read(a)}
            onFixed={(words) => {
              notify('info', words);
              void reload();
            }}
          />
        ))}
      {reading && (
        <div role="status">
          {slow
            ? 'GitHub is slow to answer. You can paste a repository’s link instead.'
            : 'Reading your repositories…'}
        </div>
      )}
      {reading && rows.length === 0 && <ChoiceSkeleton />}
      <ChoiceList
        groups={shown}
        picks={picks}
        stateOf={stateOf}
        onTick={(r, on) =>
          on ? tick(r) : setPicks((all) => all.filter((p) => p.key !== r.key))
        }
        onRole={(key, role: RepositoryRole) => change(key, { role })}
        onOpen={openProject}
        onTeams={(r) => setView({ kind: 'team', r })}
        onJoin={(r) => join(r.choice)}
      />
      <BlockedLines
        blocked={blockedOwners}
        onOpen={(b) => setView({ kind: 'blocked', blocked: b })}
      />
      {empty && (
        <section className="card set-up-box">
          <div>
            <h2>
              {words.length > 0
                ? `Nothing here is called “${text.trim()}”`
                : 'There are no repositories here yet'}
            </h2>
            {logins.length > 0 && (
              <p className="muted">
                Signed in as {andList(logins)}, who sees{' '}
                {rows.length === 1
                  ? '1 repository'
                  : `${rows.length} repositories`}
                {rows.length > 0 &&
                  ` of ${andList(groups.slice(0, 4).map((g) => g.owner))}`}
                .
              </p>
            )}
          </div>
          <dl>
            <div>
              <dt>Is it of an organization that is not in this list?</dt>
              <dd>
                Some organizations approve an app first.{' '}
                {approve('See how to ask')}
              </dd>
            </div>
            <div>
              <dt>Do you have its link?</dt>
              <dd>Paste it in the box above.</dd>
            </div>
            <div>
              <dt>Is it of another account?</dt>
              <dd>{another}</dd>
            </div>
          </dl>
        </section>
      )}
      {!empty && !reading && (
        <p className="muted">
          {accounts?.some((a) => a.more) &&
            'These are the 1000 last used. Paste a link for another. '}
          Repository missing? Your organization may have to{' '}
          {approve('approve Shellie first')}, or you can {another}.
        </p>
      )}
      {to && (
        <p>
          <button
            type="button"
            className="link"
            onClick={() => {
              const { screen } = useStore.getState();
              go({
                kind: 'add-repo',
                from: 'settings',
                connectionId: to.id,
                returnTo: (screen.kind === 'add-project' &&
                  screen.returnTo) || { kind: 'project' },
              });
            }}
          >
            Use a folder I already have
          </button>
        </p>
      )}
      <form
        id={`${id}-form`}
        className="choice-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (mayAdd) void add();
        }}
      >
        {picks.length > 0 && (
          <>
            {!to && homes.length > 0 && (
              <div className="set-up-field">
                <label htmlFor={`${id}-into`}>
                  Is this part of a project you have?
                </label>
                <select
                  id={`${id}-into`}
                  className="field"
                  value={home ? into : ''}
                  disabled={busy}
                  onChange={(e) => setInto(e.target.value)}
                >
                  <option value="">No, it is a new project</option>
                  {homes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.project}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {!home && (
              <div className="set-up-field">
                <label htmlFor={`${id}-name`}>Project name</label>
                <input
                  id={`${id}-name`}
                  className="field"
                  value={name}
                  disabled={busy}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
            )}
            {way && !way.mayPush && (
              <p className="connect-warn">
                {way.login ?? 'This account'} may read{' '}
                {andList(picks.map((p) => p.choice.name))}, but not push to all
                of it. Such a task cannot hand in its work.
              </p>
            )}
            {picks.every((p) => !p.choice.issues) && (
              <p className="muted">
                Issues are off for{' '}
                {picks.length === 1 ? 'this repository' : 'these repositories'}{' '}
                on GitHub, so there are none to start from yet.
              </p>
            )}
            <details
              className="choice-more"
              onToggle={(e) => setMoreOpen(e.currentTarget.open)}
            >
              <summary>More choices</summary>
              <div className="connect-form">
                {ways.length > 1 && (
                  <>
                    <label htmlFor={`${id}-way`} className="muted">
                      Account
                    </label>
                    <select
                      id={`${id}-way`}
                      className="field"
                      value={wayAt}
                      disabled={busy}
                      onChange={(e) => setWayAt(Number(e.target.value))}
                    >
                      {ways.map((w, i) => (
                        <option key={i} value={i}>
                          {w.login ?? 'The account you just signed in with'}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {!home && (
                  <GithubBoardField
                    owner={picks[0].choice.owner}
                    boards={boards}
                    failed={boardsFailed}
                    value={board}
                    chosen={chosenBoard}
                    onChange={setBoard}
                  />
                )}
                {picks
                  .filter((p) => !p.here?.here)
                  .map((p) => (
                    <FolderChoice
                      key={p.key}
                      pick={p}
                      several={picks.length > 1}
                      disabled={busy}
                      onChange={(folder) => change(p.key, { folder })}
                      onError={setError}
                    />
                  ))}
                {home && (
                  <>
                    <span className="muted">Who gets it</span>
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={alone}
                        disabled={busy}
                        onChange={(e) => setAlone(e.target.checked)}
                      />
                      <span>Only on this computer</span>
                    </label>
                  </>
                )}
                {!home && (
                  <>
                    <span className="muted">On task start</span>
                    <div className="connect-checks">
                      {chosenBoard && (
                        <label className="checkbox">
                          <input
                            type="checkbox"
                            checked={move}
                            onChange={(e) => setMove(e.target.checked)}
                          />
                          <span>
                            Move the issue to In Progress on the board
                          </span>
                        </label>
                      )}
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={assign}
                          onChange={(e) => setAssign(e.target.checked)}
                        />
                        <span>Assign the issue to me</span>
                      </label>
                    </div>
                  </>
                )}
              </div>
            </details>
            {readOnly.map((t) => (
              <p key={t} className="muted">
                {t}
              </p>
            ))}
            {nothingToChange && (
              <p className="connect-warn">
                Choose at least one repository whose code you change.
              </p>
            )}
            {used.map((u) => (
              <p key={u.name} className="muted">
                {u.name} is used where it is, in {u.folder}.
              </p>
            ))}
            <p className="muted">
              {downloads.length > 0 &&
                `Shellie downloads ${plural(downloads.length, 'repository', 'repositories')} to a folder of its own. `}
              {home && alone
                ? `The brain of ${home.project} does not get it, so nobody else sees it.`
                : home
                  ? `It goes into the brain of ${home.project}, so who shares that brain gets it too.`
                  : 'Nothing changes on GitHub, and only you see this project.'}
            </p>
          </>
        )}
        {error && (
          <p className="connect-error" role="alert">
            <LinkedText text={error} />
          </p>
        )}
        {busy && (
          <BusyBar
            text={home ? `Adding to ${home.project}…` : 'Adding the project…'}
          />
        )}
      </form>
    </SetUpPage>
  );
}

/** The project that is there, with what is chosen for it. */
function IntoMap({ to, picks }: { to: Connection; picks: Pick[] }) {
  const began = useProjectHere(to);
  const repos = useStore((s) => s.repos);
  const there = [
    ...began.map((r) => ({
      name: r.name,
      role: r.role,
      note: roleNote(r.role),
      here: !r.known || r.repoId !== null,
    })),
    ...repos
      .filter(
        (r) =>
          r.connectionId === to.id &&
          !began.some((b) => b.repoId === r.id || sameName(b.name, r.name)),
      )
      .map((r) => ({
        name: r.name,
        role: 'work' as const,
        note: 'here',
        here: true,
      })),
  ];
  return (
    <ProjectMap
      name={to.project}
      repositories={[
        ...there,
        ...picks.map((p) => ({
          name: p.choice.name,
          role: p.role,
          note: 'new',
          here: false,
        })),
      ]}
      room={picks.length === 0}
    />
  );
}

/** Where a repository comes from: downloaded, or a folder the person has. */
function FolderChoice({
  pick: p,
  several,
  disabled,
  onChange,
  onError,
}: {
  pick: Pick;
  several: boolean;
  disabled: boolean;
  onChange: (folder: string | null) => void;
  onError: (why: string) => void;
}) {
  const choose = async () => {
    try {
      const f = await api().invoke('repos:pickFolder');
      if (f) onChange(f);
    } catch (e) {
      onError(errorMessage(e));
    }
  };
  return (
    <>
      <span className="muted">
        {several ? `Folder of ${p.choice.name}` : 'Folder'}
      </span>
      <div className="add-project-folder">
        <span className={p.folder ? 'mono small grow' : 'grow'}>
          {p.folder ?? 'Shellie downloads it'}
        </span>
        <button
          type="button"
          className="btn btn-sm"
          disabled={disabled}
          onClick={() => (p.folder ? onChange(null) : void choose())}
        >
          {p.folder ? 'Download it instead' : 'Use a folder I already have…'}
        </button>
      </div>
    </>
  );
}
