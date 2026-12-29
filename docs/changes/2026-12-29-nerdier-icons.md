# New app icon and bot icons

The owner asked for icons that look more corporate, then for no sea creatures and no shell, and nerdier. There is no spec:
the owner chose from boards of drawings and saw a preview of the real screens.

- **App icon:** the shebang, `#!`, how a shell script starts. Four SVGs in `assets/icon`, rendered by `npm run icons`.
- **Bots:** each kind shows its job as a developer's symbol, on a graphite tile with one accent colour. The app shows the
  SVGs themselves, so they are sharp at every size. The tile is part of the drawing, so `.bot-avatar` has no background.
- **Names:** a bot's page still says `octopus`, `crab` and so on (`BOT_CREATURES`), because colleagues on an older Shellie
  read the same page. On screen a face is called what it shows (`FACE_NAMES`).
- **Four new faces** (`markup`, `lambda`, `binary`, `loop`) say no job. A bot someone makes gets one of these first.
- `docs/screenshots`: the banner and social preview have the new icon; in `bots.png` only the faces were replaced.

What was drawn and turned down is in `assets/ART.md`.

## Verified

The Bots page in dark and light, a bot's form with the face picker and the start screen, in Chrome with example data.

## Known gaps

- An older Shellie cannot read a bot that has one of the four new faces, until it has updated itself.
- Not seen on Windows, nor in an installed app.
- No trademark search was done for `#!`.
- The website, the GitHub App's avatar (`assets/agents/avatar.png`) and `tour.gif` still show the old style.
