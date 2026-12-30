# The live view shows how the app is doing

The owner, on the first look at a real project: more comprehensible and more science fiction; and then: git "should only matter when
you're zoomed in on the code level", with "relief and interest" for hot paths and slow calls, so that "you get an idea of the health of
the app".

## What changed

- **Height.** What runs floats above its code, with light from a service down to the code it is made of. Amber light that ends in the
  air: nobody said whose code it is. The more a service is asked, the higher it floats (ten times as much is a step). From close by it
  comes down to where the way to its routes and code begins, as before.
- **Calls.** The more there are, the thicker the line. The busiest path is lit: from the service that is asked most, each time along the
  call made most. A call that takes longer goes slower. Amber: 500 ms or more, or twice what is usual; red: fails more than usual.
- **What stands out** (`src/renderer/live/health.ts`), a list at the right: services and calls that fail more than usual, services that
  are slower or silent, the slowest call and the busiest path. A press goes there. Without figures of now it is made of what is usual.
- **Git is not on the first picture.** Branches, pages of bots and what changed appear close to the code. People, checks, releases, the
  calendar and playing are behind "Show the work". A project of which nothing is known that runs has all of it, as before.
- A service has its state at its side in colour, a system an icon of its kind, and the floor a grid.

## Verified

- Tests for what stands out, the order of it, a circle of calls, and for the work behind its button.
- Looked at in Chrome with a made-up shop: from afar, going to a finding, the work, whose code is said and is not, and without services.

## Known gaps

- "Usually" is a whole day, night included: a service that rests at night can be called silent then.
- The limits (500 ms, twice as slow, 20 requests expected) are a first guess, not measured on a real project.
- A call that waits for a queue or a long job counts as slow like any other.
- Not run by hand in the app, nor on Windows.
