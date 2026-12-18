import { isProblem } from '../../../../shared/setup';
import type { useSetup } from '../../setup/useSetup';
import { OpenSetup } from '../share/ShareParts';
import type { Check } from './guideSteps';

type Setup = ReturnType<typeof useSetup>;

/** The "Git is installed" step of both git guides; `under`: what it guards is under way, or done, and stays in view. */
export function gitStep(setup: Setup, under: boolean): Check {
  const git = setup.report?.checks.find((c) => c.id === 'git');
  const looking = !setup.report && !setup.failed;
  const hasGit = git?.state === 'ok';
  const noGit = git !== undefined && isProblem(git.state);
  return {
    id: 'git',
    title: hasGit
      ? 'Git is installed'
      : noGit
        ? "Git isn't installed"
        : looking
          ? 'Git'
          : 'Git could not be checked',
    ...(looking
      ? { note: 'Looking…' }
      : hasGit && git.detail
        ? { note: `git ${git.detail}` }
        : {}),
    ok: hasGit,
    problem: noGit,
    // Without an answer the guide goes on; and the check never hides what is under way, or its result.
    skip: (!looking && !noGit) || under,
  };
}

/** What to do while git is missing; nothing while it is looked for. */
export function GitMissing({
  setup,
  onAgain,
}: {
  setup: Setup;
  onAgain: () => void;
}) {
  if (!gitStep(setup, false).problem) return null;
  return (
    <>
      <p className="small">Install git, then come back here and check again.</p>
      <div className="share-row">
        <OpenSetup />
        <button
          type="button"
          className="btn btn-sm"
          disabled={setup.checking}
          onClick={() => {
            setup.again();
            onAgain();
          }}
        >
          {setup.checking ? 'Checking…' : 'Check again'}
        </button>
      </div>
    </>
  );
}
