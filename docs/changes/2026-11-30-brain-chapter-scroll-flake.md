# BrainChapter scroll test: wait for the listener

`BrainChapter.test.tsx` › "follows the scroll" failed once on macOS CI (PR #427, which does not touch the brain):
`onReading` was not called with `wiki/two.md`. The chapter attaches its scroll listener in an effect after the
reads land, and the test sent a single scroll event right after the first page's text appeared; on a loaded runner
that event could come before the listener. The test now sends the scroll inside `waitFor` until the listener
answers. No app change. Passes locally repeatedly; lint and typecheck clean.
