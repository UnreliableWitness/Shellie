# Read has no sky any more

The owner, 2026-12-30: "remove the old brain visualisation from the brain read feature. I would like this to be really optimized
for read."

## What changed

- The small copy of the brain's sky is gone from Read: beside the contents of a brain with chapters, and above the pinned pages of
  one without. The sky is on Home, one tab away.
- The contents have the whole width, so a chapter's line about itself fits on one line more often.

`SkyPreview` had no other use and is removed. Opening Read no longer loads three.js. The flat graph (`BrainGraph`) stays: Home shows
it on a computer without 3D graphics.

## Verified

Screenshots with a made-up brain in headless Chrome on macOS, dark, 1536 px wide, with and without chapters.

## Known gaps

- Not looked at on Windows or in the light theme.
- The chapters themselves read as before; what would make them read better is proposed to the owner and not built.
