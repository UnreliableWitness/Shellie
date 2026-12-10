# System map: an icon for every kind of part

Asked by the owner on 2026-12-10: "make sure we have icons for all types of things like queue, sql database, cosmosdb, blob storage, ftp and so on". Follows `docs/changes/2026-12-10-system-map-step-2.md`.

## Why

The map had six drawings, one per colour family: every database, queue, cache and storage account was the same cylinder.

## What it does

- 48 kinds of part, each with its own drawing in the design's hand (24 by 24, lines only, coloured by family): what runs (website, API, function, container app, Kubernetes, job, workflow, gateway, AI, ...), what holds or moves data (SQL database, document database, table storage, data warehouse, blob storage, file share, FTP, queue, topic, event stream, cache, search, data pipeline, ...), what guards (key vault, sign-in, firewall, configuration, network), what watches (monitoring, logs, notifications) and what is outside (CMS, ERP, CRM, email, chat, payments, device, outside system, people).
- A page may also write a product's name or another spelling as its `kind`: "Cosmos DB", `service-bus`, "Azure SQL Database", `sftp`, `redis`, "app insights", `apim`. It gets the right drawing and is called by its own name on the card ("Cosmos DB", "Service Bus"). Nearly 500 such names are known.
- A word Shellie does not know keeps the plain square and is shown as written.
- Skills v14: SCHEMA.md lists the kinds, so the agents write the exact one ("document-database", not "database").

## How it works

- `src/renderer/components/system/systemKinds.ts`: the table of kinds (words, family, other names) and `kindInfo(written)`; a cloud's name in front and a plural are ignored when matching. `kindWords` and `toneOf` read it.
- `src/renderer/components/system/SystemIcon.tsx`: one drawing per kind, taken by the kind as written.
- `SYSTEM_KINDS` (`src/shared/systemMap.ts`) is the same list; a test keeps the table, the drawings and SCHEMA.md in step.

## Verified

Unit tests (every kind has words, a family and a drawing no other kind has; 42 product names; unknown words). Seen in a dev app with one part of every kind. `npm test`, typecheck, lint.

## Known gaps

- Pages written before this keep their broader kind (`database`, `storage`) until an agent or a person changes it; the map pass does so only when it reads the part in the code again.
- The list view and the strip show the kind in words, without the drawing.
- Product logos are not used: every drawing is Shellie's own.
