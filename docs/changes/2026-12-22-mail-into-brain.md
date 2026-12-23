# Mail into the brain (.eml and .msg)

Step 1 of three of "mails and the people of a project" (design `docs/superpowers/specs/2026-12-22-mail-and-people-design.md`, plan `docs/superpowers/plans/2026-12-22-mail-step-1.md`). A person drops an Outlook mail (`.eml`, `.msg`) on Brain › Add; it goes in as a source that keeps who sent it, to whom, when, what was said and the attachments the person ticks. Steps 2 (parties and roles) and 3 (the People tab) are not built.

## Why

The owner, 2026-12-21: what the brain lacked was "a decision by a key stakeholder sent by mail". A person's word weighs by their role (step 2); this step gets the mail in, keeps the facts a role can later be read from, and records who sent each decision so step 2 can credit old mails without reading them again.

## What a person sees

- **A mail card in Brain › Add.** A dropped or picked `.eml`/`.msg` takes a whole row of the chip list: the subject, "From <name> · <date> · <size>", Own note and Remove as on a file. While Shellie reads it the card says "Reading the mail…"; a file it cannot read says why in plain words (the new Outlook's dragged page: "This file is Outlook's page, not the mail. In Outlook choose Save as, then drop the file.").
- **Attachments to tick.** "Attachments · 2 of 4 go in", then one grid: documents Shellie reads are ticked; a big picture ("Pictures can't go in on their own yet"), a mail inside the mail ("…save it from Outlook and drop it on its own") and other kinds are greyed with the reason. Signature pictures and pictures under 50 KB are not shown. Add counts them: "Add 1 mail and 2 attachments".
- **Activity** reads "Mail from <address> · <subject>"; an attachment's row says "Attachment of <subject>".
- **Twice**: a mail already in the brain (same Message-ID) is refused with "Already in the brain as …".

## How it works

- `src/main/brain/convert/mail.ts` reads `.eml` with postal-mime and `.msg` with @kenjiuno/msgreader (both pure JavaScript, pinned), turns HTML into Markdown with the composer's rules (moved to `src/shared/htmlToMarkdown.ts`), and splits the thread: the newest message first, then `## Earlier in this thread` with one `###` header per quoted message. The split is cautious on purpose: an Outlook header block counts only after a blank line or a rule and with a third header label (To/Aan/Cc/Subject/Onderwerp); "… wrote:" counts only when what follows is quoted. When unsure, everything stays in the newest message, because crediting words to the wrong person is what the design forbids.
- The mail source's front matter keeps `from`, `to`, `cc`, `sent`, `subject`, `message_id`, `in_reply_to` and `attachments`; each attachment's own source has `attached_to`.
- `brain:mailPeek` gives the card its header and choices (`src/main/brain/mailAttachments.ts`); `brain:addFiles` takes the ticked names, adds the mail, then each attachment through the existing converters with the mail's note, then rewrites the mail's front matter with what became of each attachment (`added` with its `source`, a duplicate pointing at the source already there, or `added: false` with a plain reason) in one commit, "Brain: mail attachments noted". Only then are the captures queued. (Since #635 this flow is `addMail` in `src/main/brain/mailAdd.ts`, which reads and parses the mail once; see `2026-12-23-635-mail-add-parses-once.md`.)
- **The mail's own file** (`.eml`/`.msg`) is kept only when every attachment went in (or it had none). It carries all its attachments inside, so keeping it when one stayed out would put an unticked, unreadable or refused file (a credential, a large video) into git after all. It is then never committed, not even in history; the front matter says it was left out.
- The secret check also reads the mail's plain text and raw HTML, not only the Markdown.
- Pictures pasted in the mail's body (50 KB and more, not after the signature) stay with the mail as its pictures, like a Word file's.
- A brain on skills older than v22 updates its skills before a mail is added; if that fails, the mail goes in without a capture and the person is told it will be captured once the skills are updated.
- `.eml`/`.msg` are always the `mail` type; `mail` is not offered for other files.
- Skills v22: a Mails section in the schema and the capture skill (only the newest message is said by its sender; a decision in a quoted message only by the sender its header shows; being in copy is not knowing; never a name on a page). After a mail's capture the agent prints one line `{"decisions": [{"page", "by"}]}`; main takes it out of the result before anything shows it and keeps it in `brain/mail-decisions.json` (Shellie's file, denied to both agents, merged by page on sync, scrubbed like the rest). `by` must be an address on the mail and `page` an existing `wiki/decision-*.md`.
- Telemetry: `brain.mail.added` (format, outcome, buckets of attachments offered, ticked, added); never an address, subject or name (a test checks every event of a real add).

## Rulings (Claude's, for the owner to check)

- Attachments point at their mail (`attached_to`); the mail lists each attachment with its outcome.
- Each attachment is captured as its own job, with the mail's note.
- Pictures can't go in on their own yet, so a big picture attachment is shown greyed; a mail inside a mail too.
- The decisions line also lists decisions from quoted earlier messages, credited to their own sender, as long as that address is on the mail.
- The mail card takes a whole row; dates use the app's own format.
- The composer sends each mail in a call of its own (its results are the mail and then its attachments).
- The drop log for step 0 is a file written only with `SHELLIE_DROP_LOG=1`, and works in an installed build.
- The Sources tab had no counts per kind, so nothing was added there.
- A mail's own file is kept only when all its attachments went in (see How it works).
- An older CSS leak (#234) took the border off the composer's file chips; it is scoped back to the page head, and the page-head tags are pixel-identical to before.

## Verified

- `npm test`, `npm run typecheck`, `npm run lint` (three files outside mail code timed out under load and passed alone); a review per task, a whole-branch review, one fix wave and its review.
- Screens in a page that mounts the real app with a fake main (every state of the card, Activity), at 1440 × 900 and 960 × 600, dark and light; the Read view's page-head tags compared with the branch's start, pixel for pixel, in both themes.

## Never seen for real

- A `.msg` saved by real Outlook (the fixture is made with msgreader's own writer); Exchange senders without an SMTP address; bodies stored only as RTF.
- Windows, and a drag straight from either Outlook (step 0 below).
- A real agent capturing a mail and printing the decisions line.
- The flow in the running app with a real brain: the walk used a fake main.

## Known gaps

- If the app quits between a capture's commit and its end, that mail's entry in `brain/mail-decisions.json` is lost.
- Two machines adding the same mail before a sync get two sources.
- An older Shellie on a shared brain does not know `content_type: mail`: mails are invisible there.
- The scrub reads `.eml` as text but cannot see text inside quoted-printable or base64 parts; step 2's "Remove this person" must decode first or offer to delete the original.
- A saved read error on a card is not retried; Remove and add the mail again.
- After an add where the mail went in, the composer folds even when an attachment was refused; the refusal shows in the result lines only until it folds, and stays in the mail's front matter.
- Brains get no `.gitattributes`, so on Windows git may store a mail's line endings as LF (the app's own repository now marks `*.eml -text`, `*.msg binary`).
- Which body picture is a signature is a heuristic.
- Left from the last review, on purpose: the step that notes what became of the attachments reads the dropped file again, so a file Outlook already removed leaves the front matter saying what was meant; a mail that waited for a skills update is not captured by itself afterwards, although its line says it will be; the signature end does not know Outlook desktop's reply markers, and a table cell holding only `--` counts as one, so pictures in quoted messages after it are left out; the device names `CONIN$`, `CONOUT$` and `COM¹`-`LPT³` are not renamed; with the drop log on, dragging text into a field on the Add page does nothing.

## How to check a drag from Outlook

Dragging straight out of Outlook is the one path the tests cannot reach: Outlook may hand over a virtual file, with no real path on disk. The drop log records what each drop held, so the owner can see what Windows does. It is written only when the app is started with `SHELLIE_DROP_LOG=1`, and it works in an installed build.

1. Quit Shellie completely (also from the tray, and check Task Manager).
2. Open PowerShell and start Shellie with the variable set. The installed exe is `$env:LOCALAPPDATA\shellie\Shellie.exe` (the Squirrel launcher; the newest copy is also in `$env:LOCALAPPDATA\shellie\app-<version>\Shellie.exe`):

   ```powershell
   $env:SHELLIE_DROP_LOG = 1
   & "$env:LOCALAPPDATA\shellie\Shellie.exe"
   ```

3. Open a project's brain and go to **Add**.
4. With **classic Outlook**: drag one mail from the message list onto the Add page. Then open a mail that has an attachment and drag the attachment itself (from the reading pane or the open mail) onto the Add page.
5. Quit Shellie, start it again the same way, and repeat step 4 with **new Outlook** (the one with the "New Outlook" switch on).
6. Send the file `%APPDATA%\Shellie\drop-log.txt` (Shellie's data folder is `Shellie`; paste `$env:APPDATA\Shellie\drop-log.txt` in Explorer's address bar). Write beside each line which drop it was (classic or new, mail or attachment).

Each drop is one line: the time, `types` (what the drop said it held), `items` (kind and type of each, read before the files), `files.length`, and for every file its extension, size in bytes and whether Shellie got a real path for it (`path=yes` or `path=no`). Never a file name or path. Without the variable nothing is written or sent.
