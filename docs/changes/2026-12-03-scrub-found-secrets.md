# Scrub them: redact what Share's secret check found

Asked for: Share stopped the DXP brain at "Possible secrets in these files" (a page of the customer's Azure DevOps
wiki); the only way out was Health's "Scrub a value…", which needs the person to find and paste the secret. The owner
asked for a scrub that does this itself.

## What changed

- **Scrub them** under the Share card's list of files with possible secrets. It calls `brain:scrubFound` with those
  files, then shares again. If nothing is found any more, it says so and does not share.
- **`brain:scrubFound`** (`brainHandlers.ts`): reads each listed file (a path inside the brain only, `brainRel`), takes
  the values the secret check flags in it (`secretValues`), and runs the existing `scrubBrain` for each, longest first:
  each value becomes `REDACTED` in every text file of the brain (the wiki pages the agent wrote from the source too),
  in `Brain: scrub` commits. The values never leave main; the answer is how many values and files. A held shared brain
  folds its unsent commits as Health's scrub does (`afterScrub`, shared with `brain:scrub` now).
- **`secretValues`** (`secrets.ts`): the secret itself per pattern: its value group (the placeholder rule applies as in
  the check), only the token of a `Bearer …`, only the signature of a SAS `sig=`, else the whole match; a private key
  is its whole BEGIN…END block.
- **A scrub needs no sync before sharing** (`needsSync`, `share.ts`): a `Brain: scrub` commit after the last /sync no
  longer queues another paid /sync; it only redacts.

## Decided without the owner

- Scrub them redacts every value the check finds in those files, with no list to pick from: the value is never shown
  (the same rule as the check), and a false positive is cheap to redact.
- Old commits keep the text, as with Health's scrub; Share pushes a fresh root commit, so that history does not go out.

## Verified

typecheck, lint, oxfmt; tests for `secretValues` (values not words, placeholders out, a key block), the handler
(both files redacted, paths outside the brain ignored, nothing found the second time), Share needing no sync after a
scrub, and the card (scrub then share; nothing found). Not run in the app or against the owner's DXP page.

## Known gaps

- A wiki page that changes in Azure DevOps brings the value back on the next refresh; a shared brain then holds its
  pushes ("Held: possible secret in …") and only Health's "Scrub a value…" clears that. A Scrub them on the held line
  would be the same call.
- A secret the check does not recognise is not scrubbed (as before).
