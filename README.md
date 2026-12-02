# huntgtm

Open, local-first, signal-led GTM engine. It finds people with a reason to talk now, drafts a message about that reason, waits for your approval, sends from your own email and LinkedIn accounts at a safe pace, and sorts the replies.

Status: early build (phase 0). Not ready for use yet.

## Design principles

1. **No evidence, no signal.** Every signal stores the URL and date that prove it. Every draft shows its "why now".
2. **Nothing sends without an explicit approval.** Saving a sequence never makes it live.
3. **One workspace per market.** Each workspace is its own folder and SQLite file under `~/.huntgtm`, outside this repo. Data from different companies never mixes and is never committed.
4. **Every paid action is ledgered** in real currency, not opaque credits.
5. **Do-not-contact is checked on every enrollment and send**, by email, LinkedIn profile, domain and company.
6. **Edits are safe to retry.** Editable rows carry a revision; stale writes are refused. Writes take a request id; a retry never runs twice.

## Layout

| Path | What |
|---|---|
| `packages/core` | Workspaces, SQLite schema and migrations, revisions, idempotency, suppression |
| `packages/signals` | Signal sources. Job boards and ATS adapters: Greenhouse, Ashby, Personio, Recruitee, SmartRecruiters, Arbeitnow, Adzuna, Jooble, Bundesagentur fuer Arbeit |

## Develop

Needs Node 22.13+ (uses the built-in `node:sqlite`) and pnpm.

```sh
pnpm install
pnpm typecheck
pnpm test
```

## License

MIT
