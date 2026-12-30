# Every app, database and queue in Azure has a page in the brain

Date: 2026-12-30. Asked by the owner, as the step after `2026-12-30-one-brain-one-door.md`.

## Why

A service or a database had a page only when Application Insights had seen it, so a brain without traffic had none, and a page
could not point at the database it is about. The facts were there, one file per resource, but no page led to them.

## What changed

- **An Azure read writes a page for each** container app, job, web app or function (a service), and for each database, cache, queue,
  storage account, key vault, search service and AI model (a system). Shellie writes them itself, without AI.
- **One page per thing, for all environments**: `orders-dev` and `orders-prod` are both `orders`. It says where it is and links to the
  file with how it is set up. Reading its traffic later fills in the same page.
- A page goes when Azure no longer has the resource in any environment.
- Networks, plans, logs and other plumbing get no page; their files stay. A server gets none when its databases are listed.
- The repository of a service can be said on Sources, under Azure, for each of these apps too. Home counts them in its one row.
- An app that a service calls but that logs nothing is a service now, no system.
- **Skills 35.** A brain with older skills gets no such pages: a colleague's older Shellie would take them out again.

## Known gaps

- Names decide what is one thing. Two different databases called `orders` in two environments share a page, and one thing with
  two names gets two.
- A service is taken to run in the app with its name when there is exactly one such app in that environment.
- Kubernetes, virtual machines and API Management get no page.

## Verified

Tests with a pretend Azure and real git, typecheck and lint. Not run on a real Azure environment or in the app.
