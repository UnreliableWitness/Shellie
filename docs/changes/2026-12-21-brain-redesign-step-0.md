# Brain redesign, step 0: two repairs

Date: 2026-12-21. Spec: `docs/superpowers/specs/2026-12-21-brain-redesign-design.md` (step 0 of the order of building). Plan:
`docs/superpowers/plans/2026-12-21-brain-redesign-step-0.md`. The mockups of the whole redesign are in `design/mockups/brain-redesign/`.

## What changed

- **A brain that reached its daily token cap goes on by itself the next local day.** Until now its queue stayed paused until someone pressed Resume,
  although the share screen said "it resumes tomorrow". The job runner keeps the day a queue paused on (`Lane.pausedOn`, in place of a flag) and lets it go on another day: when
  a job is added, and on every check of the brain scheduler (`newDay`, every 15 minutes). There is no timer set for midnight, so a computer that slept
  through it goes on too. It holds for every brain with a queue here, also one a colleague keeps.
- **A brain without a wiki can be given one**, on its Sources page, under Azure DevOps wiki: choose the wiki and the root page, "Follow this wiki", and Shellie reads it at once.
  Until now the page said "Choose the wiki this brain follows" and opened a settings page that had no such choice. `brain:update` could do it already.
  A GitHub project says that wikis are for Azure DevOps projects only; a project that is not connected on this computer says so.

## Rulings

- Resume on the same day stays the person's: only a new day lets go of the pause.
- When the new day is over the cap already, the queue pauses again and the run log gets one more "waited".
- On a shared brain any member can choose the first wiki, as `brain:update` allowed already.

## Known gaps

- Changing or removing a wiki that is set, and renaming a brain, come with step 5 of the redesign.
- The queue is kept in memory: a restart while paused still loses it (the passes and the shared brains' pick-up find most of it again).
- Not run for real: a queue left paused over a real midnight; Windows.
