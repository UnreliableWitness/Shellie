import { ownNameFor } from '../../../../shared/agentModel';
import { claudeWorkModel } from '../../../../shared/brainWork';
import { useEffect, useRef, useState } from 'react';
import type {
  AddSourceResult,
  BrainModel,
  BrainView,
  SourceType,
} from '../../../../shared/brain';
import { api, tryInvoke } from '../../../api';
import { useStore } from '../../../store';
import { trackBrain, trackBrainAdd } from '../brainActions';
import { addedOf, guessType, type AddedSource } from '../useBrainDrop';
import { useComposerDraft } from './draft';
import {
  EMPTY_DRAFT,
  draftIsEmpty,
  type DraftFile,
  type DraftMail,
} from './draftStorage';
import { fileKind, isEditorText, titleFor } from './text';

/**
 * What the last add brought in: the text's title (null without text), how many files, mails and their attachments,
 * per source its lines, and what is worth knowing but went fine (an attachment already in the brain).
 */
type ComposerAdded = {
  title: string | null;
  files: number;
  mails: number;
  attachments: number;
  sources: AddedSource[];
  info: string[];
};

type FileRow = {
  path: string;
  type: SourceType;
  note?: string;
  attachments?: string[];
};

/** A .eml or .msg file: it is read for its header and attachments, and goes in with the attachments ticked. */
export const isMailFile = (f: { name: string }) => fileKind(f.name) === 'mail';

/** A mail that could not be read: Add leaves it in the composer. */
export const mailFailed = (f: DraftFile) => !!f.mail && 'error' in f.mail;

/** The attachments a mail sends as it is ticked now: none that are greyed out. */
export const tickedAttachments = (f: DraftFile): string[] =>
  f.mail && !('error' in f.mail)
    ? f.mail.attachments.filter((a) => a.ticked && !a.reason).map((a) => a.name)
    : [];

const CANT_READ = "Shellie can't open this mail.";

/** Drops trailing undefined arguments, so an add without a note or model sends what it did before. */
const args = <T extends unknown[]>(...a: T): T => {
  const out = [...a];
  while (out.length > 0 && out[out.length - 1] === undefined) out.pop();
  return out as T;
};

const nameOnly = (name: string) => name.replace(/\.[^.]+$/, '');

/** The model kind telemetry may see: a Claude Code model's name, or just `opencode` or `codex`. */
function modelKind(brain: BrainView, model: string | null) {
  const { agent } = brain.options;
  switch (agent) {
    case 'claude':
      return (model ?? claudeWorkModel(brain.options, 'reading')) as BrainModel;
    case 'opencode':
    case 'codex':
      return agent;
  }
}

/**
 * The composer's state for a brain: its draft (text, files, note, model), what could not be added, and what the
 * last add brought in. `addFiles` takes drops and the file picker; `add` sends everything in one press.
 */
export function useComposer(brain: BrainView) {
  const brainId = brain.id;
  const notify = useStore((s) => s.notify);
  const { draft: kept, update, clear, isEmpty } = useComposerDraft(brainId);
  // The brain can have gone to another agent since the model was chosen.
  const model = kept.model && ownNameFor(brain.options.agent, kept.model);
  const draft = { ...kept, model };
  const [problems, setProblems] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  // Two clicks before a render must not send the same add twice.
  const busy = useRef(false);
  const [added, setAdded] = useState<ComposerAdded | null>(null);
  // Mails being read now, so a render does not read one twice.
  const peeking = useRef(new Set<string>());

  const setMail = (path: string, mail: DraftMail) =>
    update((d) => ({
      ...d,
      files: d.files.map((f) => (f.path === path ? { ...f, mail } : f)),
    }));

  // Every mail without its header is read: one just attached, or one in a draft kept before it was read.
  useEffect(() => {
    for (const f of draft.files) {
      if (!isMailFile(f) || f.mail || peeking.current.has(f.path)) continue;
      const path = f.path;
      peeking.current.add(path);
      void api()
        .invoke('brain:mailPeek', path)
        .then(
          (r): DraftMail =>
            r.ok
              ? {
                  from: r.from,
                  sent: r.sent,
                  subject: r.subject,
                  attachments: r.attachments,
                }
              : { error: r.message || CANT_READ },
          (): DraftMail => ({ error: CANT_READ }),
        )
        .then((mail) => {
          peeking.current.delete(path);
          setMail(path, mail);
        });
    }
  });

  /** A Markdown or text file fills an empty editor (the first one only); every other file becomes a chip. */
  const addFiles = async (files: File[]) => {
    if (files.length === 0) return;
    trackBrain('drop');
    const lost: string[] = [];
    let editorFree = draft.text.trim() === '';
    const chips: DraftFile[] = [];
    for (const f of files) {
      if (editorFree && isEditorText(f.name)) {
        editorFree = false;
        const body = await f.text().catch(() => null);
        if (body !== null) {
          update((d) => ({
            ...d,
            text: body,
            title: d.title.trim() ? d.title : nameOnly(f.name),
            textType: 'doc',
          }));
          continue;
        }
      }
      const path = api().pathForFile(f);
      if (!path) {
        lost.push(`${f.name || 'A file'}: not a file on disk`);
        continue;
      }
      chips.push({
        name: f.name,
        path,
        bytes: f.size,
        type: guessType(f.name),
        ownNote: null,
      });
    }
    if (chips.length)
      update((d) => {
        const have = new Set(d.files.map((x) => x.path));
        const next = [...d.files];
        for (const c of chips)
          if (!have.has(c.path)) {
            have.add(c.path);
            next.push(c);
          }
        return { ...d, files: next };
      });
    setProblems(lost);
  };

  const setFile = (path: string, patch: Partial<DraftFile>) =>
    update((d) => ({
      ...d,
      files: d.files.map((f) => (f.path === path ? { ...f, ...patch } : f)),
    }));
  /** Ticks or unticks one attachment of a mail that was read. */
  const tickAttachment = (path: string, name: string, ticked: boolean) =>
    update((d) => ({
      ...d,
      files: d.files.map((f) =>
        f.path === path && f.mail && !('error' in f.mail)
          ? {
              ...f,
              mail: {
                ...f.mail,
                attachments: f.mail.attachments.map((a) =>
                  a.name === name ? { ...a, ticked } : a,
                ),
              },
            }
          : f,
      ),
    }));
  const removeFile = (path: string) =>
    update((d) => ({ ...d, files: d.files.filter((f) => f.path !== path) }));

  /** Sends the text and the files; what went in leaves the draft, what failed stays with its problem. True when all went in. */
  const add = async (): Promise<boolean> => {
    const d = draft;
    const text = d.text.trim() ? d.text : null;
    // A mail that could not be read stays in the composer with its problem.
    const going = d.files.filter((f) => !mailFailed(f));
    if ((!text && going.length === 0) || busy.current) return false;
    busy.current = true;
    const note = d.note.trim() || undefined;
    const model = d.model ?? undefined;
    trackBrainAdd({
      text: !!text,
      files: going.length,
      note: !!note,
      ownNotes: going.filter((f) => f.ownNote !== null && f.ownNote.trim())
        .length,
      model: modelKind(brain, d.model),
      overridden: d.model !== null,
    });
    const title = text ? titleFor(d.title, text) : '';
    const rowOf = (f: DraftFile): FileRow => {
      const n = (f.ownNote ?? d.note).trim();
      // A mail file goes in as a mail, whatever type a draft kept for it.
      const type = isMailFile(f) ? 'mail' : f.type;
      const row: FileRow = n
        ? { path: f.path, type, note: n }
        : { path: f.path, type };
      // A mail still being read goes with the ticks Shellie offers (no `attachments`).
      if (f.mail && !('error' in f.mail))
        row.attachments = tickedAttachments(f);
      return row;
    };
    // Main answers a mail with its own result and then one per attachment, so each mail goes in a call of its own:
    // the other files first, together, then the mails one by one.
    const plain = going.filter((f) => !isMailFile(f));
    const batches = [
      ...(plain.length ? [plain] : []),
      ...going.filter(isMailFile).map((f) => [f]),
    ];
    const sendFiles = async () => {
      const out: {
        file: DraftFile;
        result: AddSourceResult | undefined;
        attachments: AddSourceResult[];
      }[] = [];
      for (const batch of batches) {
        const rows = batch.map(rowOf);
        const results = await tryInvoke(
          () => api().invoke('brain:addFiles', ...args(brainId, rows, model)),
          notify,
        );
        if (!results) continue;
        if (isMailFile(batch[0]) && batch.length === 1)
          out.push({
            file: batch[0],
            result: results[0],
            attachments: results.slice(1),
          });
        else
          batch.forEach((file, i) =>
            out.push({ file, result: results[i], attachments: [] }),
          );
      }
      return out;
    };
    setAdding(true);
    const [textResult, fileResults] = await Promise.all([
      text
        ? tryInvoke(
            () =>
              api().invoke(
                'brain:addText',
                ...args(brainId, text, title, d.textType, note, model),
              ),
            notify,
          )
        : Promise.resolve(null),
      sendFiles(),
    ]);
    setAdding(false);
    busy.current = false;
    const textIn = textResult?.ok === true;
    const textStays = !!text && !textIn;
    const sent = new Set<string>();
    let files = 0;
    let mails = 0;
    let attachments = 0;
    for (const { file, result, attachments: more } of fileResults) {
      if (!result?.ok) continue;
      sent.add(file.path);
      if (isMailFile(file)) mails++;
      else files++;
      attachments += more.filter((r) => r.ok).length;
    }
    const filesStay = d.files.some((f) => !sent.has(f.path));
    const failed: string[] = [];
    const info: string[] = [];
    if (textResult && !textResult.ok) failed.push(textResult.message);
    // A refusal names its file, so it is clear which chip stayed and why (an attachment's names its mail already).
    for (const { file, result, attachments: more } of fileResults) {
      if (result && !result.ok)
        failed.push(
          result.message.includes(file.name)
            ? result.message
            : `${file.name}: ${result.message}`,
        );
      // An attachment already in the brain is in it: the mail names that source.
      for (const r of more)
        if (!r.ok) (r.reason === 'duplicate' ? info : failed).push(r.message);
    }
    setProblems(failed);
    const sources = addedOf([
      ...(textResult ? [textResult] : []),
      ...fileResults.flatMap((r) => [
        ...(r.result ? [r.result] : []),
        ...r.attachments,
      ]),
    ]);
    setAdded(
      textIn || sent.size
        ? {
            title: textIn ? title : null,
            files,
            mails,
            attachments,
            sources,
            info,
          }
        : null,
    );
    // Only what this add sent leaves the draft: text typed or files attached while it ran stay.
    const wentIn = textIn || sent.size > 0;
    update((cur) => {
      const textGone = textIn && cur.text === d.text;
      const allIn = !textStays && !filesStay;
      return {
        ...cur,
        text: textGone ? '' : cur.text,
        title: textGone && cur.title === d.title ? '' : cur.title,
        textType: textGone ? 'note' : cur.textType,
        note: allIn && cur.note === d.note ? '' : cur.note,
        files: cur.files.filter((f) => !sent.has(f.path)),
        // Capture with is for one add: once anything went in, the next add starts on the brain's model again.
        model: wentIn ? null : cur.model,
      };
    });
    // The composer folds only when nothing is left in it.
    return draftIsEmpty(
      useStore.getState().brainDrafts[brainId] ?? EMPTY_DRAFT,
    );
  };

  const discard = () => {
    trackBrain('discard');
    clear();
    setProblems([]);
  };

  const setText = (text: string) => update({ text });
  const setTitle = (title: string) => update({ title });
  const setNote = (note: string) => update({ note });
  const setTextType = (textType: SourceType) => update({ textType });
  const setModel = (model: string | null) => update({ model });

  return {
    draft,
    isEmpty,
    problems,
    adding,
    added,
    dismissAdded: () => setAdded(null),
    addFiles,
    setFile,
    tickAttachment,
    removeFile,
    setText,
    setTitle,
    setNote,
    setTextType,
    setModel,
    add,
    discard,
  };
}

export type ComposerState = ReturnType<typeof useComposer>;
