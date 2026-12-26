# Offers on Home: a feature named once, when it is of use

The owner asked for a better way to guide a person through what Shellie can do (2026-12-26) and chose the first two offers from a drawing.

- Home shows at most one offer: a title, one line, one button and **Not now**.
- **Dreaming**, once a task of the project is finished: only with a brain here, and only while dreaming was never on and nothing was dreamt.
- **The Triage bot**, when items of yours in the current sprint that nobody started have no size (no `size-` tag) and no estimate: only when the project has a brain and no Triage bot.
- Either button is an answer. An answered offer never comes back, in any project (`offersAnswered` in the settings). The next offer waits for another visit to Home.
- No offer shows while Get started has steps left.

The button opens the page where the feature is set up; it starts nothing. The drawing had "Look back once" and "Try it on these 4": dreaming needs the person's tick first, because it sends session text to the model, and a bot is added for the whole team.

The code is `src/renderer/home/offers.ts` (which one) and `src/renderer/components/home/OfferBand.tsx` (how it looks).
