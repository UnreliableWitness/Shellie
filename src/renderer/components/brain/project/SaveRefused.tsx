/**
 * A refused save, in the save's own words. After a refusal about a colleague's change, Load again reads the page anew
 * and keeps what the person changed; any other refusal keeps the edit as it is. `loadAgain` names that button: the
 * Project screen's forms say "Load their version, keep my changes".
 */
export function SaveRefused({
  text,
  onLoadAgain,
  loadAgain = 'Load again',
}: {
  text: string;
  onLoadAgain?: () => void;
  loadAgain?: string;
}) {
  return (
    <div className="brain-project-note small">
      <p className="brain-error" role="alert">
        {text}
      </p>
      {onLoadAgain && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onLoadAgain}
        >
          {loadAgain}
        </button>
      )}
    </div>
  );
}
