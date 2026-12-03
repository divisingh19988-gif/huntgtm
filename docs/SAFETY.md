# Sending safely

> [!NOTE]
> **Email: shipped.** Every rule in the email table below is enforced in [`send.ts`](../packages/outreach/src/send.ts) and [`deliverability.ts`](../packages/outreach/src/deliverability.ts) and covered by tests. Sending is a dry run unless you pass `--live` with credentials.
>
> **LinkedIn: shipped** in [`linkedin.ts`](../packages/outreach/src/linkedin.ts), mock-tested, with a 14-day simulated-clock test that checks the warm-up, daily and weekly caps, weekdays, hours and back-off. Semi-manual mode is shipped. Not yet built: idle-day profile views and a restriction alert (an expired login already pauses the sender).

## The approval gate

Nothing reaches a person unless all of these are true at the moment of sending:

```mermaid
flowchart LR
    D["message<br/>status = draft"] -->|you approve| A["status = approved"]
    A --> C1{"sequence approved<br/>at this revision?"}
    C1 -->|no| H["held"]
    C1 -->|yes| C2{"on do-not-contact?"}
    C2 -->|yes| K["skipped, reason stored"]
    C2 -->|no| C3{"lead frozen<br/>by a reply?"}
    C3 -->|yes| H
    C3 -->|no| C4{"inside sender hours,<br/>under today's cap?"}
    C4 -->|no| W["wait for next window"]
    C4 -->|yes| S["send, record provider id"]
```

- Saving or editing a sequence never makes it live. Approving it approves one exact revision; editing it afterwards returns it to draft.
- Every reply, on any channel, freezes that person in every sequence until you decide.
- A kill switch per workspace and per sender stops all sending at once.

## LinkedIn

LinkedIn does not allow automation in its user agreement, and accounts that look automated get restricted. These limits are deliberately below what LinkedIn itself tolerates.

| Rule | Value |
|---|---|
| Warm-up for a new sender | 5, 7, 10, 12, then 15 connection requests a day |
| Daily cap after warm-up | 15 by default, configurable up to 25 |
| Weekly cap | 100 connection requests |
| Other actions | Messages and other actions share a cap of 60 a day |
| Hours | Monday to Friday, 08:30 to 18:00 in the sender's timezone |
| Pacing | The scheduler ticks every few minutes and acts on only some ticks, with random waits of 5 to 30 seconds between actions |
| Note on connection requests | None by default. Free LinkedIn accounts get only a few notes a month |
| LinkedIn refuses an invite for a limit | Stop invites for that sender; try one after 24 hours, then 48, then 72 |
| Restriction or checkpoint | Pause the sender, alert, restart warm-up after you resolve it |
| Accepted connections | Can be reported hours late; the sequencer never assumes instant acceptance |

**Semi-manual mode.** For anyone who wants no automation on LinkedIn: add the sender with `--manual`. `huntgtm linkedin tasks` lists exactly what is due now, inside the same hours, warm-up and caps, with each profile link and message. You do it by hand and run `huntgtm linkedin done <id>`; huntgtm never acts on a manual sender and refuses to record a task that is not due.

## Email

| Rule | Value |
|---|---|
| Format | Plain text, no open or click tracking, no images |
| Opt-out | A short line in every email plus a List-Unsubscribe header. A reply like "unsubscribe", "not interested", "kein Interesse" or just "no" puts the address on do-not-contact for good and drops pending drafts |
| Per-inbox caps | Set per sender; with `--warmup`, new inboxes send 5, 8, 12, 16, then 20 a day (or their own lower limit) |
| Inbox pool | Leads stay with the inbox that first wrote to them; new leads go to the inbox with the most room today |
| DNS | `sender check` looks up MX, SPF, DMARC and DKIM (common selectors). A failing domain pauses the inbox; `send run --live` refuses custom-domain inboxes that were never checked. Consumer Gmail addresses are skipped |
| Health | Bounces are read from the inbox (English and German). A hard bounce puts the address on do-not-contact and marks it invalid. Any spam complaint, or more than 5% hard bounces over 20+ sends in 14 days, pauses the inbox with the reason |
| Hours | Same window as LinkedIn, in the sender's timezone |

## What gets logged

Every send stores the message, the sender, the provider's message id, the time and any error. Every paid lookup goes into `cost_ledger` with its price in real currency. You can always answer "who did we contact, why, from which account, and what did it cost".
