Ask the [brain](The-brain) a question when you want an answer with its sources. Read its pages and long reads when you want to understand a subject. You can also read on your phone.

## Find a page or ask a question

The box on the brain's **Home** does both.

- Type a word to find pages. This uses no AI. Press Enter to open the first one.
- Type a question and press **Ask**. An agent reads the brain and answers.

The answer links to the pages it rests on, and shows the time it took and what it cost. You can ask a follow-up, or select text in the answer to quote it. **New question** starts again. Enter sends, Shift+Enter starts a new line.

The agent can only read while it answers. A question stops after 3 minutes. It counts as brain work and under the brain's daily limit.

Your questions stay on your computer, up to 50 for each brain. Colleagues do not see them.

### Ask from a task

A task has a **Brain** tab with the same box. It offers questions such as "What should I know before I start on this?". You can send an answer to the agent in your terminal. That waits when the agent is busy, or when its tab has text you did not send yet.

## Read the pages

The **Read** tab shows the brain as a book, with chapters that Shellie makes. Press Ctrl+K (⌘K on a Mac) to search in it.

| On the page | What it does |
| --- | --- |
| A blue dot | The page is new since your last visit. |
| **Aa** | Changes the text size. |
| **Mark verified** | Says that you checked the page. Only a person can do this. |
| **Settle** | Two sources disagree here: see [Brain structure and health](Brain-structure-and-health). |

## Long reads

A long read is an essay that the brain writes about one subject, from its pages and their sources.

1. Open **Read** and go to **Long reads**.
2. Press **Write** beside a chapter, or type a subject of your own in one line.
3. Wait. Writing takes at most 20 minutes, and you can leave the page.

When the pages under a long read change, press **Update** to write it again. If you had read it, the brain can write you a letter that says what no longer holds.

### Your reading list

The list puts what matters to you first:

1. **For your work this sprint**: about your work items.
2. **Changed since you read it**.
3. **Foundations**: one for each chapter of the book.
4. **Later**: the rest.

**Mark as read** and **Mark unread** keep your place.

### Write them by themselves

**Write long reads in the background, at most two a day** is a switch in the brain's settings. It is off by default. Shellie writes them only while less than half of the daily limit is used.

Shellie can tell you when there is something to read that fits your work. Turn that on or off with **Reading tips** in **Settings**, **Notifications**.

## Read on your phone

Long reads and letters can go to your phone, through a small web server that you or your company runs yourself. There is no shared server for everyone.

The texts are encrypted on your computer before they leave it. The key is made there and travels in the link you scan, so the server cannot read them. Anyone with that link can read everything you send, so do not pass it on.

### Connect your phone

1. Open **Settings**, choose a project, then **Sharing**, and find **Read on your phone**.
2. Fill in the **Server address**, which must start with `https://`, and the **Invitation code**.
3. Press **Connect**.
4. Scan the QR code with your phone.
5. In the settings of each brain you want to read, turn on **Send long reads and letters to my phone**.

Shellie sends changes within about a minute while it is open, and tries again later when the server is away. **Send now** does it at once. **Disconnect** stops it.

### Run the server

You need a computer with Node.js 24 that your phone can reach over https.

1. In a clone of the [Shellie repository](https://github.com/UnreliableWitness/Shellie), run `npm install` and then `npm run reader:build`.
2. Copy `reader/dist` to your server.
3. Set the variables below and start it with `node server.mjs`.
4. Put it behind something that gives it an https address. The server itself speaks http.

| Variable | Default | What it is |
| --- | --- | --- |
| `PORT` | `8080` | The port it listens on. |
| `READER_DATA` | `/data` | The folder for its data. |
| `READER_PUBLIC` | `/app/public` | The folder with the site: `public` from the build. |
| `READER_INVITE` | empty | The invitation code. While it is empty, nobody can sign up. |

An account holds at most 2,000 items and 200 MB, and one item at most 1 MB.

## When it does not work

| What you see | What to do |
| --- | --- |
| "The brain reached today's limit." | Raise the limit in **AI and cost**, **Limits**, or ask tomorrow. |
| An answer misses something you know is there | Check that the source is captured: open **Add** and look for a job that failed or waits. |
| "The reader server could not be reached" | Open the server's address in a browser on the same computer. |
| The invitation code is refused | It must be the same as `READER_INVITE` on the server. |

## See also

- [The brain](The-brain)
- [Brain sources](Brain-sources)
- [Brain structure and health](Brain-structure-and-health)
- [Budgets and limits](Budgets-and-limits)
