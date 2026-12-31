import { useState } from 'react';
import type { Connection } from '../../../../shared/types';
import { errorMessage } from '../../../../shared/errors';
import { api, tryInvoke } from '../../../api';
import { FixSignIn } from '../../../components/connect/FixSignIn';
import { GithubConnect } from '../../../components/connect/GithubConnect';
import { LinkedText } from '../../../components/connect/LinkedText';
import { useGithubForm } from '../../../components/connect/useGithubForm';
import {
  SettingRow,
  SettingsCategory,
} from '../../../components/settings/SettingRow';
import { statusText } from '../../../connectionStatus';
import { useStore } from '../../../store';

/**
 * The project's link to Azure DevOps or GitHub: its status, the token and who I am there; for GitHub also the
 * owner and board. A GitHub project keeps its own token.
 */
export function ConnectionCategory({
  connection,
  title,
}: {
  connection: Connection;
  title: string;
}) {
  const notify = useStore((s) => s.notify);
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState(false);
  // A GitHub project's forms share main's one sign-in: one open at a time, also across Settings.
  const [updatingGithub, setUpdatingGithub] = useGithubForm(
    `token:${connection.id}`,
  );
  const [changingBoard, setChangingBoard] = useGithubForm(
    `board:${connection.id}`,
  );
  // A GitHub refusal that is not a bad token (single sign-on, a missing scope) says what to do, with its link.
  const [problem, setProblem] = useState<string | null>(null);
  const status = statusText(connection);
  const github = connection.github;

  // connections:changed is broadcast by the handler and refreshes the store.
  const verify = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (github)
        await api()
          .invoke('connections:verify', connection.id)
          .catch((e: unknown) => setProblem(errorMessage(e)));
      else
        await tryInvoke(
          () => api().invoke('connections:verify', connection.id),
          notify,
        );
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsCategory id="project-connection" title={title}>
      <SettingRow
        id="project-conn-status"
        scope="project"
        category={title}
        title="Status"
        description="Whether Shellie can reach the project with the token."
        keywords={['Verify', 'connected', 'rejected', 'cannot be reached']}
      >
        <div className="row">
          <span
            className={`grow ${status.ok ? 'conn-status-ok' : 'conn-status-bad'}`}
          >
            {status.text}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void verify()}
            disabled={busy}
          >
            Verify
          </button>
        </div>
        {problem && (
          <p role="alert" className="conn-status-bad small">
            <LinkedText text={problem} />
          </p>
        )}
      </SettingRow>
      {github && (
        <SettingRow
          id="project-conn-board"
          scope="project"
          category={title}
          title="Owner and board"
          description="The GitHub owner whose issues Shellie reads, and the Projects board it moves them on."
          keywords={[
            'owner',
            'organization',
            'board',
            'Projects',
            'Change board',
          ]}
        >
          {changingBoard ? (
            <GithubConnect
              mode={{ kind: 'board', connection }}
              onSaved={() => setChangingBoard(false)}
              onCancel={() => setChangingBoard(false)}
            />
          ) : (
            <div className="row">
              <span className="grow">
                <span style={{ fontWeight: 600 }}>{github.owner}</span>{' '}
                <span className="small muted">
                  {github.board?.title ?? 'No board'}
                </span>
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setChangingBoard(true)}
              >
                Change board
              </button>
            </div>
          )}
        </SettingRow>
      )}
      <SettingRow
        id="project-conn-token"
        scope="project"
        category={title}
        title="Token"
        description={
          github
            ? 'The token of this project, from Sign in with GitHub or a classic token.'
            : 'The token of this project. A new one also repairs the other rejected projects of your account in this organization.'
        }
        keywords={['personal access token', 'PAT', 'Update token']}
      >
        {github && updatingGithub ? (
          <GithubConnect
            mode={{ kind: 'token', connection }}
            onSaved={() => setUpdatingGithub(false)}
            onCancel={() => setUpdatingGithub(false)}
          />
        ) : !github && updating ? (
          <FixSignIn
            connection={connection}
            onFixed={(said) => {
              notify('info', said);
              setUpdating(false);
            }}
            onClose={() => setUpdating(false)}
          />
        ) : (
          <button
            type="button"
            className="btn"
            onClick={() =>
              github ? setUpdatingGithub(true) : setUpdating(true)
            }
          >
            Update token
          </button>
        )}
      </SettingRow>
      <SettingRow
        id="project-conn-identity"
        scope="project"
        category={title}
        title="Who I am there"
        description={`The ${github ? 'GitHub account' : 'Azure DevOps user'} the token belongs to.`}
        keywords={['user', 'account', 'identity']}
      >
        <div>
          <span style={{ fontWeight: 600 }}>
            {connection.user ?? 'Unknown user'}
          </span>{' '}
          {connection.userUniqueName && (
            <span className="small muted">{connection.userUniqueName}</span>
          )}
        </div>
      </SettingRow>
    </SettingsCategory>
  );
}
