# One ask everywhere, step 6: Stop on a brain's jobs

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A brain job that is running or waiting (an add, a long read, a settle, a lint) can be stopped from its
row, and a stopped job reads as stopped, with Try again; a failed long read leads to its row.

**Spec:** `docs/superpowers/specs/2026-11-28-ask-everywhere-design.md`, "Jobs and wording".

## Global Constraints

- A stopped job is not a failed one: its own status `stopped`, "Stopped. Nothing was changed." (a stopped run's
  output is not committed), no alert colour, and the brain's Health does not count it as a failure.
- Stopping a running job kills its process tree (the existing `signal` of `runWithInput`), releases the brain's
  lock and lets the next job start. Stopping a waiting one only takes it out of the queue.
- The book's sync and background jobs offer no Stop (the book's job is a full sync, as with Try again today).

## Review Focus

- Stop pressed just as the job finishes: one end only (done or stopped), the lock released once.
- Stop on a job whose output was half written to the brain's folder: the folder is put back (not committed).
- A stopped capture: the source stays uncaptured and offers Capture again.
- Two Stops in a row, Stop on a job of a brain that is gone: nothing breaks.

---

### Task 1: main

- `BrainJob.status` gains `'stopped'`. `BrainJobRunner.stopJob(brainId, jobId): boolean`: a queued or paused job
  leaves the queue as `stopped` (`endedAt` set); the running one's `AbortController` aborts its run; `execute`
  then marks it `stopped`, does not commit, puts the folder back (`git checkout -- . && git clean -fd` in the
  brain's folder through the existing commit helpers, or whatever `beforeJob`/`commit` use), releases the lock.
- IPC `brain:stopJob(brainId, jobId)`.

### Task 2: the rows

- Activity: a running or waiting job's row has Stop; a stopped one reads "Stopped. Nothing was changed." with
  Try again (the same retry as a failed one). Long reads: a writing row has Stop; a failed one has "Show in
  Activity" that opens Add and scrolls to that job's row. Settle's waiting rows: Stop.

### Task 3: the change note, the app, the review, the release
