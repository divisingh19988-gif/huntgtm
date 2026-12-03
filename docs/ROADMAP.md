# Roadmap

Each phase ships something usable and has a way to prove it works. Status is kept honest: a box is only ticked when it is merged and tested.

```mermaid
gantt
    title huntgtm phases (planned)
    dateFormat YYYY-MM-DD
    axisFormat %d %b
    section Core
    P0 Workspaces, schema, job sources        :done,    p0, 2026-12-02, 3d
    P1 Signals, scoring, CRM basics           :done,    p1, after p0, 7d
    section Outreach
    P2 Writer, review queue, email, replies   :done,    p2, after p1, 7d
    P3 LinkedIn, sequencer, warm-up, A/B      :done,    p3, after p2, 7d
    P4 Inbox pool, deliverability, approvals  :done,    p4, after p3, 7d
    section Surfaces
    P5 MCP, REST, webhooks, CRM sync          :active,  p5, after p4, 7d
    P6 Dashboard, extension, research tools   :         p6, after p5, 14d
    P7 Play packs, benchmark                  :         p7, after p6, 7d
```

## P0: foundation (done)

- [x] Workspaces: folder + SQLite file each, YAML config validated with zod
- [x] Schema: 19 tables, transactional migrations
- [x] Revisions, idempotency, one error shape
- [x] Do-not-contact by email, domain, LinkedIn, company
- [x] 9 job board and ATS adapters with tests
- [x] CI: typecheck, tests, plain-Node smoke run

## P1: signals (done)

- [x] Hiring signal with evidence, strength and dedup
- [x] Funding signal from EU news feeds, with round, amount and date
- [x] Reddit asks and complaints (OAuth app-only; tested against mocks, needs a free Reddit app to run live)
- [x] CSV and list import (Sales Navigator, Clay, Apollo, HubSpot headers; semicolon CSVs; dedup; do-not-contact)
- [x] Fix Bundesagentur source: moved to API v6, employment offers only
- [x] Market filter: country inferred from location and URL
- [x] Intent score 0 to 100, tiers hot (65+), warm (35+), watching, with breakdown and reasons
- [x] `huntgtm` command: init, list, signals run, signals list, import, status
- [x] Title keyword exclusions (internships, working-student roles)
- Verified 2026-12-02: live run of the job-hunt example, 372 postings and 30 articles to 18 signals, each with its evidence link
- Moved: post-engager signal to P3 (needs LinkedIn), inbound webhook signal to P5

## P2: first outreach (done)

- [x] Writer: drafts about the signal, English and German, length limits, rule checks with retry, template fallback
- [x] Review queue (CLI first): build, list, approve, edit, skip; edits re-checked; rule problems block approval
- [x] Email sending: plain-text MIME with header-injection checks, dry run by default, Gmail API (mock-tested), sequence approval per revision, hours, caps, warm-up, inbox pool with stickiness, opt-out line, do-not-contact re-checked at send time
- [x] Reply triage: classify (EN and DE), freeze on every channel, opt-out to do-not-contact, drafted answers, decisions (send, booking link, snooze, meeting booked, dismiss, opt out)
- [x] Follow-up drafts when a wait is over, into the review queue
- Verified with tests: dry-run sends, 13 seeded replies in English and German classified correctly, answers sent in the same thread. Not yet verified against a live Gmail account (needs your credentials)

## P3: LinkedIn (done)

- [x] Unipile client (resolve, invite, message, relations, inbox), mock-tested; errors mapped to limit, already, auth
- [x] Sequencer: step graph, waits, invite then message after acceptance, freeze on reply
- [x] Pacing and warm-up from [SAFETY](SAFETY.md): ramp, daily and weekly caps, hours, sparse ticks, random waits, 24/48/72h back-off with a single test invite
- [x] A/B variants per step with reply-rate comparison (two-proportion z-test, too early under 30 per variant)
- [x] Post-engager signal (reactions and comments, competitor or own post)
- [x] LinkedIn replies into the same inbox; opt-outs suppress every known identity; answers go back on the channel they came from
- [x] Semi-manual mode: same gates and caps, you act, huntgtm records
- Verified: 14-day simulated clock, 300 leads, a tick every 6 minutes: invites per day exactly 5, 7, 10, 12, 15 then 15, none on weekends, all between 08:30 and 18:00 Berlin, no notes, about a quarter of ticks act

## P4: scale email (done)

- [x] Inbox pool with per-inbox caps and lead stickiness (shipped early, in P2)
- [x] SPF, DKIM, DMARC and MX checks; bounce and complaint handling (EN and DE); inbox health with automatic pause
- [x] One inbox across channels (done in P3); approvals from Telegram with Approve and Skip buttons; daily digest to Slack or Telegram. Slack approvals need a public URL for interactivity, so Slack gets the digest only

## P5: surfaces

- [ ] MCP server for Claude, Codex and other agents
- [ ] Local REST API with OpenAPI 3.1
- [ ] Signed webhooks with a delivery log and replay
- [ ] CRM sync: HubSpot, Attio, Pipedrive, Clay

## P6: tools

- [ ] Local dashboard: queue, inbox, funnel, cost ledger
- [ ] Browser extension: add the LinkedIn profile you are viewing
- [ ] Setup from a website: map the market, propose plays
- [ ] Lookalikes, competitor case-study customers
- [ ] n8n node with a trigger

## P7: packs and proof

- [ ] Play packs: `job-hunt`, `b2b-sales`, `visibility` (AI search visibility checks)
- [ ] Benchmark: the same GTM research tasks with and without huntgtm, blind-graded
- [ ] Case study with real funnel numbers
