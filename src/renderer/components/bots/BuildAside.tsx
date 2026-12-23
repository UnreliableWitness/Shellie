import type { BuildView } from '../../../shared/buildView';

/** For bash, zsh and PowerShell alike. */
const quoted = (text: string): string =>
  /^[\w./:-]+$/.test(text)
    ? text
    : text.includes("'")
      ? `"${text}"`
      : `'${text}'`;

/** What the tidying up had done and Shellie took out of the folder, and how a person gets it back. */
export function BuildAside({ b }: { b: BuildView }) {
  if (b.aside.length === 0) return null;
  return (
    <section aria-label="Kept from the tidying up" className="card build-aside">
      <h3>Kept from the tidying up</h3>
      <p>
        When the tidying up ended, and before it put the folder back, Shellie
        kept what was there in git on this computer, also what you had changed
        or added. Run a command in the task’s folder of the repository to get it
        back.
      </p>
      {b.aside.map((a) => {
        const [file] = a.files;
        const commands = [
          ...(file
            ? [
                ['See one file', `git show ${quoted(`${a.ref}:${file}`)}`],
                ['Get one file', `git checkout ${a.ref} -- ${quoted(file)}`],
              ]
            : []),
          [
            'All of it, as a branch',
            `git branch kept-${b.item.itemId} ${a.ref}`,
          ],
        ];
        return (
          <div key={a.ref} className="build-part">
            <h4>{a.repo}</h4>
            <ul className="build-names">
              {a.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
              {a.gone.map((f) => (
                <li key={f}>{f} (was deleted)</li>
              ))}
              {a.more > 0 && <li>and {a.more} more</li>}
            </ul>
            {a.loose > 0 && (
              <p className="muted small">
                {a.loose} of these files {a.loose === 1 ? 'was' : 'were'} not
                committed.
              </p>
            )}
            <dl>
              {commands.map(([what, command]) => (
                <div key={what}>
                  <dt className="muted small">{what}</dt>
                  <dd>
                    <code>{command}</code>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        );
      })}
    </section>
  );
}
