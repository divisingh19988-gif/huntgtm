# huntgtm compared with PumpGTM

[PumpGTM](https://pumpgtm.com) is a hosted, YC-backed product that finds buyers from signals and runs LinkedIn, email and X outreach from the customer's own accounts. It is a live product with paying customers. huntgtm is an early-stage open-source project that takes the same idea in a different direction: local, open, EU-first.

Facts about PumpGTM below come from its public website, docs and GitHub repositories as read on **2 December 2026**. Products change; check the sources.

## Shape of the product

| | PumpGTM | huntgtm |
|---|---|---|
| Delivery | Hosted service ([pumpgtm.com](https://pumpgtm.com)) | Code you run ([this repo](../README.md)) |
| Open source | API spec, MCP plugin manifests, clients, a Markdown CRM ([github.com/pumpgtm](https://github.com/pumpgtm)), MIT. The service itself is closed | Everything, MIT |
| Data location | Vendor cloud | `~/.huntgtm`, one SQLite file per workspace |
| Price | From $75 a month per LinkedIn account, 7-day trial; done-for-you from $2,980 a month ([pricing](https://pumpgtm.com)) | Free. Optional paid services you choose (for example Unipile from EUR 49 a month) are recorded in a cost ledger |
| Usage metering | "Energy" credits for discovery, enrichment and X actions ([docs](https://pumpgtm.com/docs)) | Real currency per paid call |
| Status | Live | Phase 1 of 7, nothing sends yet |

## Feature by feature

✅ available · 🛠 in progress · 📋 planned · ➖ not planned

| Capability | PumpGTM | huntgtm |
|---|---|---|
| Hiring signal | ✅ title must contain every word of the role phrase, up to 5 postings as evidence | ✅ same rule, plus a strength score and DE/EU sources (Personio, Bundesagentur, Arbeitnow) |
| Funding signal | ✅ by investor name | 🛠 with round, amount and date from EU news feeds |
| Competitor and own post engagers | ✅ LinkedIn and X | 📋 LinkedIn (phase 3) |
| Reddit and X "asks" | ✅ | 🛠 Reddit (phase 1); X listening only |
| Lookalikes, competitor case-study customers | ✅ | 📋 phase 6 |
| People search over a large contact database | ✅ "2B+ contacts", vendor not named | ➖ no bundled database; named sources and your own lists |
| Intent score with tiers | ✅ 0 to 100, hot 65+, warm 35+ | 🛠 same tiers, breakdown shown on every draft |
| Sequences across LinkedIn, email, X, Instagram | ✅ with A/B variants and branching | 📋 LinkedIn and email (phases 2 to 4), Instagram later, X sending not planned |
| LinkedIn safety | ✅ 6-day warm-up to 20/day, cap up to 30/day, fixed IP per account | 📋 warm-up to 15/day, hard max 25/day and 100/week, semi-manual mode |
| AI reply drafts, one inbox | ✅ | 📋 phase 2 to 4 |
| Human approval | ✅ replies wait for a decision; sending sequences become live when approved | 📋 every first message approved individually; a sequence approval covers one exact revision |
| CRM | ✅ hosted pipeline, opportunities, timeline | 🛠 local schema shipped; HubSpot, Attio, Pipedrive, Clay sync planned |
| MCP server | ✅ hosted, OAuth, many agent apps | 📋 local MCP server (phase 5) |
| REST API, webhooks | ✅ OpenAPI 3.1, signed webhooks | 📋 phase 5, with a delivery log and replay |
| AI search (AEO) visibility checks | ✅ | 📋 `visibility` pack (phase 7) |
| Website visitor identification | ✅ in done-for-you plans | ➖ not planned (GDPR) |
| Multi-tenant partner API | ✅ | ➖ one person, many workspaces instead |

## Where huntgtm is deliberately different

1. **Evidence is a database rule.** A signal row cannot exist without an evidence URL and a date, and every draft shows it.
2. **Approval is per message on first touch.** Not per sequence.
3. **Nothing is shared between users.** No cross-customer index of people.
4. **Every source is named and is one readable file.**
5. **EU first.** German sources, Berlin hours, German drafts, GDPR and UWG notes in [COMPLIANCE](COMPLIANCE.md).
6. **Costs in euros, not credits.**

## Where PumpGTM is ahead

Plainly: almost everywhere today. It is a running product with customers, a large contact database, LinkedIn and X sending, a hosted MCP server, integrations, and a team. huntgtm's [roadmap](ROADMAP.md) covers most of that list; until those phases ship, PumpGTM is the practical choice for anyone who needs this working now.
