import { useStore } from '../store';

/** Why a GitHub project shows its issues and no sprint, with the way to its board. */
export function NoBoard({
  connectionId,
  className,
}: {
  connectionId: string;
  className: string;
}) {
  const go = useStore((s) => s.go);
  return (
    <p className={className}>
      This project has no board with an iteration field.{' '}
      <button
        type="button"
        className="link"
        onClick={() =>
          go({
            kind: 'settings',
            scope: 'project',
            connectionId,
            section: 'project-conn-board',
          })
        }
      >
        Pick a board
      </button>
    </p>
  );
}
