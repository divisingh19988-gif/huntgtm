# Architecture

How huntgtm is put together, where state lives, and why.

## One process, one file per market

```mermaid
flowchart TB
    subgraph laptop["Your laptop"]
        direction TB
        CLI["CLI / MCP server / dashboard<br/>(planned surfaces)"]
        subgraph pkgs["packages"]
            core["core<br/>workspaces, schema, revisions,<br/>idempotency, suppression"]
            signals["signals<br/>sources, hiring signal"]
            later["resolve, score, writer,<br/>sequencer, channels, replies<br/>(planned)"]
        end
        subgraph home["~/.huntgtm/workspaces"]
            me["me/<br/>workspace.yml<br/>huntgtm.db"]
            acme["acme/<br/>workspace.yml<br/>huntgtm.db"]
        end
        CLI --> pkgs
        pkgs --> home
    end
    signals -->|HTTPS GET| boards["Job boards, ATS APIs,<br/>news feeds"]
    later -->|planned| channels["Gmail / SMTP / Unipile"]
```

- **The code repo holds no data.** Workspaces live under `HUNTGTM_HOME` (default `~/.huntgtm`), created with `0700` folder and `0600` file permissions.
- **One SQLite file per workspace.** Two employers, or your own job search and an employer, can never see each other's rows. There is no shared table to leak through.
- **Node's built-in `node:sqlite`.** No native module to compile, no ORM. SQL migrations in [`packages/core/migrations`](../packages/core/migrations) run in order inside a transaction and are recorded in `schema_migrations`.

## Packages

| Package | Owns | Depends on |
|---|---|---|
| `@huntgtm/core` | Workspace files, the schema, the rules every write follows | `zod`, `yaml` |
| `@huntgtm/signals` | Fetching from sources, turning raw items into signals | `core`, `zod` |
| `resolve` (planned) | Company to decision makers, contact details, cost ledger | `core` |
| `@huntgtm/score` | Intent 0 to 100 with tiers, breakdown and reasons | `core` |
| `writer` (planned) | Drafts about the signal, in the workspace's voice and language | `core` |
| `sequencer` (planned) | Step graph, pacing, warm-up, freezing on reply | `core` |
| `channels` (planned) | Email (Gmail, SMTP/IMAP, inbox pool) and LinkedIn (Unipile) | `core` |
| `replies` (planned) | One inbox, classification, drafted answers, decisions | `core`, `channels` |
| `crm-adapters` (planned) | HubSpot, Attio, Pipedrive, Clay | `core` |
| `apps/mcp`, `apps/dashboard` (planned) | Surfaces over the same functions | everything |

Every surface (CLI, MCP, REST, dashboard) calls the same functions. There is no logic that only exists in one surface.

## The rules every write follows

### Revisions

Rows people edit (`accounts`, `people`, `plays`, `sequences`, `senders`, `leads`, `messages`, `opportunities`) carry a `revision`. An update must say which revision it read:

```ts
updateWithRevision(db, "sequences", id, expectedRevision, { steps: JSON.stringify(steps) });
// -> new revision, or HuntError 409 stale_revision with the current revision in the message
```

Two edits based on the same read cannot silently overwrite each other. Table and column names are whitelisted because they cannot be bound as SQL parameters.

### Idempotency

Writes coming from agents or networks take a `requestId` (8 to 120 characters of `[A-Za-z0-9._:-]`):

```ts
idempotent(db, requestId, body, () => enroll(...));
```

- Same id, same body: the stored result comes back, the write does not run again.
- Same id, different body: `409 request_id_reused`.
- The write throws: nothing is stored, so a retry runs it fresh.

Bodies are compared by a SHA-256 of a key-sorted serialisation, so `{a, b}` and `{b, a}` are the same request.

### One error shape

```json
{ "status": 409, "code": "stale_revision", "message": "...", "retryable": false, "changed": false }
```

`changed` says whether anything was written before the failure, so a caller knows if retrying is safe.

### Do-not-contact

`suppressedReason(db, { email, linkedinUrl, company })` checks the `suppressions` table by email, email domain, normalised LinkedIn profile (`linkedin.com/in/<slug>`, so `de.linkedin.com/in/X/?utm=...` matches) and company. Exclusions in `workspace.yml` are copied into that table on open, so every send path checks one place.

## Why these choices

| Choice | Instead of | Because |
|---|---|---|
| Local SQLite per workspace | Hosted Postgres | Free, private by default, trivially portable, no cross-tenant risk |
| Built-in `node:sqlite` | `better-sqlite3` | No native build step, nothing to break on Node upgrades |
| Plain SQL migrations | ORM | The schema is the contract; it should be readable on its own |
| TypeScript run directly by Node | Build step | `erasableSyntaxOnly` keeps every file runnable with type stripping; CI runs a plain-Node smoke test to prove it |
| One file per source | Plugin framework | Adding a source is copying one file and its test |
