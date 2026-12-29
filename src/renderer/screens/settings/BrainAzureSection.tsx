import { useEffect, useId, useRef, useState } from 'react';
import {
  azureReady,
  runningReady,
  type BrainView,
} from '../../../shared/brain';
import {
  AZ_INSTALL_URL,
  AZURE_DIR,
  AZURE_OVERVIEW,
  AzureConfigSchema,
  environmentSlug,
  isResourceGroup,
  problemWords,
  TWO_IN_ONE_FOLDER,
  type AzureConfig,
  type AzureEnvironment,
  type AzureEnvironmentResult,
  type AzureProblem,
  type AzureProgress,
  type AzureReadResult,
  type AzureStatus,
} from '../../../shared/brainAzure';
import { isProduction } from '../../../shared/botLook';
import { errorMessage } from '../../../shared/errors';
import { readsTraffic, withTraffic } from '../../../shared/running';
import { plural } from '../../../shared/text';
import { api } from '../../api';
import { shortDay } from '../../components/brain/recent';
import { isMember } from '../../components/brain/SharingControls';
import { ManualWay } from '../../components/setup/ManualWay';
import { HelpTip } from '../../components/ui';
import { Failed } from '../../components/ui/LoadState';
import { useStore } from '../../store';
import { track } from '../../telemetry';

const NAME_SUGGESTIONS = ['dev', 'QA', 'production'];
const GROUP_RULE =
  'A resource group name can hold letters, digits, - _ . and brackets.';
/** A group `az group list` offers that the schema refuses: shown, never ticked. */
const UNREADABLE_GROUP =
  'cannot be read: its name holds characters Shellie will not pass to Azure CLI';
const BAD_CONFIG =
  'Each environment needs a name, a subscription and at least one resource group, each a name Azure allows.';
const NOTE =
  'Read-only. Secrets are kept by name only. Every environment is shared with the brain.';

type Action =
  | 'azure-traffic-on'
  | 'azure-traffic-off'
  | 'azure-save'
  | 'azure-remove'
  | 'azure-read'
  | 'azure-stop';
const trackAzure = (action: Action) => track('settings.brain', { action });

/** Why an environment was not refreshed, as a sentence; never the problem's code. */
const notRefreshedWords = (name: string, problem: AzureProblem): string =>
  problem === 'forbidden'
    ? `You have no access to ${name}.`
    : `Not refreshed: ${problemWords(problem)}.`;

/** The progress bar of a read: where it is, and how far. */
function ReadProgress({ progress }: { progress: AzureProgress | null }) {
  const pct =
    progress && progress.total > 0 ? (100 * progress.done) / progress.total : 0;
  return (
    <div className="brain-share-progress">
      <div role="status" className="small">
        {progress
          ? `Reading ${progress.environment}: ${progress.done} of ${progress.total}`
          : 'Starting the read…'}
      </div>
      <div
        className="brain-share-bar"
        role="progressbar"
        aria-label="Azure read"
        aria-valuemin={0}
        aria-valuemax={progress?.total ?? 0}
        aria-valuenow={progress?.done ?? 0}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** A read's result in plain words: what changed per environment, what could not be read. */
function LastRead({ last }: { last: AzureReadResult }) {
  const lines: string[] = [];
  if (last.problem && last.environments.length === 0)
    lines.push(`The read did not get through: ${problemWords(last.problem)}.`);
  for (const e of last.environments) {
    if (e.notRefreshed) {
      lines.push(notRefreshedWords(e.name, e.notRefreshed));
      continue;
    }
    const counts = [
      e.changed > 0 && `${e.changed} changed`,
      e.added > 0 && `${e.added} new`,
      e.removed > 0 && `${e.removed} removed`,
    ].filter(Boolean);
    lines.push(
      counts.length
        ? `${e.name}: ${counts.join(', ')}`
        : `${e.name}: nothing changed.`,
    );
    if (e.failed.length)
      lines.push(
        `Not read this time, the earlier file is kept: ${e.failed.join(', ')}`,
      );
    if (e.notReadable.length)
      lines.push(`Not readable with your rights: ${e.notReadable.join(', ')}`);
    if (e.genericOnly.length)
      lines.push(`Only a general read: ${e.genericOnly.join(', ')}`);
  }
  return (
    <section className="brain-azure-last small" aria-label="Last read">
      <div className="muted">Last read on {shortDay(last.at)}</div>
      {lines.map((l, i) => (
        <div key={i}>{l}</div>
      ))}
    </section>
  );
}

/**
 * Azure CLI missing or signed out, with the step to fix it in place (the setup list shows Azure CLI only for brains
 * with environments), and Check again.
 */
function AzStep({
  az,
  onCheck,
  onCancel,
}: {
  az: 'missing' | 'signed-out';
  onCheck: () => void;
  onCancel: (() => void) | null;
}) {
  return (
    <>
      <div>
        {az === 'missing'
          ? 'Azure CLI is not installed on this computer.'
          : 'You are not signed in to Azure.'}
      </div>
      <div className="muted">
        {az === 'missing'
          ? `Install it from ${AZ_INSTALL_URL}, then check again.`
          : 'Run az login in a terminal, then check again.'}
      </div>
      <div className="actions actions-start">
        {az === 'signed-out' && <ManualWay url={null} commandLine="az login" />}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onCheck}
        >
          Check again
        </button>
        {onCancel && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onCancel}
          >
            Cancel
          </button>
        )}
      </div>
    </>
  );
}

/** How the last read of an environment's traffic went, in a sentence. */
const trafficWords = (r: AzureEnvironmentResult['traffic']): string =>
  !r
    ? 'Read with the next read.'
    : r.logs === 0
      ? 'There is no Application Insights in these resource groups.'
      : r.notRefreshed
        ? `Its traffic was not read: ${problemWords(r.notRefreshed)}.`
        : `${plural(r.services, 'service')} seen.`;

/** Whether the traffic of an environment is read, and the switch for it. Production is asked about once more. */
function TrafficSwitch({
  env,
  result,
  skillsReady,
  readOnly,
  busy,
  onChange,
}: {
  env: AzureEnvironment;
  result: AzureEnvironmentResult | null;
  /** The brain's skills know what a service is. */
  skillsReady: boolean;
  readOnly: boolean;
  busy: boolean;
  onChange: (on: boolean) => void;
}) {
  const [asking, setAsking] = useState(false);
  const on = readsTraffic(env);
  if (readOnly && !on) return null;
  if (!skillsReady)
    return (
      <span className="small muted">
        Update this brain&apos;s skills to read its traffic.
      </span>
    );
  return (
    <div className="brain-azure-traffic">
      <label className="row small">
        {!readOnly && (
          <input
            type="checkbox"
            role="switch"
            aria-label={`Read the traffic of ${env.name}`}
            checked={on || asking}
            disabled={busy}
            onChange={(e) => {
              if (e.target.checked && isProduction(env)) setAsking(true);
              else {
                setAsking(false);
                if (e.target.checked !== on) onChange(e.target.checked);
              }
            }}
          />
        )}
        Read its traffic
      </label>
      <HelpTip label="Read its traffic">
        <p>
          Shellie asks Application Insights which services run, what they call,
          how often, how long it takes and what fails. That goes into the brain.
        </p>
        <p>
          It looks back 30 days, and the figures are of the last 7. No AI reads
          along, and no texts, addresses with values in them or people are asked
          for.
        </p>
      </HelpTip>
      {on && !asking && (
        <span className="small muted">{trafficWords(result?.traffic)}</span>
      )}
      {asking && (
        <div className="conn-confirm brain-azure-confirm" role="group">
          <span>
            This looks like production. Shellie only reads names and figures,
            and everyone with this brain can see them. Read it?
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => {
              setAsking(false);
              onChange(true);
            }}
          >
            Yes, read it
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setAsking(false)}
          >
            No
          </button>
        </div>
      )}
    </div>
  );
}

/** One environment in the list: what it reads, and how its last read went. */
function EnvironmentRow({
  env,
  result,
  at,
  readOnly,
  busy,
  runningSkills,
  onTraffic,
  onRemove,
  onOpen,
}: {
  env: AzureEnvironment;
  result: AzureEnvironmentResult | null;
  at: string | null;
  readOnly: boolean;
  busy: boolean;
  runningSkills: boolean;
  onTraffic: (on: boolean) => void;
  onRemove: () => void;
  /** Opens the environment's overview in the brain's Read view; null when it has never been read (no overview). */
  onOpen: (() => void) | null;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <li className="brain-azure-env">
      <div className="grow">
        <strong>{env.name}</strong>
        <span className="small muted">
          {env.subscriptionName || env.subscriptionId} ·{' '}
          {env.resourceGroups.join(', ')}
        </span>
        <span className="small muted">
          {result?.notRefreshed
            ? notRefreshedWords(env.name, result.notRefreshed)
            : result && at
              ? `${plural(result.resources, 'resource')}, read on ${shortDay(at)}`
              : 'Not read yet'}
        </span>
        <TrafficSwitch
          env={env}
          result={result}
          skillsReady={runningSkills}
          readOnly={readOnly}
          busy={busy}
          onChange={onTraffic}
        />
      </div>
      {onOpen && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-label={`Open ${env.name}`}
          onClick={onOpen}
        >
          Open
        </button>
      )}
      {!readOnly && !asking && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-label={`Remove ${env.name}`}
          disabled={busy}
          onClick={() => setAsking(true)}
        >
          Remove
        </button>
      )}
      {!readOnly && asking && (
        <div className="conn-confirm brain-azure-confirm" role="group">
          <span>
            Remove {env.name}? Its files stay in the brain until you delete the
            folder.
          </span>
          <button
            type="button"
            className="btn btn-warn btn-sm"
            disabled={busy}
            onClick={() => {
              setAsking(false);
              onRemove();
            }}
          >
            Remove
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setAsking(false)}
          >
            Keep
          </button>
        </div>
      )}
    </li>
  );
}

/** The inline form to add an environment: a name, a subscription the sign-in sees, its resource groups. */
function AddEnvironment({
  brainId,
  existing,
  busy,
  onSave,
  onCancel,
}: {
  brainId: string;
  existing: AzureEnvironment[];
  busy: boolean;
  onSave: (env: AzureEnvironment) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [subscriptionId, setSubscriptionId] = useState('');
  const [subscriptions, setSubscriptions] = useState<
    { id: string; name: string }[] | null
  >(null);
  const [groups, setGroups] = useState<string[] | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [choicesTry, setChoicesTry] = useState(0);

  useEffect(() => {
    let live = true;
    setFailed(null);
    api()
      .invoke('brain:azure:choices', brainId, subscriptionId || null)
      .then(
        (c) => {
          if (!live) return;
          setSubscriptions(c.subscriptions);
          setGroups(subscriptionId ? c.groups : null);
        },
        (e) => live && setFailed(errorMessage(e)),
      );
    return () => {
      live = false;
    };
  }, [brainId, subscriptionId, choicesTry]);

  const trimmed = name.trim();
  const clash =
    trimmed !== '' &&
    existing.some((e) => environmentSlug(e.name) === environmentSlug(trimmed));
  const extra = typed.trim();
  const badGroup = extra !== '' && !isResourceGroup(extra);
  // Azure's group names ignore case: a typed one that is ticked already is not added twice.
  const typedTicked = ticked.some(
    (t) => t.toLowerCase() === extra.toLowerCase(),
  );
  const picked = [
    ...ticked,
    ...(extra && !badGroup && !typedTicked ? [extra] : []),
  ];
  const ready =
    trimmed !== '' && subscriptionId !== '' && picked.length > 0 && !clash;
  const subscriptionName =
    subscriptions?.find((s) => s.id === subscriptionId)?.name ?? '';

  return (
    <form
      className="conn-form"
      aria-label="New Azure environment"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || badGroup || busy) return;
        onSave({
          name: trimmed,
          subscriptionId,
          subscriptionName,
          resourceGroups: picked,
        });
      }}
    >
      <label htmlFor={`${id}-name`}>Environment name</label>
      <input
        id={`${id}-name`}
        className="field"
        list={`${id}-names`}
        value={name}
        aria-invalid={clash || undefined}
        onChange={(e) => setName(e.target.value)}
      />
      <datalist id={`${id}-names`}>
        {NAME_SUGGESTIONS.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      {clash && (
        <>
          <span />
          <span className="conn-status-bad">{TWO_IN_ONE_FOLDER}</span>
        </>
      )}
      <label htmlFor={`${id}-sub`}>Subscription</label>
      {!subscriptions && failed ? (
        <Failed
          what="Your subscriptions could not be read."
          details={failed}
          onRetry={() => setChoicesTry((n) => n + 1)}
        />
      ) : (
        <select
          id={`${id}-sub`}
          className="field"
          value={subscriptionId}
          disabled={!subscriptions}
          onChange={(e) => {
            setSubscriptionId(e.target.value);
            setGroups(null);
            setTicked([]);
          }}
        >
          <option value="">
            {subscriptions ? 'Pick a subscription' : 'Reading…'}
          </option>
          {(subscriptions ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      {subscriptionId && (
        <>
          <span id={`${id}-groups`} className="conn-label">
            Resource groups
          </span>
          <div
            role="group"
            aria-labelledby={`${id}-groups`}
            className="brain-azure-groups"
          >
            {groups === null && failed ? (
              <Failed
                what="The resource groups could not be read."
                details={failed}
                onRetry={() => setChoicesTry((n) => n + 1)}
              />
            ) : groups === null ? (
              <span className="small muted">Reading…</span>
            ) : groups.length === 0 ? (
              <span className="small muted">
                No resource groups this sign-in can see
              </span>
            ) : (
              groups.map((g) => (
                <label key={g} className="row small">
                  <input
                    type="checkbox"
                    disabled={!isResourceGroup(g)}
                    aria-describedby={
                      isResourceGroup(g) ? undefined : `${id}-unreadable-${g}`
                    }
                    checked={ticked.includes(g)}
                    onChange={(e) =>
                      setTicked((t) =>
                        e.target.checked ? [...t, g] : t.filter((x) => x !== g),
                      )
                    }
                  />
                  {g}
                  {!isResourceGroup(g) && (
                    <span id={`${id}-unreadable-${g}`} className="muted">
                      {UNREADABLE_GROUP}
                    </span>
                  )}
                </label>
              ))
            )}
          </div>
        </>
      )}
      <label htmlFor={`${id}-typed`}>Another resource group</label>
      <input
        id={`${id}-typed`}
        className="field mono"
        value={typed}
        aria-invalid={badGroup || undefined}
        onChange={(e) => setTyped(e.target.value)}
      />
      {badGroup && (
        <>
          <span />
          <span className="conn-status-bad">{GROUP_RULE}</span>
        </>
      )}
      <div className="actions">
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={!ready || busy}
        >
          Save environment
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * A brain's Azure environments in its settings: which subscription and resource groups each reads, Read now with
 * its progress, and the last read in plain words. An archived brain, or a shared one someone else keeps, shows the
 * environments without changing them; the keeper's members can still read.
 */
export function BrainAzureSection({
  brain,
  onUpdateSkills,
}: {
  brain: BrainView;
  /** The brain row's Update skills: a brain on skills before v17 is offered it instead of the section. */
  onUpdateSkills?: () => void;
}) {
  const openInBrain = useStore((s) => s.openInBrain);
  const [status, setStatus] = useState<AzureStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadTry, setLoadTry] = useState(0);
  const [progress, setProgress] = useState<AzureProgress | null>(null);
  const [reading, setReading] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState<string | null>(null);
  const [error, setError] = useState<{ what: string; details: string } | null>(
    null,
  );
  const brainId = brain.id;
  const skillsReady = azureReady(brain);
  // The status read of the effect below, for a read's end to call again.
  const loadRef = useRef<() => void>(() => undefined);
  // Whether `az` is asked for a brain with no environments: only once the person pressed Add environment or Check again.
  const askAz = useRef(false);
  const ask = () => {
    askAz.current = true;
    loadRef.current();
  };

  useEffect(() => {
    // Older skills: nothing to show but the way to update them, so nothing is asked of `az`.
    if (!skillsReady) return;
    let live = true;
    const load = () =>
      api()
        .invoke('brain:azure:status', brainId, askAz.current)
        .then(
          (s) => {
            if (!live) return;
            setStatus(s);
            setLoadError(null);
            setProgress(s.reading);
          },
          (e) => live && setLoadError(errorMessage(e)),
        );
    loadRef.current = () => void load();
    void load();
    const offProgress = api().on('brain:azure:progress', (e) => {
      if (e.id !== brainId) return;
      setProgress(e.progress);
      // A read ended (the button's or the daily one): its result is the brain's last read now.
      if (!e.progress) void load();
    });
    const offChanged = api().on('brain:changed', (e) => {
      if (e.brainId === brainId) void load();
    });
    return () => {
      live = false;
      offProgress();
      offChanged();
    };
  }, [brainId, loadTry, skillsReady]);

  const heading = <div className="brain-azure-head">Azure</div>;
  if (!skillsReady)
    return (
      <section className="brain-azure small" aria-label="Azure">
        {heading}
        <div className="row">
          <span>Update this brain's skills to read Azure.</span>
          {onUpdateSkills && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label="Update skills to read Azure"
              onClick={onUpdateSkills}
            >
              Update skills
            </button>
          )}
        </div>
      </section>
    );
  if (loadError && !status)
    return (
      <Failed
        what="The Azure environments could not be read."
        details={loadError}
        onRetry={() => setLoadTry((n) => n + 1)}
      />
    );
  if (!status) return null;

  const keeper = isMember(brain) ? brain.keeper!.name : null;
  const readOnly = brain.archived || keeper !== null;
  const environments = status.config.environments;
  const last = status.last;
  const busyReading = reading || progress !== null;
  const readOnlyWords = brain.archived
    ? 'Restore the brain to change or read its environments.'
    : keeper
      ? `${keeper}, who keeps this brain, chooses its environments.`
      : null;
  const filesStay = removed && (
    <div className="muted">
      Its files stay in the brain until you delete the folder {AZURE_DIR}/
      {removed}.
    </div>
  );

  // Nothing chosen and nothing asked: one quiet line, and no word about Azure CLI.
  if (environments.length === 0 && !adding)
    return (
      <section className="brain-azure small" aria-label="Azure">
        {heading}
        {readOnlyWords ? (
          <div className="muted">{readOnlyWords}</div>
        ) : (
          <div className="actions actions-start">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => {
                setAdding(true);
                if (status.az === 'unknown') ask();
              }}
            >
              Add environment
            </button>
          </div>
        )}
        {filesStay}
        {error && <Failed what={error.what} details={error.details} />}
      </section>
    );

  if (status.az === 'unknown')
    return (
      <section className="brain-azure small" aria-label="Azure">
        {heading}
        <div className="muted" role="status">
          Checking Azure CLI…
        </div>
      </section>
    );
  if (status.az !== 'ok')
    return (
      <section className="brain-azure small" aria-label="Azure">
        {heading}
        <AzStep
          az={status.az}
          onCheck={ask}
          onCancel={environments.length === 0 ? () => setAdding(false) : null}
        />
      </section>
    );

  const save = async (
    config: AzureConfig,
    removedSlug: string | null,
    action: Action = removedSlug ? 'azure-remove' : 'azure-save',
  ) => {
    if (busy) return;
    const checked = AzureConfigSchema.safeParse(config);
    if (!checked.success) {
      const shape = checked.error.issues.some(
        (i) => i.message !== TWO_IN_ONE_FOLDER,
      );
      setError({ what: shape ? BAD_CONFIG : TWO_IN_ONE_FOLDER, details: '' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setStatus(await api().invoke('brain:azure:save', brainId, config));
      trackAzure(action);
      // A switch leaves an open form as it is.
      if (!action.startsWith('azure-traffic')) setAdding(false);
      setRemoved(removedSlug);
    } catch (e) {
      setError({
        what: 'The environments could not be saved.',
        details: errorMessage(e),
      });
    } finally {
      setBusy(false);
    }
  };
  const readNow = async () => {
    setReading(true);
    setStopped(false);
    setError(null);
    trackAzure('azure-read');
    try {
      const r = await api().invoke('brain:azure:read', brainId);
      // A stopped read answers not ok with no problem and is not kept as the last read.
      if (!r.ok && !r.problem) setStopped(true);
    } catch (e) {
      setError({ what: 'The read did not start.', details: errorMessage(e) });
    } finally {
      setReading(false);
      // The last read shows even when the progress event that closes the read was missed.
      loadRef.current();
    }
  };
  const stop = () => {
    trackAzure('azure-stop');
    void api()
      .invoke('brain:azure:stop', brainId)
      .catch(() => undefined);
  };

  return (
    <section className="brain-azure small" aria-label="Azure">
      {heading}
      {status.account && <div>Signed in as {status.account}</div>}
      {environments.length === 0 ? (
        <div className="muted">No environments yet.</div>
      ) : (
        <ul className="brain-azure-envs" aria-label="Azure environments">
          {environments.map((env, i) => {
            const result =
              last?.environments.find((r) => r.name === env.name) ?? null;
            const slug = environmentSlug(env.name);
            return (
              <EnvironmentRow
                key={env.name}
                env={env}
                result={result}
                at={last?.at ?? null}
                readOnly={readOnly}
                busy={busy || busyReading}
                runningSkills={runningReady(brain)}
                onTraffic={(on) =>
                  void save(
                    {
                      environments: environments.map((e, j) =>
                        j === i ? withTraffic(e, on) : e,
                      ),
                    },
                    null,
                    on ? 'azure-traffic-on' : 'azure-traffic-off',
                  )
                }
                onOpen={
                  result || status.overviews.includes(slug)
                    ? () =>
                        openInBrain(
                          brainId,
                          `${AZURE_DIR}/${slug}/${AZURE_OVERVIEW}`,
                        )
                    : null
                }
                onRemove={() =>
                  void save(
                    { environments: environments.filter((_, j) => j !== i) },
                    slug,
                  )
                }
              />
            );
          })}
        </ul>
      )}
      <div className="muted">{NOTE}</div>
      {filesStay}
      {readOnlyWords && <div className="muted">{readOnlyWords}</div>}
      {adding ? (
        <AddEnvironment
          brainId={brainId}
          existing={environments}
          busy={busy}
          onSave={(env) =>
            void save({ environments: [...environments, env] }, null)
          }
          onCancel={() => setAdding(false)}
        />
      ) : null}
      {busyReading && <ReadProgress progress={progress} />}
      {stopped && !busyReading && (
        <div className="muted">Stopped. Nothing was written.</div>
      )}
      {last && !busyReading && <LastRead last={last} />}
      {error && <Failed what={error.what} details={error.details} />}
      <div className="actions actions-start">
        {busyReading ? (
          <button type="button" className="btn btn-sm" onClick={stop}>
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={brain.archived || environments.length === 0}
            onClick={() => void readNow()}
          >
            Read now
          </button>
        )}
        {!readOnly && !adding && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={() => setAdding(true)}
          >
            Add environment
          </button>
        )}
      </div>
    </section>
  );
}
