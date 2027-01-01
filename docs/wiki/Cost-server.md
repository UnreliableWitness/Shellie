A cost server collects the AI cost of everyone in a company in one place, and can set each developer's monthly budgets. You need it only when more than one computer has to be counted. Without it, all cost figures stay on your computer.

It is off until you connect one. Your company runs the server; Shellie only talks to it.

## Connect

You need the address and the company key from the person who runs the server.

1. Open **AI and cost** › **Prices** and go to **Cost server**.
2. Choose **Connect a cost server**.
3. Fill in **Server address**, **Email** and **Company key**. The address must start with `https://`. Plain `http://` works only for a server on your own computer.
4. Choose **Test and connect**.

You then see who you are connected as, when records were last sent, and how many are waiting. The key is stored encrypted on your computer.

## What is sent

One record per AI request:

- the agent, provider and model, the time and the token counts
- the price in dollars and euros, and which price was used
- whether it is billable
- the task, organization, project and repository, and the work item's id, title and type
- your email and the version of Shellie

Never prompts, answers, code or file paths.

| Work | Sent |
| --- | --- |
| Agents in tasks | Yes |
| Agents outside a task | Yes, without a task or with only the repository |
| Bots | Yes, with the work item, or under the project |
| The brain's own jobs | No |
| Dreams | No |

So the server's total can be lower than the one on your [AI cost](AI-cost) page. Connecting sends the records you already have too, not only new ones.

## When it is sent

Shellie sends shortly after it starts, a few seconds after new requests, and at least every five minutes while there is something to send. When the server cannot be reached, records wait on your computer and Shellie tries again, first after one minute and then less often, up to every 30 minutes. Nothing is lost when you work offline.

## Budgets from the server

The server can give your monthly budgets: the amount and the day the month starts. A budget the server sets replaces your own, and you cannot change it in Shellie. You also cannot let unattended work go on after such a budget is used up. Shellie reads them again every hour. See [Budgets and limits](Budgets-and-limits).

## Disconnect

Choose **Disconnect** in the same place. Shellie forgets the address and key, and your own budgets apply again. Your local records stay. What the server already received stays there; ask the person who runs it to remove it.

## When it does not work

| Message | What to do |
| --- | --- |
| "Use an https:// address." | Change the address. |
| "Can't reach the server." | Check the address, your network and VPN. |
| "That address isn't a Shellie cost server." | Something else answered. Ask for the right address. |
| "The server refused the key." | Ask for the current key and connect again. Nothing is sent until you do. |
| "The server had a problem. Try again later." | Wait. Records are kept and sent later. |
| "The server does not accept Codex records yet" | The server is older than Codex support. It needs an update. |
| "Encryption is not available on this machine; the key was not saved" | Your system has no key store that Shellie can use. Shellie does not save the key in plain text. |

## For the person who runs the server

Shellie uses two calls. Each has the header `Authorization: Bearer <company key>`, times out after 15 seconds and does not follow redirects.

### `GET /api/v1/hello?email=<email>`

Shellie calls it to test the connection and to read the budgets.

```json
{
  "server": "shellie-cost",
  "developer": {
    "email": "dev@example.com",
    "budgets": {
      "claude": { "monthlyEur": 200, "monthStartDay": 1 },
      "copilot": null,
      "openai": null,
      "other": null
    }
  }
}
```

`null` means that the server sets none: the developer's own budget then counts. `openai` and `other` may be left out.

### `POST /api/v1/records`

The body is `{ "records": [ … ] }` with at most 500 records. The answer is `{ "accepted": <number> }`.

Use the record's `id` as its key and replace what you have: Shellie sends a record again when its price, task or billable state changes.

The exact fields are those of `CostRecord`, in [`src/shared/ledger.ts`](https://github.com/UnreliableWitness/Shellie/blob/main/src/shared/ledger.ts).

## See also

- [AI cost](AI-cost)
- [Budgets and limits](Budgets-and-limits)
- [Privacy and security](Privacy-and-security)
