import { useEffect, useState } from 'react';
import type { PrSummaryModel } from '../../shared/prDraft';
import type { AppSettings, TerminalsOnQuit } from '../../shared/usage';
import { api, saveSettings, tryInvoke } from '../api';
import { useStore } from '../store';
import { CodingAgents } from './agents/CodingAgents';
import { SettingRow, SettingsCategory } from './settings/SettingRow';

/** Settings: the coding agents and what each does, and what goes with their terminals. */
export function AgentsSection() {
  const notify = useStore((s) => s.notify);
  const [prModel, setPrModel] = useState<PrSummaryModel | null>(null);
  const [onQuit, setOnQuit] = useState<TerminalsOnQuit | null>(null);
  const [shell, setShell] = useState<boolean | null>(null);
  const [invoice, setInvoice] = useState<boolean | null>(null);

  useEffect(() => {
    void tryInvoke(() => api().invoke('settings:get'), notify).then((s) => {
      if (!s) return;
      setPrModel(s.prSummaryModel ?? 'sonnet');
      setOnQuit(s.terminalsOnQuit);
      setShell(s.defaultTerminals.shell);
      setInvoice(s.invoiceDrafts !== false);
    });
  }, [notify]);

  const save = (
    patch: Parameters<typeof saveSettings>[0],
  ): Promise<AppSettings | undefined> =>
    tryInvoke(() => saveSettings(patch), notify);
  const choosePrModel = (model: PrSummaryModel) => {
    setPrModel(model);
    void save({ prSummaryModel: model });
  };
  const chooseOnQuit = (choice: TerminalsOnQuit) => {
    setOnQuit(choice);
    void save({ terminalsOnQuit: choice });
  };
  const chooseInvoice = (on: boolean) => {
    setInvoice(on);
    void save({ invoiceDrafts: on });
  };
  const chooseShell = (on: boolean) => {
    setShell(on);
    void save((fresh) => ({
      defaultTerminals: { ...fresh.defaultTerminals, shell: on },
    }));
  };

  return (
    <SettingsCategory id="terminals" title="Coding agents">
      <SettingRow
        id="user-terminals-default"
        category="Coding agents"
        title="Agents on this computer"
        description="The agents on this computer and what each one does. Add one, choose who goes first for tasks and who takes over, and pick its model."
        keywords={[
          'Claude Code',
          'Copilot CLI',
          'OpenCode',
          'Codex',
          'install',
          'sign in',
          'default agent',
          'model',
          'Check again',
        ]}
      >
        <CodingAgents />
      </SettingRow>
      <SettingRow
        id="user-terminals-shell"
        category="Coding agents"
        title="A shell in each new task"
        description="A new task opens a shell beside its agent. Any other tab, a second agent too, is added from the task's + menu."
        keywords={['shell', 'terminal', 'tabs', 'PowerShell', 'zsh']}
        modified={shell === false}
        onReset={() => chooseShell(true)}
      >
        <label className="checkbox">
          <input
            type="checkbox"
            checked={shell ?? true}
            disabled={shell === null}
            onChange={(e) => chooseShell(e.target.checked)}
          />
          Open a shell
        </label>
      </SettingRow>
      <SettingRow
        id="user-terminals-pr-model"
        category="Coding agents"
        title="PR description model"
        description="When Finish cannot ask the task's own agent tab for the pull request description, Claude Code writes it in the background with this model. It also writes the text for the invoice. Haiku costs about a third of Sonnet. OpenCode uses its own default model."
        keywords={['pull request', 'description', 'Sonnet', 'Haiku', 'Finish']}
        modified={prModel !== null && prModel !== 'sonnet'}
        onReset={() => choosePrModel('sonnet')}
      >
        <select
          className="field"
          aria-label="PR description model"
          value={prModel ?? 'sonnet'}
          disabled={prModel === null}
          onChange={(e) => choosePrModel(e.target.value as PrSummaryModel)}
        >
          <option value="sonnet">Sonnet</option>
          <option value="haiku">Haiku (cheaper)</option>
        </select>
      </SettingRow>
      <SettingRow
        id="user-terminals-invoice"
        category="Coding agents"
        title="Text for the invoice"
        description="Finish drafts one or two sentences that tell the customer what was done. It is one short run per task, and its cost counts for the task. When this is off, you write the text yourself or ask for a draft."
        keywords={['invoice', 'customer', 'summary', 'Finish', 'draft']}
        modified={invoice === false}
        onReset={() => chooseInvoice(true)}
      >
        <label className="checkbox">
          <input
            type="checkbox"
            checked={invoice ?? true}
            disabled={invoice === null}
            onChange={(e) => chooseInvoice(e.target.checked)}
          />
          Draft it when Finish opens
        </label>
      </SettingRow>
      <SettingRow
        id="user-terminals-on-quit"
        category="Coding agents"
        title="When Shellie quits with terminals running"
        description="Kept terminals run on in the background, and Shellie picks them up when it starts again. A restart to update always keeps them."
        keywords={['quit', 'background', 'keep running', 'stop', 'restart']}
        modified={onQuit !== null && onQuit !== 'ask'}
        onReset={() => chooseOnQuit('ask')}
      >
        <select
          className="field"
          aria-label="When Shellie quits with terminals running"
          value={onQuit ?? 'ask'}
          disabled={onQuit === null}
          onChange={(e) => chooseOnQuit(e.target.value as TerminalsOnQuit)}
        >
          <option value="ask">Ask</option>
          <option value="keep">Keep them running</option>
          <option value="stop">Stop them</option>
        </select>
      </SettingRow>
    </SettingsCategory>
  );
}
