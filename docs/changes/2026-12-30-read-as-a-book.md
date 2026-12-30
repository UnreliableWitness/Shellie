# A brain page is set for reading

The owner, 2026-12-30, on the brain's Read: "I would like this to be really optimized for read". Three parts were proposed and all
three chosen. The third replaces the choice of 2026-11-08 that text fills the width and grows with the window.

## What changed

- **Only the text.** Opening a page folds the contents (the tree and its search) away. **Contents** in the bar above the page brings
  them back, and they fold away again when a page is chosen. On the front page, Recent changes, Log and the list of long reads they
  always stand there. Ctrl+K (⌘K) brings them back with the search. The keyboard goes on in the page, so Space and the arrows scroll.
- **Details behind one button.** The outline, Linked from, Sources, the labels (confidence, verified, updated) and Mark verified stand
  beside the page only while **Details** is open. It stays as the reader left it on the next page. In a narrow window it lies over
  the text. The labels no longer stand under every title in a chapter.
- **Set as a book.** The serif that long reads had, 18 px, in a centred column of 34 em (about 70 characters). **Aa** offers four sizes
  (16, 18, 21 and 24 px), remembered on this computer for every brain. Tables, pictures, code and drawings start at the column's edge
  and may grow to the whole width. A long read has the same column and size; its tables stay within the column.
- The bar (Contents, Back, Forward, the place, Aa, Details) stays in sight while the page scrolls.

A task's Brain tab shows a page as before.

## How it works

`BrainRead` keeps what is open and hands it to the page as `ReadControls`; `ReadBar` is the one bar for chapters, pages and long reads.
`textSize.ts` keeps the size in localStorage. `--text-size` and `--measure` are set on `.brain-read-main`; `--read-size`, which grows
with the window, is now for the lists only.

## Verified

Component tests, and screenshots with a made-up brain in headless Chrome on macOS: a chapter at 1536 and 950 px wide with the
contents and Details open and closed, once in the light theme, a source, and a long read at the largest size.

## Known gaps

- Not looked at on Windows, where the font is Sitka Text and not Iowan Old Style.
- A page that is unsure or has changed since it was verified says so only in Details and on the cards.
