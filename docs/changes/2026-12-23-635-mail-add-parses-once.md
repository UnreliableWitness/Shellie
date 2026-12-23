# A mail is read and parsed once when it is added

Issue #635, branch `agent/issues/635-adding-a-mail-parses-it-twice-and-its-wh`.

Adding a `.eml` or `.msg` read and parsed the file in `brain:addFiles` to pick the attachments, then `addSource` read and parsed it again through `convertFile`, and read it a third time for the hash and the stored original. All of this runs on the main process, so a mail with large attachments paid for it more than once. About 220 lines of mail rules also sat inline in the IPC handler.

## What changed

- `src/main/brain/mailAdd.ts` (`addMail`) holds the mail flow: it reads the file once, calls `readMail` once, and then runs the attachment choice, the secret scan of the hidden parts, the temp folder per attachment and `noteMailAttachments`. It returns the results in the same order as before, the mail's source, the attachments to capture, and the counts for `brain.mail.added`.
- `addSource` takes an optional `mail` (the parsed message) and `buf` (the file's bytes) with a file. `convertFile` takes the parsed mail as a third parameter and converts it without reading the file.
- The handler keeps the skills update, `brain.source.added` for each source (through `addMail`'s `onAdded`), `brain.mail.added` with the same properties, and the capture order: the mail first, or the "waits for skills" line, then its attachments.
- `noteMailAttachments` still reads the dropped file again, on purpose (see `2026-12-22-mail-into-brain.md`, Known gaps).

Nobody should see a difference: results, messages, front matter, events and capture order are the same.

## Tests

- `sources.test.ts`: a mail passed in already parsed gives the same source and the same files as one added the usual way, and is not parsed again.
- `brainHandlers.test.ts`: a dropped mail goes through `readMail` once (before this change it went through twice).
- `mailAdd.test.ts`: a gone file and Outlook's page, a credential in the hidden HTML, and an attachment that was not ticked.

## Not verified

Only unit tests. The app was not run, and nothing was tested on Windows.
