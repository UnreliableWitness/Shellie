A source is what the pages of a [brain](The-brain) rest on: a document, a mail, a transcript, your team's wiki, or facts about what runs in Azure. Use this page to add a source, connect one that stays up to date, or take one out again.

## Add text, files and mails

1. Open the brain and choose **Add**. You can also drop files on **Home** or anywhere on **Add**.
2. Type or paste text, or press **Attach files**.
3. Add a **Note for the agent** if it needs to know something about the files, such as who was in the meeting.
4. Press the blue button at the bottom. It starts with "Add" and says what goes in.

Shellie turns each file into Markdown, keeps the original beside it, and starts a capture: an agent reads it and writes what matters into the pages. The same file or mail is not added twice.

### Files it takes

| Kind | Extensions |
| --- | --- |
| Documents | `.pdf`, `.docx`, `.pptx`, `.xlsx` |
| Drawings | `.drawio` |
| Transcripts | `.vtt` |
| Text | `.md`, `.txt`, `.xml` |
| Mails | `.eml`, `.msg` |

It does not take `.doc`, `.ppt`, `.xls`, `.csv` or a picture on its own. Save an old Office file in the new format first. Put a picture in a document to bring it in.

| Limit | Amount |
| --- | --- |
| Pictures taken from one file | 60 |
| PDF pages drawn as a picture | 20 |
| Excel, for each sheet | 500 rows and 50 columns |

A scanned PDF without a text layer and without pictures that Shellie can read is refused: "No text layer and no images; needs OCR". Run text recognition on it first.

### Mails

Drop a mail you saved from your mail program. A card shows the subject, sender, date and attachments. Tick the attachments that should go in.

- A mail inside a mail does not go in. Save it and drop it on its own.
- Small pictures, such as the logo in a signature, are hidden.
- Agents are told to write roles on the pages, not names and addresses. The mail itself does stay in `sources/`, so everyone with the brain can read it.

### Secrets are refused

Shellie looks for passwords and keys in everything you add: private keys, tokens of well-known services, connection strings, passwords in addresses and more. If it finds one, the file does not go in and you see which file and line. Take the value out and add the file again.

This check knows common shapes of secrets. It cannot recognize every password, so look yourself too. Text from a followed wiki is not refused: Shellie only warns about it.

## The Sources tab

The **Sources** tab shows everything that flows into the brain, how fresh it is, and what needs you. It has three groups:

- **Written knowledge**: the wiki, files and notes you add, dreams, and colleagues.
- **The work**: sessions of tasks, work items and pull requests.
- **The running system**: Azure.

**Refresh all** brings the wiki, a shared brain and Azure up to date. It uses no AI.

## Follow your team's wiki

A brain can follow one wiki. Shellie copies its pages into the brain and refreshes the copy once a day while it is open. Copying uses no AI. To write the changes into the brain's own pages, run **Sync**, or turn on **Sync after a refresh**.

| Your project is in | You can follow |
| --- | --- |
| Azure DevOps | A wiki of the project, or Confluence |
| GitHub | Confluence |

The wiki of a GitHub repository cannot be followed.

### A wiki in Azure DevOps

1. Open **Sources** and choose the wiki.
2. Choose **Azure DevOps**, then the **Wiki**.
3. At **Root page**, keep **Whole wiki** or choose a page. You then get that page and what is under it.
4. Press **Follow this wiki**.

Your token needs the right **Wiki (Read)**: see [Connections and sign-in](Connections-and-sign-in).

### Confluence

Shellie reads Confluence Cloud only: a site address that ends in `atlassian.net`.

1. Choose **Confluence**.
2. Fill in the **Site address**, your **Email** and an **API token**. **Create a token at Atlassian** opens the page where you make one.
3. Press **Connect**.
4. Choose the **Site**, the **Space**, and where to **Start at**.

Shellie only reads with the token and keeps it encrypted on your computer. Pages that only some people may view are left out. Everyone who shares the brain can read the copy, also people without a Confluence account. In a shared brain only the keeper chooses this.

If many pages disappear at once, Shellie asks before it removes them. Choose **Check the sign-in** when you did not expect it.

## Read from Azure

Shellie can write down what runs in your Azure environments: one file for each resource, read with your own sign-in and without AI.

You need the Azure CLI, and you must be signed in with `az login`.

1. Open **Sources** and choose Azure.
2. Press **Add environment**.
3. Give it an **Environment name**, such as production, and choose the **Subscription** and the **Resource groups**.
4. Press **Save environment**, then **Read now**.

After that Shellie reads it daily while it is open. It reads only, and it keeps secrets by name only. Everyone with the brain can see every environment.

Some kinds of resources are read in detail, such as Container Apps, App Service, API Management, Service Bus, SQL, Storage and Key Vault. Others get a general read.

### Traffic

Turn on **Read its traffic** to add which services run, what they call, how often, how long it takes and what fails. Shellie asks Application Insights for this. It is off until you turn it on, and it asks once more for an environment that looks like production.

- It looks back 30 days. The figures are of the last 7.
- It asks for names and figures, not for texts, addresses with values in them, or people.
- "Not seen" means there was no traffic in that time. It does not prove that something is unused.

Under **Services and their code** you say which repository each service is made from. The [live view](Live-view) uses that too.

## Take a source out

1. Open the source in **Read**.
2. Press **Remove…**, then **Remove source**.

The original and its pictures go too, and a job takes what it said out of the pages. The brain's git history still has the old files. Pages copied from a wiki cannot be removed one by one: change them in the wiki, or follow another part of it.

## Scrub a value

If a password did get in, change that password first. Then:

1. Open **Add**, and in **Health** press **Scrub a value…**.
2. Type the value, at least 6 characters.
3. Press **Redact everywhere**.

Shellie replaces the value with `REDACTED` in the text files and file names of the brain.

It does not change pictures or other binary files, and it does not look in files larger than 20 MB. Old versions in the git history keep the value, and so do copies that colleagues already have. That is why you must change the password itself.

## See also

- [The brain](The-brain)
- [Brain structure and health](Brain-structure-and-health)
- [Privacy and security](Privacy-and-security)
- [Secrets](Secrets)
