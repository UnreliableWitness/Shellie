import { useId, useState, type FormEvent } from 'react';
import { errorMessage, plainRemoteMessage } from '../../../shared/errors';
import { api } from '../../api';

/**
 * Git's global name and email, in the line that lacks them. Main checks the values (an empty name, a malformed
 * email) and its refusal shows under the fields; a save probes the line again, which turns it Ready.
 */
export function IdentityForm() {
  const id = useId();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api().invoke('setup:identity', name, email);
    } catch (err) {
      setError(plainRemoteMessage(errorMessage(err)));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="setup-identity" noValidate onSubmit={(e) => void save(e)}>
      <label htmlFor={`${id}-name`} className="small muted">
        Name
      </label>
      <input
        id={`${id}-name`}
        className="field"
        autoComplete="name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <label htmlFor={`${id}-email`} className="small muted">
        Email
      </label>
      <input
        id={`${id}-email`}
        className="field"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <button type="submit" className="btn btn-sm" disabled={saving}>
        Save
      </button>
      {error && (
        <p className="setup-identity-error small" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
