# How Shellie looks

Flat shapes, graphite, and a few clear colours, as code is coloured in an editor. This page says which colour and which icon to use. The values are in `src/renderer/styles/tokens.css`; never write a colour in a screen's own styles.

## The three looks

A person picks one in Settings › Appearance. Each has a light and a dark side.

| Look | What it is | Where |
| --- | --- | --- |
| **Calm** (default) | Graphite, one blue, round corners | `tokens.css` |
| **Loud** | Calm, with a band of colour behind each page's title, and titles in Geist Mono | `look-loud.css` |
| **Classic** | The warm greys and square corners from before 2027 | `look-classic.css` |

A look changes colours, corners, the title's font and the bands. It never changes layout, words or behaviour. A new screen built from the tokens has all three looks at once.

## Colours

- **One blue for actions** (`--accent`): the main button, links, what is selected. Text on it is `--on-accent`, which is dark in the dark theme.
- **Green, amber, red** say how something is doing, never decoration. Say it in words too.
- **White text on a strong fill** (a delete button, an avatar) is `--on-fill`.
- **Colours of Azure DevOps and GitHub** (kinds of work item, states) stay theirs.

### Areas

Each part of Shellie has a colour. Its item in the left bar has it when selected, and in Loud the band does too. `src/renderer/area.ts` says which page is in which area.

| Area | Colour | Pages |
| --- | --- | --- |
| work | blue | My work, Home |
| sprint | yellow | Sprint |
| brain | violet | The brain, dreams |
| bots | green | Bots |
| cost | cyan | AI and cost, Week |
| none | graphite | Tasks, Settings, setting up |

In Loud a page without the shared page header has no band: a task, the live view, Get started and Add project.

Text on an area's colour is `--on-area`, or `--on-area-soft` for the quieter words.

## Icons

- **A tile is for a thing**: a brain, a bot, a dream, the sprint. Graphite square, near-white symbol, a grey second part, one accent. Use `ThingTile`, or the bot's own icon.
- **A line icon is for a small control**: add, close, refresh, a chevron. Use the Fluent icons that are there.
- No gradients, shadows or pictures in an icon. A tile must be readable at 16 pixels.
- Tiles are the same in all looks and themes.

## Shapes and type

- Corners come from `--radius*`. Do not write a number.
- Text is in the system's own font (`--font-ui`); code, ids and amounts in tables are in `--font-code`. Only Loud's page titles are in Geist Mono.

## What cannot read CSS

The terminal, the editor, the brain's sky, the splash and the Windows title bar have their own colour sets per look (`usePaint` in `src/renderer/look.ts`, `src/main/windowChrome.ts`). The live view is dark in every look.

## Checks

`src/renderer/styles/tokens.test.ts` holds text to a contrast of 4.5:1 and charts to 3:1, in every look and theme. Add a pair there when you put text on a new colour. Look at a new screen in Calm and Loud, light and dark, and at 960×600.
