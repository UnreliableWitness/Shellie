A [brain](The-brain) has a structure: kinds of pages, what each must say, and how they connect. Shellie checks the pages against it, repairs small things by itself, and asks you when two sources disagree.

You need this page when something in the brain waits for you, or when you want it to keep track of something new.

## The structure

The **Ontology** tab holds the structure. An ontology is a list of kinds and relations, such as "a decision" and "a decision replaces another decision".

It works in three steps:

1. You write in plain sentences which kinds of pages there are and what each must say.
2. Shellie compares every page with that. This uses no AI.
3. An agent tags the pages that have no kind yet.

The tab lists **Kinds in this brain**, **Built in, not used here yet** and **Relations**. The built-in kinds cover what most projects need: subjects, decisions, meetings, agreements, components, lessons and more.

### Add or change a kind

Write it on the **Ontology** tab. Shellie checks your text as you type and says what it does not understand. Press **Save** when it is right. Shellie then compares the pages again.

Tagging runs in groups of 15 pages. It uses tokens and counts under the daily limit.

### Let Shellie propose kinds

When a brain has 20 pages, Shellie looks at them and proposes kinds that fit your project. It looks again when 15 more pages changed. **Home** then says "Shellie suggests what to keep track of".

For each proposed kind choose **Keep** or **Drop**, or say that it is the same as one you have. Nothing changes before you accept. To stop these proposals, turn off **Propose an ontology** on the **Add** tab, under **What runs by itself**.

## Health

The **Health** card on the **Add** tab shows when the brain was last checked, how many pages it has, and what is wrong.

### What Shellie repairs itself

**Tidying** repairs pages that miss a part of their header, links that lead nowhere, and pages that are older than a source they name. Shellie does this by itself while **Tidy by itself** is on. **Tidy now** starts it at once.

- **What changed** shows what the last tidying did.
- **Take back** undoes it. Shellie does not try the same repair again.
- After two tries without result, Shellie leaves the problem as it is and says so. **Try again** gives it another chance.

### What waits for you

| You see | Why | What to do |
| --- | --- | --- |
| A conflict | Two sources say something different. | Press **Settle**. |
| A source that is not captured | It was added, but no agent read it yet. | Press **Capture**. |
| A picture that needs another look | Its description may be wrong. | Press **Re-evaluate** or **Open source**. |
| A page that does not fit the ontology | It misses something its kind must say. | Open the page and add it, or change the kind. |
| A page that Shellie could not tag | It was unsure which kind it is. | Choose the kind yourself. |

## Settle a conflict

When a new source says something else than a page does, Shellie does not choose. It keeps both claims and asks you once.

1. Open the conflict with **Settle**, from **Home**, **Health** or the page itself.
2. Read the two claims and their sources. **The agent's read** says what the agent thinks is going on.
3. Choose an answer.
4. Write why, if it helps the next reader.
5. Press **Settle**.

| Kind of conflict | Answers |
| --- | --- |
| Two claims contradict each other | A is right, B is right, both in different contexts, or neither |
| A source changes the agreed scope | Accept the new scope, or keep the agreed scope |

Your answer becomes a decision page. The pages are changed to match it, and the old claim stays as history.

### When you do not know the answer

Choose that you need to ask someone. Write who can answer, use **Copy question** to send it to them, and press **Park**. The name stays on your computer and does not go into the brain. When you have the answer, press **Got an answer**, then **Add answer and settle**.

**Skip for now** leaves the conflict open.

## Chapters and parts

Shellie arranges the pages in chapters once, so you can read the brain as a book. New pages that have no chapter yet are listed under **Not placed yet**.

It can also connect pages to the repositories they are about, so they sit near that part on the map. When it is not sure, **Home** asks you which part a page belongs with.

## When it does not work

- **Nothing happens after a change.** Look at the activity list on **Add**. The brain runs one job at a time, and it may have reached its daily limit.
- **The Ontology tab asks for an update.** The brain's skills are older than this Shellie. Press **Update skills** in the brain's settings.
- **A tidying or tagging job failed.** Shellie waits before it tries again by itself: 6 hours for tidying, 24 hours for tagging. You can start it sooner.

## See also

- [The brain](The-brain)
- [Brain sources](Brain-sources)
- [Ask and read](Ask-and-read)
- [Ways of working](Ways-of-working)
