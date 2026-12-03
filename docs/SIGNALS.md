# Signals

A signal is a dated, sourced reason to contact someone now. The database refuses a signal without an `evidence_url` and an `observed_at`.

```ts
type SignalDraft = {
  dedupKey: string;     // stable across re-runs of the same evidence
  type: "hiring";       // more types in phase 1
  company: string;
  summary: string;      // the one-line why now shown on every draft
  evidenceUrl: string;  // the page that proves it
  excerpt: string;      // first 280 characters of the evidence
  strength: number;     // 0 to 1
  observedAt: string;   // ISO 8601
  payload: { ... };     // type-specific detail, e.g. up to 5 postings
};
```

## Hiring signal

`hiringSignals(jobs, options)` in [`packages/signals/src/hiring.ts`](../packages/signals/src/hiring.ts).

| Option | Default | Meaning |
|---|---|---|
| `rolePhrases` | required | e.g. `["gtm engineer", "head of growth"]`. Every word of a phrase must be in the title as a whole word |
| `maxAgeDays` | 30 | Postings older than this are dropped; undated ones are kept at lower strength |
| `maxEvidence` | 5 | Postings kept per company, newest first |
| `now` | current time | For tests and backfills |
| `countries` | all | ISO codes. Postings in other known countries are dropped; unknown country is kept |

Matching normalises case and accents and splits on anything that is not a letter or digit, so "Senior GTM-Engineer (m/w/d)" contains `gtm` and `engineer`. "Programmatic Engineer" does not match `gtm engineer`, because `gtm` must be a whole word.

**Strength**

```
strength = 0.4
         + min(0.3, 0.1 × (matching postings − 1))
         + 0.3 × max(0, 1 − age of newest posting / maxAgeDays)
```

capped at 1 and rounded to two decimals. Three fresh postings beat one stale one.

**Storing**

`storeSignals(db, drafts)` runs in one transaction:

1. Skips companies on the do-not-contact list and reports them in `suppressed`.
2. Finds the account by normalised company name ("ACME gmbh" and "Acme GmbH" are one account) or creates it.
3. Inserts the signal unless its `dedupKey` already exists. The key is the company plus a hash of the evidence URLs, so a new posting makes a new signal and a re-run makes none.

Returns `{ inserted, duplicate, suppressed }`.

## Funding signal

`fetchFundingFeeds()` then `fundingSignals(items, { maxAgeDays: 45 })` in [`packages/signals/src/funding.ts`](../packages/signals/src/funding.ts).

| Feed | URL |
|---|---|
| EU-Startups | `https://www.eu-startups.com/feed/` |
| Tech.eu | `https://tech.eu/feed/` |

A headline becomes a signal only when all three are found:

1. **An amount**: `€920.6k`, `$2M`, `EUR 12,5 million`, `£1.2bn`.
2. **A funding verb**: raises, secures, bags, lands, closes, emerges from stealth with...
3. **A company name** in one of three shapes: `<Company> raises ...`, `With €4M in funding, <Company> prepares ...`, `<Investor> backs <Company>`. Lead-ins such as "EXCLUSIVE:", "Berlin-based", "German fintech" are stripped, and the country is kept.

VC fund launches ("launches €200M second fund") are skipped. One signal per company per month: the same round in two feeds is merged and both links are kept in `payload.sources`.

**Strength**: 0.5, +0.1 at 1M or +0.2 at 10M (face value, any currency), +0.1 for a seed to series C round.

## Reddit asks and complaints

`fetchRedditSignals({ phrases, competitors, subreddits })` in [`packages/signals/src/reddit.ts`](../packages/signals/src/reddit.ts). Needs `HUNTGTM_REDDIT_CLIENT_ID` and `HUNTGTM_REDDIT_CLIENT_SECRET` from a free Reddit script app; Reddit answers 403 to unauthenticated API calls.

| Kind | Rule | Strength |
|---|---|---|
| `complaint` | A named competitor plus a negative word (expensive, switching from, cancel, hate...) | 0.8 |
| `ask` | A request phrase (looking for, alternative to, any tool, what do you use...) or a title ending in "?" | 0.65 |

+0.1 when the thread has 10 or more comments. Posts older than 30 days, deleted authors and AutoModerator are skipped. Each phrase is searched in quotes, newest first, optionally inside chosen subreddits. These signals have no company and are stored without an account.

## Post engagers

`storeEngagers(db, engagers, { postUrl, competitor })` in [`packages/signals/src/engagers.ts`](../packages/signals/src/engagers.ts); engagers come from `client.postEngagers(postUrl)` (Unipile: post, then its reactions and comments).

| Who | Strength |
|---|---|
| Commented on a competitor's post | 0.8 |
| Reacted to a competitor's post | 0.7 |
| Commented on your post | 0.7 |
| Reacted to your post | 0.6 |

The headline gives title and company ("CFO at Beta", "CFO @ Beta", "Leiterin Finanzen bei Delta AG"). People whose headline names no company are stored with a signal but cannot be queued until they have a company. A comment and a reaction by the same person count once, as the comment.

## Job sources

All in [`packages/signals/src/jobs/sources`](../packages/signals/src/jobs/sources). Each implements:

```ts
interface JobSource {
  id: string;
  label: string;
  fetch(query: { roles: string[]; locations: string[]; remote: boolean }): Promise<RawJob[]>;
}
```

| id | API | Auth | Environment |
|---|---|---|---|
| `greenhouse` | `boards-api.greenhouse.io/v1/boards/<token>/jobs` | none | `HUNTGTM_GREENHOUSE_TOKENS` comma-separated board tokens |
| `ashby` | `api.ashbyhq.com/posting-api/job-board/<board>` | none | `HUNTGTM_ASHBY_BOARDS` |
| `personio` | `<company>.jobs.personio.de/xml` | none | `HUNTGTM_PERSONIO_COMPANIES` |
| `recruitee` | `<company>.recruitee.com/api/offers` | none | `HUNTGTM_RECRUITEE_COMPANIES` |
| `smartrecruiters` | `api.smartrecruiters.com/v1/companies/<id>/postings` | none | `HUNTGTM_SMARTRECRUITERS_COMPANIES` |
| `arbeitnow` | `arbeitnow.com/api/job-board-api` | none | works without config |
| `bundesagentur` | `rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs` | shared public API key (built in) | works without config; employment offers only, one request per role (max 5) |
| `adzuna` | `api.adzuna.com/v1/api/jobs/de/search` | free key | `HUNTGTM_ADZUNA_ID`, `HUNTGTM_ADZUNA_KEY` |
| `jooble` | `jooble.org/api/<key>` | free key | `HUNTGTM_JOOBLE_KEY` |

`fetchAllSources(query, sources?)` runs them four at a time. A source that throws is logged and skipped; the others still return. Unconfigured sources return `[]` with one log line, so a partial setup just pulls from fewer places.

**Finding board tokens.** The ATS sources need to know which companies to read. The token is in the company's careers URL: `boards.greenhouse.io/acme` gives `acme`, `jobs.ashbyhq.com/acme` gives `acme`, `acme.jobs.personio.de` gives `acme`.

## Adding a source

1. Copy the closest file in `jobs/sources/` and its `.test.ts`.
2. Map the source's shape onto `RawJobSchema` in a pure, exported function and test that function with a fixture. No network in tests.
3. Return `[]` for expected failures (missing config, 404, empty board). Throw only for bugs.
4. Register it in `jobs/sources/index.ts`.
5. `pnpm typecheck && pnpm test && pnpm smoke`.

## Planned signal types

| Type | Evidence | Strength drivers |
|---|---|---|
| `funding` | News article URL | Round size, recency, round type |
| `ask` | Reddit or X post URL | Phrase match, recency, engagement |
| `engaged` | LinkedIn post URL + reaction or comment | Competitor vs own post, comment vs like |
| `inbound` | Form or signup event | Always high |
| `list` | Import file and row | Set by the list |
