# Mail into the brain (.eml and .msg)

A person can drop Outlook mails (`.eml`, `.msg`) on Brain › Add: the mail goes in as a source with its attachments to tick, and the capture skill reads it.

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
