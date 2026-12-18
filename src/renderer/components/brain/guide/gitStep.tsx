import { isProblem } from '../../../../shared/setup';
import type { useSetup } from '../../setup/useSetup';
import { OpenSetup } from '../share/ShareParts';
import type { Check } from './guideSteps';

type Setup = ReturnType<typeof useSetup>;

/**
 * The "Git is installed" step of both git guides. Only a report that says git is missing stops a guide: one that is not
 * in yet, or never comes, does not, and the step stays unticked. `under`: what git is needed for is under way, or done,
 * and stays in view. `proven`: git was used, and worked.
 */
export function gitStep(setup: Setup, under: boolean, proven = false): Check {
  const git = setup.report?.checks.find((c) => c.id === 'git');
  const looking = !setup.report && !setup.failed;
  const ok = proven || git?.state === 'ok';
  const missing = !ok && git !== undefined && isProblem(git.state);
  return {
    id: 'git',
    title: ok
      ? 'Git is installed'
      : missing
        ? "Git isn't installed"
        : looking
          ? 'Git'
          : 'Git could not be checked',
    ...(ok
      ? git?.state === 'ok' && git.detail
        ? { note: `git ${git.detail}` }
        : {}
      : looking
        ? { note: 'Looking…' }
        : {}),
    ok,
    problem: missing,
    skip: !missing || under,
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
