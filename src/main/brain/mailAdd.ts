import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddSourceResult, SourceType } from '../../shared/brain';
import { errorMessage } from '../../shared/errors';
import type { GitClient } from '../services/GitClient';
import { NOT_A_MAIL_MESSAGE, type ConvertOptions } from './convert';
import { readMail } from './convert/mail';
import {
  NOT_CHOSEN_REASON,
  attachmentChoices,
  namedAttachments,
  safeFileName,
} from './mailAttachments';
import { findSecrets, secretMessage } from '../secrets/findSecrets';
import { guessSourceType, type MailAttachmentNote } from './sourceFile';
import { addSource, noteMailAttachments, type AddFileInput } from './sources';

/** A mail Shellie could not read at all (gone, broken); never the library's own words. */
const CANT_READ_MAIL_MESSAGE = "Shellie can't read this mail.";
/** Why a ticked attachment stayed out, in plain words, for the mail's front matter. */
const LEFT_OUT_REASON: Record<
  Exclude<AddSourceResult, { ok: true }>['reason'],
  string
> = {
  unsupported: "Shellie can't read this kind of file",
  duplicate: 'Already in the brain',
  'needs-ocr': 'It has no text Shellie can read',
  secret: 'It looks like it holds a password or key',
  error: 'Shellie could not read this file',
};

export type MailAdded = {
  /** What the person reads: the mail's result first, then each ticked attachment's. */
  results: AddSourceResult[];
  /** The mail's source, when it went in; its attachments in `queued`, in order, to capture after it. */
  mail?: Extract<AddSourceResult, { ok: true }>;
  queued: string[];
  /** For `brain.mail.added`: 'ok', 'unsupported', 'secret' or why the mail's source was refused. */
  outcome: string;
  offered: number;
  ticked: number;
  attached: number;
};

/**
 * A dropped .eml/.msg, read and parsed once: the mail, then each ticked attachment tied to it, then what became of
 * each in the mail's front matter. `attachments` are the names the person ticked; absent, what Shellie offered ticked.
 * `onAdded` hears every source added, the mail's and each attachment's, while its file is still there.
 */
export async function addMail(
  git: GitClient,
  brainDir: string,
  file: { path: string; note?: string; attachments?: string[] },
  opts: {
    convert?: ConvertOptions;
    onAdded?: (
      file: string,
      type: SourceType,
      r: AddSourceResult,
    ) => Promise<void>;
  } = {},
): Promise<MailAdded> {
  const name = path.basename(file.path);
  const ext = path.extname(file.path);
  const add = async (
    p: string,
    type: SourceType,
    extra: Omit<AddFileInput, 'file' | 'note'> = {},
  ) => {
    const r = await addSource(
      git,
      brainDir,
      { file: p, note: file.note, ...extra },
      type,
      undefined,
      opts.convert,
    );
    await opts.onAdded?.(p, type, r);
    return r;
  };
  const buf = await fs.readFile(file.path).catch(() => null);
  const msg = buf && (await readMail(buf, ext).catch(() => null));
  if (!buf || msg === null || msg === 'not-a-mail') {
    return {
      results: [
        {
          ok: false,
          reason: 'unsupported',
          message: `${name}: ${msg === 'not-a-mail' ? NOT_A_MAIL_MESSAGE : CANT_READ_MAIL_MESSAGE}`,
        },
      ],
      queued: [],
      outcome: 'unsupported',
      offered: 0,
      ticked: 0,
      attached: 0,
    };
  }
  // The ticks the person left: the names asked for, else what Shellie offered ticked.
  const choices = attachmentChoices(msg).filter((a) => !a.hidden);
  const asked = file.attachments && new Set(file.attachments);
  const going = choices.filter(
    (a) => !a.reason && (asked ? asked.has(a.name) : a.ticked),
  );
  const results: AddSourceResult[] = [];
  let attached = 0;
  const done = (
    outcome: string,
    extra: Pick<MailAdded, 'mail' | 'queued'> = { queued: [] },
  ): MailAdded => ({
    results,
    ...extra,
    outcome,
    offered: choices.length,
    ticked: going.length,
    attached,
  });
  // What the Markdown leaves out (hidden HTML, the plain-text part) is scanned too: the file itself is kept.
  const hidden = [msg.text, msg.html].flatMap((t) => (t ? findSecrets(t) : []));
  if (hidden.length) {
    results.push({
      ok: false,
      reason: 'secret',
      message: secretMessage(hidden, { name, converted: false }),
    });
    return done('secret');
  }
  // The mail's own file waits until its attachments are in: it carries every one of them.
  const mail = await add(file.path, 'mail', {
    mail: msg,
    buf,
    mailAttachments: choices.map((a) =>
      going.includes(a)
        ? { name: a.name, added: true }
        : {
            name: a.name,
            added: false,
            reason: a.reason ?? NOT_CHOSEN_REASON,
          },
    ),
    ...(choices.length ? { keepOriginal: false } : {}),
  });
  results.push(mail);
  // A mail that did not go in takes none of its attachments with it.
  if (!mail.ok) return done(mail.reason);
  const queued: string[] = [];
  const notes = new Map<string, MailAttachmentNote>(
    choices
      .filter((a) => !going.includes(a))
      .map((a) => [
        a.name,
        {
          name: a.name,
          added: false,
          reason: a.reason ?? NOT_CHOSEN_REASON,
        },
      ]),
  );
  const bytesOf = new Map(namedAttachments(msg).map((a) => [a.name, a.bytes]));
  const dir = going.length
    ? await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-mail-'))
    : null;
  try {
    for (const [i, a] of going.entries()) {
      const label = `${a.name} (in ${name}): `;
      // Its own folder, so the source keeps the attachment's real name.
      const tmpName = safeFileName(a.name, i + 1);
      try {
        await fs.mkdir(path.join(dir!, String(i)));
        const tmp = path.join(dir!, String(i), tmpName);
        await fs.writeFile(tmp, bytesOf.get(a.name) ?? Buffer.alloc(0));
        const r = await add(tmp, guessSourceType(tmpName), {
          attachedTo: mail.path,
        });
        if (r.ok) {
          attached += 1;
          queued.push(r.path);
          notes.set(a.name, { name: a.name, added: true, source: r.path });
        } else if (r.reason === 'duplicate' && r.existing) {
          notes.set(a.name, { name: a.name, added: true, source: r.existing });
        } else {
          notes.set(a.name, {
            name: a.name,
            added: false,
            reason: LEFT_OUT_REASON[r.reason],
          });
        }
        results.push(
          r.ok
            ? r
            : {
                ...r,
                message:
                  label +
                  (r.message.startsWith(`${tmpName}: `)
                    ? r.message.slice(tmpName.length + 2)
                    : r.message),
              },
        );
      } catch {
        // One attachment that cannot be written never loses the rest of the batch.
        notes.set(a.name, {
          name: a.name,
          added: false,
          reason: LEFT_OUT_REASON.error,
        });
        results.push({
          ok: false,
          reason: 'error',
          message: `${label}Shellie could not read this file.`,
        });
      }
    }
  } finally {
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
  // The mail's front matter now says what became of each attachment, and its own file goes in only when all did.
  if (choices.length) {
    try {
      await noteMailAttachments(
        git,
        brainDir,
        mail.path,
        choices.map((a) => notes.get(a.name)!),
        // Read again, as docs/changes/2026-12-22-mail-into-brain.md keeps it: a file gone by now leaves what was meant.
        { buf: await fs.readFile(file.path), ext },
      );
    } catch (e) {
      console.warn('[brain] mail attachments not noted', errorMessage(e));
    }
  }
  return done('ok', { mail, queued });
}
