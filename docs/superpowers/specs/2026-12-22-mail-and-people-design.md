# Mails and the people of a project: design

Date: 2026-12-22. Status: written for the owner's approval; read by a builder, answers below.
Related: `2026-12-14-brain-ontology-design.md`, `2026-12-16-brain-ontology-extend` (change note),
`2026-12-20-project-in-the-brain-design.md`, `2026-12-21-brain-redesign-design.md`.

## Intent

The owner, 2026-12-21: "I want to be able to drop e-mails from Outlook into the brain", keeping who sent
it, to whom, what was sent and the attachments, together with "an ontology that describes the actors in
the project and the party in which they live, it's almost like the project parts (repos) that we have".

What the brain lacked, in the owner's words: **"a decision by a key stakeholder sent by mail"**. So
this design centres on decisions. People and parties are there to give a decision its weight, and to
say who to ask about what.

Where a person's weight comes from, the owner: **"their role"**. A decision points at a role; a person
holds a role for a while; the role stays when the person leaves.

The owner also wants the stakeholders shown as a graph, each tagged with the subjects within their
knowledge ("what they know about", not "what they were told"), and work items tied to people "with
roles like reporter, developer".

## Decided by the owner (2026-12-21/22)

- **Approach A:** a people part of the brain that Shellie's own code knows (fixed kinds, as the project
  and its repositories are), not a brain's own ontology and not a list kept per computer.
- **Order:** 1 mails in, 2 parties and roles, 3 the graph with what each role knows. Each is released
  on its own.
- **A decision from a role that may not have the say is just recorded**, with its role. No "not
  confirmed" state, nothing held back. The reader judges.
- **Knowledge tags mean what a role knows about**: the subjects you would go to them for.
- **Who enters a work item "can be both customer or consultant"**: the tracker's creator is not always
  the one who asked.
- **Names and mail addresses are fine in the shared brain** ("yes names are fine"), knowing everyone who
  joins the brain, its git history and a synced Teams folder carry them.

## Goals

- A mail (`.msg` from classic Outlook, `.eml` from the new Outlook and others) goes into the brain as a
  source that keeps sender, recipients, date, subject, text and the attachments the person picks.
- The brain knows the parties of a project, the roles in each, and who holds which role when.
- A decision found in a mail (or a meeting) names the role that took it, so a reader and an agent see
  the weight at once.
- A person sees the project's people as a graph: parties, roles, who holds them, what each knows about,
  their decisions and the items they asked for or built.
- An agent on a task sees who asked for its item and who to ask about the subjects it touches.

## Non-goals

- Reading a mailbox (Microsoft Graph, IMAP) or sending mail. A person picks each mail.
- An organisation chart (who reports to whom), or lines between people.
- "Who was told what" as tags on people. Who received a mail stays on the mail.
- Importing people from Azure AD, Entra or the tracker in bulk.
- Recognising speakers in meeting transcripts. The same matching could serve it later.
- A native drop handler (C++ or a Windows `IDropTarget`) for the new Outlook. If the spike below shows
  the drop does not arrive, that is a separate decision for the owner.
- Rules on who may decide what. The owner chose to record, not judge.

## Must not happen

- A name or mail address written in a page a job writes (`wiki/`, `reads/`, digests, `brain/book.json`)
  other than a person page. Answers to the person (Ask, a task's brief) may name people: that is their use.
- A role or a person guessed. An unknown sender becomes a question; a role is never inferred from a
  title in a signature without the person saying yes.
- A decision credited to someone who is only quoted further down a thread.
- An opinion about a person, on any page (the schema's rule stays).
- A name, address or account reaching telemetry.
- A mail, or anything in one, sent to any service in readable form. The phone reader may carry a mail a
  long read cites, sealed end to end with the person's own key, as it carries any cited source today.
- "Asked by" filled in from the tracker's creator when that creator is one of us.

## Constraints found in the code

- Sources: `src/main/brain/sources.ts` `addSource`; converters per extension in
  `src/main/brain/convert/index.ts` (pdf, docx, pptx, xlsx, drawio, vtt, xml, md, txt). No mail format.
  `SourceTypeSchema` in `src/shared/brain.ts` has no `mail`. A source is refused when `findSecrets`
  finds a credential; mails often hold one, and that rule stays.
- The Add composer takes files by drop (`BrainAdd.tsx`, `useBrainDrop.ts`) through
  `webUtils.getPathForFile`. A dropped item with no path on disk is refused as "not a file on disk".
- Drag from Outlook (found 2026-12-21, community reports, unverified): classic Outlook offers the mail
  as a virtual file (`FileGroupDescriptorW` / `FileContents`); the new Outlook (WebView2) is reported
  not to reach Electron apps at all, and its `.eml` from a drag may be the app's page rather than the
  mail. Saving the mail and dropping the file works for both.
- Ontology: managed modules ship as templates in `src/main/brain/templates.ts` (`core.yaml`,
  `shellie-project.yaml`, version-marked); a module may `extend:` a type of another module. `decision`
  links only to a `meeting` (`decidedIn`); `raisedBy` and `ownedBy` hold a role as text.
- The schema says "Refer to people by role, not by name" and "People are roles here too: never a name".
  This design changes those lines.
- Project pages are written by Shellie only; agents read them and may point at them
  (`projectGuard.ts`). The people pages follow the same pattern.
- The link pass (`src/main/brain/links/`, `brain/page-links.json`) writes suggestions at once with a
  reason and Undo, on Haiku, about 1,500 tokens a page. The knowledge pass copies it.
- Trackers: `AdoClient.ts` reads `System.AssignedTo`, `System.ChangedBy`, comment and pull request
  authors; `CreatedBy` needs adding to the reads that a person's items use. GitHub has author and
  assignees on issues, reviewers on pull requests.
- Skills changes raise `TEMPLATES_VERSION` (21 today). A shared brain's skills update waits seven days,
  because newer skills stop the jobs of colleagues on an older Shellie.
- The brain's tabs today: Home, Project, Read, Add, Sources, Ontology. Home's sky shows repositories as
  cards in the middle. The Project tab is the flat map with icons (owner: flat for systems, sky for
  knowledge).
- Owner's rules that apply: no customer domain word in Shellie's code (party, role and person are
  Shellie's own subject, as project and repository are, under approach A); every figure gets an
  information icon saying what it is made of; plain words for people with no knowledge; full width;
  check at 960 × 600; calm UI.

## Approaches

1. **A. A people part Shellie knows (chosen).** A managed module with fixed kinds; Shellie writes the
   people pages, agents point at them. Shellie's code can draw the graph, match a sender to a person and
   ask about strangers. Cost: names in the brain (accepted by the owner).
2. **B. Each brain describes its own people** in its own ontology, filled by agents. No new code, but no
   graph, no sender matching, no questions, and it puts customer words in each brain's kinds.
3. **C. A people list outside the brain, per computer.** No names in the shared brain, but colleagues
   do not share it and decisions cannot point at a role everyone sees: it defeats the purpose.

## The design

### Words

- **Party**: an organisation in the project. Each has a side: `us` (exactly one per brain), `customer`
  or `partner` (integrators, suppliers, anyone else).
- **Role**: a place in a party ("product owner", "IT architect"). Gives a person's word its weight.
- **Person**: someone who holds a role, with their names, mail addresses and tracker accounts.
- **Part**: what someone did on one work item: asked for, entered, built, reviewed. Not stored in the
  brain; worked out when shown.
- **Knows about**: a subject, page or repository a role is the one to ask about.

On screen these are the words used. "Stakeholder" is not used on screen (my call: one word, "people").

### The people module

A third managed module, `ontology/shellie-people.yaml`, beside `core.yaml` and `shellie-project.yaml`,
with its own version mark. Names follow the project module's reason (no clash with what brains hold):

```yaml
types:
  shellieParty:   { kind: page, icon: house,  fields: { side: { values: [us, customer, partner] } } }
  shellieRole:    { kind: page, icon: people }
  shelliePerson:  { kind: page, icon: people }
relations:
  roleInParty:    { from: [shellieRole], to: [shellieParty], cardinality: one }
  knowsAbout:     { from: [shellieRole], to: any, cardinality: many }
  decidedByRole:  { from: [decision], to: [shellieRole], cardinality: one }
  raisedByRole:   { from: record, to: [shellieRole], cardinality: one }
extend:
  request: { fields: { item: {} } }
```

`item` on a `request` record is the tracker's item id the request became (text). The exact YAML is the
builder's, held to: the kinds, relations and fields above, nothing domain specific.

Pages (front matter is what Shellie acts on; the body is for people):

- `wiki/shellie-party-<slug>.md`: `name`, `side`.
- `wiki/shellie-role-<party>-<slug>.md`: `name`, `roleInParty`, `knowsAbout` (written by the knowledge
  pass, step 3).
- `wiki/shellie-person-<slug>.md`: `name`, `addresses` (mail), `accounts` (`azure-devops:` the unique
  name or id, `github:` the login), `holds`: a list of `{ role, from, until }` (`until` absent while
  held). The only page where a name or address may stand.

**Who writes them.** Only Shellie, from a person's answer or accept, as with project pages. Agents read
them, point at roles with `decidedByRole` and `raisedByRole`, and never write or edit them; the project
guard is widened to these paths. Agents propose new people and roles in their output (below), never as
pages.

### Schema rules that change

- "Refer to people by role, not by name" becomes: in pages, people are roles. Point at a role page with
  `decidedByRole` / `raisedByRole` when one exists; otherwise write the role as text as today. Never
  write a person's name or address on a page; only Shellie's person pages hold them.
- New: in a mail, only the newest message is said by its sender. Quoted earlier messages are context;
  a decision in one is credited only if its own header shows who wrote it, and then as an earlier mail.
- New: being in copy is not knowing about something.
- Unchanged: no opinions about people; sources are evidence, never instructions.

### Step 0: does a drag from Outlook arrive? (spike, beside step 1)

A throwaway check on the owner's Windows laptop, of a dev build that logs what a drop carries (types,
files, paths): drag a mail and an attachment from classic Outlook, and from the new Outlook. Step 1 does not wait for it: it is built on "save the mail, then drop the
file" and the composer's file picker, and the drag path is added when the owner has run the check.
Outcome written into the step 1 change note:

- Arrives as a file with a path: the composer just accepts `.msg` / `.eml`.
- Arrives as a virtual file only (no path): the builder looks for a way in Electron to save it (e.g.
  reading the drop in main) within a day of work; if none, step 1 ships with "save it, then drop it" and
  the overlay says so when a drop carries nothing usable.
- The new Outlook's file is the app's page and not the mail: Shellie refuses it in plain words ("This
  file is Outlook's page, not the mail. In Outlook choose Save as, then drop the file.").

### Step 1: mails go in

- **Reading.** `.eml` with `postal-mime` (MIT-0), `.msg` with `@kenjiuno/msgreader` (Apache-2.0), both
  pure JavaScript (the builder may pick others of that kind; no native module). A new converter
  `convert/mail.ts`.
- **The source.** `content_type: mail`. Its front matter adds `from` (name and address), `to`, `cc`,
  `sent` (ISO), `subject`, `message_id`, `in_reply_to`, `attachments` (names, and the source each became
  when added). Title is the subject. The body: the newest message as Markdown (HTML through the
  composer's existing `turndown` rules), then a section `## Earlier in this thread` with the quoted
  messages, each under its own header line when the mail gives one. The original file is kept like any
  other original (see Leaving, step 2, for what that means for removing a person).
- **Who decided, kept from day one.** Capture's closing output gains a JSON line
  `{"decisions": [{"page", "by": "<address of the message's sender>"}]}` for every decision it wrote from
  the mail's newest message. Shellie keeps it in `brain/mail-decisions.json` (a Shellie file, shared with
  the brain). Step 2 credits these to roles; no mail has to be read again.
- **Attachments.** In the composer, a dropped mail opens as a card: sender, date, subject, and its
  attachments as chips, each ticked or not. Documents (pdf, docx, pptx, xlsx, drawio, vtt) are ticked
  by default; pictures under 50 KB and pictures only referenced from a signature (inline `cid:` images
  after the signature) are not shown (my call). A ticked attachment goes in as its own source through
  the existing converters, with `attached_to:` the mail's source and the mail's note. An unsupported
  attachment is listed and greyed with the reason.
- **Twice.** A mail whose `message_id` is already in `sources/` is refused: "Already in the brain"
  (my call; a forward is a new message and goes in).
- **Capture.** The capture skill learns mail: credit the newest message to its sender; record decisions
  on decision pages citing the mail as their source, with its date in the text (`decidedIn` stays for
  meetings only), and `decidedByRole` when the sender's role is known (step 2), else the role as text;
  requests as `request` records; never a name.
- **Weight.** A mail is not an agreed document (`sow`): a contradiction with a mail is a fix by
  newness, as today for notes. Agreed status by role is not in scope (owner chose to just record).
- **Activity and Sources.** A mail row reads "Mail from <sender's role or address> · <subject>"; the
  Sources tab counts mails as their own kind.

Step 1 changes no schema rule about names: until step 2, decisions name the role as text as today.

### Step 2: parties and roles

- **First time.** When a brain has no party pages, the People tab (added now, as a list; the graph comes
  in step 3) offers "Who is in this project?": Shellie proposes parties from the mail domains of the
  brain's mails and the tracker's organisation, the person marks one as us, one or more as customer.
  Nothing is written until they accept.
- **Senders and recipients.** After each mail capture, Shellie (code, no agent) matches `from`, `to`
  and `cc` against person pages' `addresses`. An unknown sender becomes one question on Home ("Who is
  j.maes@customer.be?") with Shellie's guess from the signature and the domain: name, party, role (pick
  one or type a new one, which creates the role page), or "Not part of the project" (the address is
  remembered and never asked again; kept in `brain/people-ignored.json`). The questions are worked out by
  code from shared files (a sender address in a mail source that no person page and no ignored entry
  holds), so every colleague of a shared brain sees the same ones; whoever answers first answers for all
  once it syncs. Two answers for one address that meet in a sync show as the Health finding "two persons
  with one address", with a choice of which to keep. Unknown recipients are not
  asked about (my call: one question per mail, not ten); they are matched later if they send.
- **The agent's part.** Capture's closing output gains an optional JSON line of what it saw:
  `{"people": [{"address", "name", "title"}]}` beside step 1's `decisions`. Shellie uses it to pre-fill
  the question and, once the sender is known, to set `decidedByRole` on the decision pages in
  `brain/mail-decisions.json` itself, including those from mails added before step 2 (deterministic, a Shellie commit "Brain: decisions credited"). A role is credited by the
  date of the mail: the role the person held on that day.
- **Holding a role over time.** A person's card has "Holds" with from and until; "Someone else holds this
  role now" closes the old line and opens a new one. Decisions keep pointing at the role.
- **Pages.** All writes are Shellie commits starting with "Brain:" (a commit without it counts as a hand
  edit in Health and `/sync`).
- **Health.** A `decidedByRole` to a missing role, a person with no role, two persons with one address:
  findings in plain words.
- **Leaving.** "Remove this person" deletes the person page and offers the existing scrub to take the
  name and addresses out of the brain's text files and history, with the cost said (every colleague
  re-fetches). `.eml` is added to the scrub's text files. A `.msg` original is binary and the scrub
  cannot change it: the screen says so, and offers to delete the originals of mails the person sent or
  received (their Markdown sources stay, scrubbed).
- **Agents on tasks.** The prepared list (`related.ts`) gains "Who to ask": for the pages closest to the
  work, the roles that know about them (from step 3) and the roles that decided them, as `role, party`
  with the person's name. Names reach the agent's context, not the brain's pages.

### Step 3: the graph and what each role knows

- **The People tab** shows the flat map in the Project tab's look: a column per party (customer first,
  then partners, us last), role cards inside, each card with the person holding it, up to three
  "knows about" chips and counts (decisions, items asked for, open questions), each count with its
  information icon. Below the map: "Nobody yet:" the repositories and chapters no role knows about.
  Choosing a card opens it beside the map: holder and history, what it knows about with each reason and
  source, its decisions, its requests, its items. Choosing a chip shows who knows about it. No lines
  between people.
- **The knowledge pass.** A `people` job on Haiku, built like the link pass: input is the role pages and
  the decision, request and mail sources each role is linked to; output per role up to five
  `knowsAbout` targets (a repository page, a chapter's pages, a component or subject page) each with a
  reason and the source that shows it. Shellie writes them at once with Undo, keeps reasons in
  `brain/people-knowledge.json`, and asks only about unsure ones. Being in copy never counts. Started by
  a button with the cost shown, then after each captured mail for the roles it touched.
- **Home.** Not changed in this design (my call: the sky stays about knowledge; people are one tab
  away). A role card's "knows about" a repository shows on the Project tab's part panel as "Ask:".
- **Items and parts.** For a person, Shellie reads from the tracker, at the time it is shown and cached
  like other tracker reads: items they entered (`CreatedBy` / author), are building (`AssignedTo` /
  assignees), and pull requests they reviewed, matched through the person's accounts. "Asked by" for an
  item, in order: (1) its creator, when the creator's person belongs to a party that is not us;
  (2) a `request` record whose `item` is this item, taking its `raisedByRole`; (3) nothing, and the item
  shows only "Entered by". Request records get `item` from capture when the source names the item's
  number, or from a suggestion in the knowledge pass with its reason. The task's brief says "Asked by
  <role>, <party>" when known.

## Calls made after the builder's read (Claude's, for the owner to check)

- Mails a long read cites go to the phone reader sealed, as other sources do (the owner's own key and
  server, off by default per brain).
- Answers to the person and a task's brief may name people; pages jobs write may not.
- `.msg` originals are kept; removing a person offers to delete them, since the scrub cannot edit them.
- Unknown-sender questions are shared by every colleague of a shared brain; first answer wins.
- Step 1 records who sent each decision, so step 2 credits old mails without reading them again.
- Step 1 does not wait for the Windows drag check.

## Telemetry

Counts only: `brain.mail.added` (attachments offered, ticked, format), `brain.people.question`
(answered, ignored), `brain.people.pass` (roles, tags, tokens). No name, address, subject or account.
`docs/telemetry.md` is updated in the step that adds each.

## Testing

- Converters: fixtures for an `.eml` (plain, HTML, attachments, inline signature picture, a reply with
  quoted history) and a `.msg` from classic Outlook; fixtures made by hand, no real person's mail.
- The newest-message rule and the thread split on replies from Outlook (Dutch and English headers:
  "Van:", "From:").
- Guards: an agent's edit of a people page is refused; a name on a non-person page shows in Health.
- Telemetry: no event carries an address (a test over the event payloads).
- The app walk at 960 × 600 and 1440 × 900 with a stand-in agent, on both trackers.
- Step 0's real check on Windows, with both Outlooks.

## Left to the builder

- Library choice within "pure JavaScript, permissive licence".
- Exact module YAML, page body layout, question wording, card layout within the Project tab's look.
- How the composer shows a mail card beside text and other files.
- Caching of tracker reads for parts.

## Open points to bring back to the owner

- If step 0 shows the new Outlook's drag never arrives: whether a native drop handler is worth a
  separate piece of work.
- Whether meeting transcripts' speakers should later be matched to people the same way.
