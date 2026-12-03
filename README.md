<p align="center"><img src="assets/banner.svg" alt="huntgtm: find people with a reason to talk now, reach them from your own accounts, approve every send" width="100%"></p>

<p align="center">
<a href="https://github.com/divisingh19988-gif/huntgtm/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/divisingh19988-gif/huntgtm/actions/workflows/ci.yml/badge.svg"></a>
<a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-lightgrey"></a>
<a href="https://nodejs.org"><img alt="Node 22.13+" src="https://img.shields.io/badge/node-22.13%2B-339933"></a>
<a href="docs/SIGNALS.md"><img alt="Job sources: 9" src="https://img.shields.io/badge/job%20sources-9-22d3ee"></a>
<a href="docs/SCHEMA.md"><img alt="Schema: 21 tables" src="https://img.shields.io/badge/schema-21%20tables-6f42c1"></a>
<a href="https://nodejs.org/api/sqlite.html"><img alt="Storage: node:sqlite" src="https://img.shields.io/badge/storage-node%3Asqlite%2C%200%20native%20deps-0f172a"></a>
<a href="docs/ROADMAP.md"><img alt="Status: phase 5 of 7" src="https://img.shields.io/badge/status-phase%205%20of%207-f59e0b"></a>
</p>

**huntgtm** is an open, local-first GTM engine. It watches for **signals** (a company hiring for the problem you solve, a fresh funding round, someone engaging with a competitor), finds the people behind them, writes a first message **about that reason**, waits for your approval, sends from **your own** email and LinkedIn accounts at a safe pace, and sorts the replies into one inbox.

It runs on your laptop. Each market you sell into is a separate **workspace**: its own folder and SQLite file under `~/.huntgtm`, never inside this repo. One engine, many uses: a job search today (hiring managers are the buyers), an employer's pipeline tomorrow.

> [!IMPORTANT]
> **Early build.** Signals, scoring, drafting, the review queue, email sending and reply handling are shipped and tested. Sending runs as a dry run unless you pass `--live` with your own credentials; the Gmail parts are tested against a mocked API. LinkedIn sending is shipped and tested against a mocked Unipile API. The MCP server and the dashboard are planned and marked as such below. See [ROADMAP](docs/ROADMAP.md).

## Contents

- [How it works](#how-it-works)
- [What is shipped, what is planned](#what-is-shipped-what-is-planned)
- [Quickstart](#quickstart)
- [Core concepts](#core-concepts)
- [Signals](#signals)
- [The review queue](#the-review-queue)
- [Sending safely](#sending-safely)
- [Data model](#data-model)
- [Design principles](#design-principles)
- [How it compares](#how-it-compares)
- [Repo layout](#repo-layout)
- [Docs](#docs)

## How it works

<p align="center"><img src="assets/pipeline.svg" alt="Six stages: signals, resolve people, score, approve, send, replies, with a feedback loop" width="100%"></p>

```mermaid
flowchart LR
    subgraph sources["Signal sources"]
        J["Job boards and ATS<br/>9 adapters"]
        F["Funding news<br/>(planned)"]
        E["Post engagers<br/>(planned)"]
        R["Reddit / X asks<br/>(planned)"]
        I["Inbound + CSV lists<br/>(planned)"]
    end

    J & F & E & R & I --> S["signals<br/>evidence URL + date required"]
    S --> A["accounts"]
    A --> P["people<br/>resolve decision makers"]
    P --> C["candidates<br/>intent 0 to 100"]
    C -->|you pick good fits| L["leads<br/>in a sequence"]
    L --> M["messages<br/>draft"]
    M -->|you approve| Q["send queue<br/>pacing + do-not-contact"]
    Q --> O["email / LinkedIn"]
    O --> RP["replies<br/>classified, answer drafted"]
    RP -->|you decide| CRM["CRM timeline<br/>opportunities"]

    style S fill:#0f172a,stroke:#22d3ee,color:#e2e8f0
    style M fill:#0f172a,stroke:#a3e635,color:#e2e8f0
    style Q fill:#0f172a,stroke:#a3e635,color:#e2e8f0
```

Every arrow marked "you" is a human decision. The engine prepares; you approve.

## What is shipped, what is planned

| Area | Status | Where |
|---|---|---|
| Workspaces: one folder + SQLite file each, YAML config, slug validation | ✅ shipped | [`packages/core/src/workspace.ts`](packages/core/src/workspace.ts) |
| Schema: 21 tables, 5 migrations | ✅ shipped | [`packages/core/migrations`](packages/core/migrations) |
| Safe edits: revision check, stale writes refused (409) | ✅ shipped | [`revision.ts`](packages/core/src/revision.ts) |
| Safe retries: request ids, same id + different body refused | ✅ shipped | [`idempotency.ts`](packages/core/src/idempotency.ts) |
| Do-not-contact by email, LinkedIn, domain, company | ✅ shipped | [`suppression.ts`](packages/core/src/suppression.ts) |
| Job board and ATS adapters (9) | ✅ shipped | [`packages/signals/src/jobs`](packages/signals/src/jobs) |
| Hiring signal: postings grouped per company with evidence | ✅ shipped | [`hiring.ts`](packages/signals/src/hiring.ts) |
| Market filter: country inferred from location and URL | ✅ shipped | [`geo.ts`](packages/signals/src/geo.ts) |
| `huntgtm` command line: init, list, signals run/list, import, status | ✅ shipped | [`apps/cli`](apps/cli/src/cli.ts) |
| Funding signal from EU news feeds: company, amount, round, date | ✅ shipped | [`funding.ts`](packages/signals/src/funding.ts) |
| Reddit asks and complaints about competitors (needs a free Reddit app) | ✅ shipped, tested against mocks | [`reddit.ts`](packages/signals/src/reddit.ts) |
| CSV and list import: Sales Navigator, Clay, Apollo, HubSpot exports | ✅ shipped | [`import.ts`](packages/core/src/import.ts) |
| Inbound webhook signal | 📋 phase 5 | |
| Intent scoring 0 to 100, hot / warm / watching, with reasons | ✅ shipped | [`packages/score`](packages/score/src/score.ts) |
| Message writer: local `claude -p`, rule checks, retries, template fallback | ✅ shipped | [`packages/writer`](packages/writer/src/writer.ts) |
| Review queue: score, draft, approve / edit / skip, with revision checks | ✅ shipped | [`packages/outreach`](packages/outreach/src/queue.ts) |
| Email sending: dry run by default, Gmail API (mock-tested), inbox pool, warm-up, hours, caps, opt-out line | ✅ shipped, live sending needs your Gmail credentials | [`send.ts`](packages/outreach/src/send.ts), [`email.ts`](packages/channels/src/email.ts) |
| Deliverability: SPF, DKIM, DMARC and MX check per inbox, bounce and complaint handling, inbox health that pauses itself | ✅ shipped | [`deliverability.ts`](packages/outreach/src/deliverability.ts), [`dns.ts`](packages/channels/src/dns.ts) |
| Approve or skip drafts from Telegram (only your chat, never sends); daily digest to Slack or Telegram | ✅ shipped, needs a bot token or webhook | [`notify.ts`](packages/outreach/src/notify.ts), [`chat.ts`](packages/channels/src/chat.ts) |
| Reply triage: rule-based classes (EN and DE), freeze on every channel, opt-outs to do-not-contact, drafted answers, your decision; follow-up drafts when due | ✅ shipped, reading a live inbox needs Gmail credentials | [`replies.ts`](packages/outreach/src/replies.ts), [`inbox.ts`](packages/channels/src/inbox.ts) |
| LinkedIn via Unipile: connect without a note, message after acceptance, warm-up, daily and weekly caps, hours, back-off on limits (14-day simulation test) | ✅ shipped, mock-tested; live needs a Unipile account | [`linkedin.ts`](packages/outreach/src/linkedin.ts), [`channels/linkedin.ts`](packages/channels/src/linkedin.ts) |
| LinkedIn replies in the same inbox, semi-manual mode (you click, huntgtm keeps the caps) | ✅ shipped | [`linkedin.ts`](packages/outreach/src/linkedin.ts) |
| Post-engager signal: who reacted to or commented on a LinkedIn post (yours or a competitor's) | ✅ shipped, live needs Unipile | [`engagers.ts`](packages/signals/src/engagers.ts) |
| A/B variants per step, with a reply-rate report and a two-proportion test | ✅ shipped | [`report.ts`](packages/outreach/src/report.ts) |
| MCP server, REST API, webhooks | 📋 phase 5 | |
| CRM sync: HubSpot, Attio, Pipedrive, Clay | 📋 phase 5 | |
| Dashboard, browser extension, n8n node | 📋 phase 6 | |
| Play packs: job-hunt, b2b-sales, visibility (AI search) | 📋 phase 7 | |

## Quickstart

Needs Node 22.13 or newer (it uses the built-in `node:sqlite`, so there are no native modules to compile) and pnpm.

```sh
git clone https://github.com/divisingh19988-gif/huntgtm.git
cd huntgtm
pnpm install
pnpm typecheck && pnpm test && pnpm smoke
```

Create a workspace from one of the [examples](examples/workspaces), pull signals, and look at them:

```sh
pnpm huntgtm init me --from examples/workspaces/job-hunt.yml
pnpm huntgtm signals run me          # hiring, funding, reddit
pnpm huntgtm signals list me --limit 10
pnpm huntgtm import me leads.csv --source "Sales Nav export" --signal 0.4
pnpm huntgtm status me
```

A real run of the job-hunt example on 2 December 2026, with no keys configured:

```
hiring: 372 postings -> 6 signals
funding: 30 articles -> 12 signals
stored 18 new, 0 already known, 0 on do-not-contact

0.67  hiring    2026-11-30  secunet Security Networks AG is hiring: Head of Cloud Growth (m/w/d)
0.57  hiring    2026-11-20  HelloFresh SE is hiring: Team Lead, SEO & GEO (all genders)
0.54  hiring    2026-11-17  7Learnings is hiring: Senior RevOps Manager (m/f/d) - Berlin
0.49  hiring    2026-11-12  SPREAD GmbH is hiring: GTM Engineer (f/m/d)
```

Each line is followed by its evidence link. Without keys, hiring signals come from Arbeitnow and the Bundesagentur fuer Arbeit, and funding from EU-Startups and Tech.eu. Add board tokens and keys for more coverage ([CREDENTIALS](docs/CREDENTIALS.md)). Workspaces land in `~/.huntgtm/workspaces/<name>`; set `HUNTGTM_HOME` to put them elsewhere.

> [!NOTE]
> **Known limits.** Country is inferred from the location text and URL; postings whose country cannot be inferred are kept rather than dropped. Recruitment agencies posting for clients are recognised by name and scored down, unless the workspace targets recruiters.

### What a workspace listens for

```yaml
signals:
  hiringRoles: [gtm engineer, revops, head of growth, seo]   # postings that count as a hiring signal
  competitors: [ExampleTool]                                 # for Reddit complaints
  redditPhrases: [alternative to exampletool]                # needs a free Reddit app
  subreddits: [sales, startups]
exclusions:
  keywords: [Werkstudent, Praktikum, internship]             # titles to drop
```

## Core concepts

| Concept | What it is |
|---|---|
| **Workspace** | One market you sell into. Own folder, own SQLite file, own [`workspace.yml`](examples/workspaces/job-hunt.yml): offer, personas, markets, exclusions, languages, timezone. Data never crosses workspaces. |
| **Signal** | A dated, sourced reason to talk now. No evidence URL, no signal: the database refuses it. |
| **Account / person** | The company and the people at it. Facts about them are stored as dated **observations** with their source, never silently overwritten. |
| **Play** | A targeting rule plus a signal source plus a default sequence. "Heads of Growth at DE SaaS companies hiring a GTM Engineer" is a Play. |
| **Candidate** | Someone a Play found, with an intent score, its breakdown, and your fit decision. |
| **Sequence** | A graph of steps (connect, message, email, wait, engage) with conditions such as "not accepted after 7 days". |
| **Lead** | One person in one sequence. Its stage only moves forward. Any reply freezes it on every channel. |
| **Message** | One draft or send. It always carries its **why now**. Nothing leaves without `approved`. |
| **Reply** | An inbound answer, classified, with a drafted response waiting for your decision. |

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> invited: connection request sent
    queued --> messaged: email sent
    invited --> accepted: they accept
    accepted --> messaged
    messaged --> followed_up
    followed_up --> followed_up: next step
    invited --> replied
    messaged --> replied
    followed_up --> replied
    replied --> meeting_booked
    queued --> skipped: do-not-contact or you skip
    queued --> failed
    note right of replied: any reply freezes the lead on every channel
```

## Signals

A signal answers one question: **why would this person want to hear from you this week?**

### Hiring signal (shipped)

A company posting a role that matches your phrases. The rules:

1. **Every word** of a role phrase must appear in the job title as a whole word. `gtm engineer` matches "Senior GTM Engineer (m/w/d)" and "Engineer, GTM Systems", not "GTM Lead".
2. Postings older than the window (default 30 days) are dropped. Undated postings are kept at lower strength.
3. Postings are grouped per company; up to 5 are kept as evidence, newest first.
4. Strength = 0.4 base + 0.1 per extra matching posting (max +0.3) + up to 0.3 for freshness.
5. Companies on the do-not-contact list are never stored. Re-runs never create duplicates.
6. With `countries`, postings in other known countries are dropped. Country comes from the source, else from city or country names in the location, else from the URL's country domain.

### Funding signal (shipped)

A company announcing a round in [EU-Startups](https://www.eu-startups.com) or [Tech.eu](https://tech.eu). The headline must contain an amount, a funding verb and a company name, or the item is skipped: the parser never guesses a company. VC fund launches are excluded. The same round reported by both feeds becomes one signal with both links. Country is taken from the headline when it says ("Berlin-based", "France's"). A live run on 2 December 2026 turned 30 feed items into 14 signals.

### Reddit asks and complaints (shipped)

Posts asking for a tool like yours ("any alternative to X?", "what CRM do you use?") or complaining about a named competitor. Reddit refuses unauthenticated API calls, so this needs a free Reddit app ([CREDENTIALS](docs/CREDENTIALS.md)). Reddit users are anonymous, so these are **listening signals** with no company: open the thread and answer it yourself.

### Post engagers (shipped)

`huntgtm signals engagers me <post-url> --competitor "Rival" --live` reads who reacted to or commented on a LinkedIn post through Unipile. Each person is created with the title and company from their headline ("Head of Growth at Acme GmbH"), and gets a signal: a comment counts more than a reaction, a competitor's post more than your own. Company pages and hidden profiles are skipped.

### Lists (shipped)

`importPeopleCsv(db, csvText, { source, signalStrength })` reads exports from Sales Navigator, Clay, Apollo, HubSpot or a spreadsheet: comma or semicolon separated, quoted fields, Excel BOM. Headers are matched by common names ("First Name", "Person Linkedin Url", "Company Name", "work_email"...). Each row needs a name plus an email or LinkedIn URL. Re-imports update people instead of duplicating them and only fill empty fields. Do-not-contact rows are skipped, and every skip comes back with its row number and reason.

### Job sources

| Source | Covers | Needs | Config |
|---|---|---|---|
| Greenhouse | Company boards | Board tokens | `HUNTGTM_GREENHOUSE_TOKENS=acme,beta` |
| Ashby | Company boards | Board names | `HUNTGTM_ASHBY_BOARDS=acme,beta` |
| Personio | DACH company boards | Company slugs | `HUNTGTM_PERSONIO_COMPANIES=acme,beta` |
| Recruitee | Company boards | Company slugs | `HUNTGTM_RECRUITEE_COMPANIES=acme,beta` |
| SmartRecruiters | Company boards | Company ids | `HUNTGTM_SMARTRECRUITERS_COMPANIES=acme,beta` |
| Arbeitnow | DE tech jobs | Nothing | |
| Bundesagentur fuer Arbeit | All of Germany (public API v6), employment offers only | Nothing | |
| Adzuna | DE aggregator | Free API key | `HUNTGTM_ADZUNA_ID`, `HUNTGTM_ADZUNA_KEY` |
| Jooble | Aggregator | Free API key | `HUNTGTM_JOOBLE_KEY` |

A source that is not configured returns nothing and logs one line. A source that fails is skipped; the run continues. More in [docs/SIGNALS.md](docs/SIGNALS.md).

### Planned signals

| Signal | Source | Phase |
|---|---|---|
| Inbound signups and form fills | Webhook, HubSpot | 5 |
| Founder cohorts, GitHub stargazers | Import | 6 |
| Lookalikes of a seed customer, competitor case-study customers | Web research | 6 |

## The review queue

<p align="center"><img src="assets/review-card.svg" alt="Design illustration of the planned review card: the signal and its evidence link on the left, the score breakdown, and the draft with approve, edit and skip on the right" width="100%"></p>

<sub>Design illustration. The queue itself is shipped in the command line (below); the visual dashboard is phase 6.</sub>

```sh
pnpm huntgtm queue build me --limit 10      # score, pick the best, write drafts (claude -p)
pnpm huntgtm queue list me                  # read each draft with its why-now and reasons
pnpm huntgtm queue approve me 3f9c2a1b
pnpm huntgtm queue edit me 7d01e5aa --body-file draft.txt
pnpm huntgtm queue skip me 0b44c9e2 --reason "not now"
```

Or from your phone: `huntgtm notify push me` sends each new draft to Telegram with Approve and Skip buttons, and `huntgtm notify poll me` applies what you tapped. Only taps from your own chat count, a tap never sends anything, and drafts that break a writing rule cannot be approved. `huntgtm notify digest me` posts the day's numbers to Slack or Telegram.

One sitting a day, about 20 minutes. Each card shows the person, the signal with its link, the score breakdown, and the draft written about that signal. You approve, edit or skip. Approved messages go to the send queue; nothing else does.

```mermaid
sequenceDiagram
    autonumber
    participant S as Signals
    participant W as Writer
    participant Y as You
    participant Q as Send queue
    participant C as Channel
    participant R as Replies

    S->>W: account + person + why now
    W->>Y: draft (status: draft)
    alt approve
        Y->>Q: status: approved
        Q->>Q: do-not-contact, caps, hours, warm-up
        Q->>C: send from your account
        C-->>R: reply arrives
        R->>R: freeze lead, classify, draft answer
        R->>Y: needs you
        Y->>C: send / book / snooze / opt out
    else edit
        Y->>W: changed text, new revision
    else skip
        Y->>S: candidate marked not a fit
    end
```

## Replies

```sh
pnpm huntgtm replies fetch me --live          # read the Gmail inbox (or --from-file replies.json)
pnpm huntgtm replies list me                  # each reply, its class and a drafted answer
pnpm huntgtm replies decide me 4be1c02d booking_link
pnpm huntgtm queue followups me               # draft follow-ups whose wait is over
```

| Reply | What happens |
|---|---|
| Out of office | Nothing freezes; the next step moves back a week |
| Unsubscribe, not interested, "no" | Do-not-contact for good, pending drafts dropped, no answer drafted |
| Meeting intent | Lead frozen, answer drafted with your booking link |
| Referral, relevant later, question, objection, interview, other | Lead frozen on every channel, answer drafted, waits for you |

Your decisions: `send`, `booking_link`, `snooze` (unfreezes after N days), `meeting_booked` (logged on the account timeline), `dismiss`, `opt_out`. An answer you approve is the only message that reaches a frozen lead, and it goes out in the same thread from the same inbox.

## A/B tests

Give a sequence step two or three angles and leads alternate between them; the writer is told which angle to use:

```json
{ "id": "s1", "kind": "email", "step": "first", "next": null,
  "variants": ["lead with the hiring signal", "lead with a question about their process"] }
```

`huntgtm report variants me --sequence "default email"` shows replies and meetings per variant and a two-proportion z-test. It says "too early" until each variant has 30 contacted people.

## Sending safely

Email and LinkedIn sending are shipped. Every send is a **dry run** unless you pass `--live`:

```sh
pnpm huntgtm sender add me --email you@yourdomain.example --name "Your Name" --daily 15 --warmup
pnpm huntgtm sender check me        # SPF, DKIM, DMARC, MX; a failing domain pauses the inbox
pnpm huntgtm sequence approve me "default email"
pnpm huntgtm send run me            # dry run: shows what would go out and why the rest is held
pnpm huntgtm send run me --live     # only with Gmail credentials, see docs/CREDENTIALS.md

pnpm huntgtm queue build me --channel linkedin   # connect without a note, message after acceptance
pnpm huntgtm sender add-linkedin me --name "Your Name" --warmup
pnpm huntgtm linkedin tick me       # run every few minutes; most ticks do nothing on purpose
pnpm huntgtm linkedin sync me       # pick up accepted connection requests
```

The limits: Full detail in [docs/SAFETY.md](docs/SAFETY.md).

| Rule | LinkedIn | Email |
|---|---|---|
| Warm-up | 5, 7, 10, 12, then 15 invites a day | 5, 8, 12, 16, then 20 a day |
| Daily cap | Default 15 invites, hard max 25, weekly max 100 | Per inbox, set per workspace |
| Hours | Mon to Fri, 08:30 to 18:00 in the sender's timezone | Same |
| Pacing | Random waits between actions, not every tick acts | Spread across the window |
| Back-off | LinkedIn refuses an invite: pause, retry once after 24, 48, 72 hours | Bounces and complaints pause the inbox |
| Stop | Any reply on any channel freezes the lead | Same |
| Format | Connection requests without a note by default | Plain text, no tracking, opt-out line |

LinkedIn sending uses [Unipile](https://www.unipile.com), which acts on your own account. Automating LinkedIn is against LinkedIn's user agreement and can get an account restricted; the caps above are conservative on purpose, and a 14-day simulated-clock test checks every one of them. For anyone who prefers no automation there is a semi-manual mode: `sender add-linkedin --manual`, then `linkedin tasks` lists what to do by hand within the same caps, and `linkedin done` records it.

## Data model

```mermaid
erDiagram
    accounts ||--o{ people : employs
    accounts ||--o{ signals : "has reason to talk"
    accounts ||--o{ opportunities : "deals"
    accounts ||--o{ events : "timeline"
    people ||--o{ observations : "dated facts"
    plays ||--o{ candidates : finds
    people ||--o{ candidates : "is"
    sequences ||--o{ leads : contains
    people ||--o{ leads : "enrolled as"
    senders ||--o{ leads : "sends for"
    leads ||--o{ messages : "drafts and sends"
    leads ||--o{ replies : receives
    leads ||--o{ lead_inputs : "waits for"
```

Plus `tasks`, `suppressions`, `cost_ledger`, `idempotency`, `webhook_deliveries`. Money is stored in minor units with its currency and never summed across currencies. Every editable row has a `revision`. Column-level reference in [docs/SCHEMA.md](docs/SCHEMA.md).

## Design principles

1. **No evidence, no signal.** Every signal stores the URL and date that prove it, and every draft shows its why now.
2. **Nothing sends without an explicit approval.** Saving a sequence never makes it live. Approving a sequence approves that exact revision.
3. **Your data stays yours.** One workspace per market, stored outside the repo. No shared index across users.
4. **Real money, not credits.** Every paid lookup is written to a cost ledger in its currency.
5. **Do-not-contact is checked on every enrollment and every send.**
6. **Safe to retry, safe to edit.** Request ids make retries harmless; revisions stop two edits from overwriting each other.
7. **EU-ready by default.** Berlin hours, German and English drafts, opt-out lines, suppression on request, retention limits. See [docs/COMPLIANCE.md](docs/COMPLIANCE.md).
8. **Boring dependencies.** Node's built-in SQLite, zod, yaml. Every source is one file with its own tests.

## How it compares

huntgtm is inspired by hosted signal-led outbound products such as [PumpGTM](https://pumpgtm.com). The detailed, sourced comparison is in [docs/COMPARISON.md](docs/COMPARISON.md). In short:

| | Hosted tools (e.g. PumpGTM) | huntgtm |
|---|---|---|
| Code | Hosted service, public API docs and clients | All of it, MIT |
| Where data lives | Vendor cloud | Your laptop, one file per workspace |
| Data vendors | Not named | Every source named, one file each |
| Cost model | Seat price plus credits | Free core; real-currency ledger for paid lookups |
| Signal evidence | Shown on candidates | Required by the database, shown on every draft |
| EU focus | US-first | DE/EU sources, hours, languages and compliance notes |
| Maturity | Live product with customers | Early build |

## Repo layout

```
huntgtm/
├── assets/                 banner, pipeline diagram, review card illustration (SVG)
├── docs/                   architecture, schema, signals, safety, compliance, comparison, roadmap
├── examples/workspaces/    job-hunt.yml, b2b-sales.yml (validated by tests)
├── apps/cli/               the huntgtm command
├── packages/
│   ├── core/               workspaces, migrations, revisions, idempotency, suppression
│   ├── signals/            job sources, hiring signal, market filter
│   ├── score/              intent score, tiers, reasons
│   ├── writer/             drafts via claude -p, rule checks, template fallback
│   ├── outreach/           sequences, review queue, send gate
│   └── channels/           email: MIME builder, dry run, Gmail API
├── scripts/smoke.mjs       runs the packages under plain Node in CI
└── .github/workflows/ci.yml  typecheck, tests, smoke
```

## Docs

| Read | For |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | How the packages fit, where state lives, why these choices |
| [SCHEMA](docs/SCHEMA.md) | Every table and the rules the database enforces |
| [SIGNALS](docs/SIGNALS.md) | Each source, its config, and how to add one |
| [SCORING](docs/SCORING.md) | How intent scores, tiers and reasons are computed |
| [WRITER](docs/WRITER.md) | How drafts are written, checked and retried |
| [SAFETY](docs/SAFETY.md) | Sending limits, warm-up, back-off, kill switch |
| [COMPLIANCE](docs/COMPLIANCE.md) | GDPR and German UWG notes for outreach from the EU |
| [COMPARISON](docs/COMPARISON.md) | Feature-by-feature comparison with PumpGTM, with sources |
| [ROADMAP](docs/ROADMAP.md) | Phases, what each one ships, how it is verified |
| [CONTRIBUTING](CONTRIBUTING.md) | Dev setup, tests, adding a source |
| [SECURITY](SECURITY.md) | Reporting a vulnerability, how secrets are handled |
| [CREDENTIALS](docs/CREDENTIALS.md) | Every key huntgtm can use, what it costs, what works without it |

## License

[MIT](LICENSE). Built by Digvijay Singh Rathore in Berlin.
