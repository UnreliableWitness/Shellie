# The bots stand across the project's Home

The owner, 2026-12-30: the project's Home looks bad with the bots all lined up on the right. They approved this layout from a sketch.

## What changed

- The Bots band has the full width of the page, under the other bands, with its cards beside each other.
- Sprint (or Issues), Brains and Repositories stand beside each other above it. Up to 1400 px the work is on top with the other two
  beside each other below it; up to 1000 px there is one column.
- A bot's card no longer says what the bot does. The Bots page and the bot's own page say it.

Before, Brains, Bots and Repositories were stacked in one column of 380 px beside a short Sprint band, so most of the page was
empty and the column was long.

## Approaches not taken

- One line per bot in the narrow column: the space under the sprint would stay empty.
- The bots under the sprint in the wide column: the two columns would still end at different heights.

## Verified

Screenshots with made-up data in headless Chrome on macOS, dark: 1536, 1300 and 950 px wide with seven bots, 1920 px with two.

## Known gaps

- Not looked at on Windows or in the light theme.
- With one or two bots the band has empty space on the right.
