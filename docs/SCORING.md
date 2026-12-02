# Scoring

`scoreCandidate(input, workspaceConfig)` in [`packages/score/src/score.ts`](../packages/score/src/score.ts) turns a person, their company and its signals into one number, a tier and the reasons behind it. It is a pure function: no network, no database.

## The four parts

| Part | Weight | 1.0 means | 0 means |
|---|---|---|---|
| Persona | 0.35 | Every word of one of a persona's titles is in the person's title | No persona title or seniority word matches. 0.5 when only a seniority word (head, VP, director, founder...) matches |
| Signal | 0.30 | Strongest signal at full strength, +0.1 for each additional kind of signal | No signal |
| Recency | 0.15 | Newest signal today | Newest signal 30 or more days old |
| Market | 0.20 | Company in a target country and headcount range | Outside target countries, or a recruitment agency when you are not selling to recruiters. Unknown country counts 0.5; headcount outside the range halves it |

```
score = round(100 × (0.35 persona + 0.30 signal + 0.15 recency + 0.20 market))
```

## Tiers

| Tier | Score | Meaning |
|---|---|---|
| hot | 65 and up | Contact this week |
| warm | 35 to 64 | Worth a message when there is capacity |
| watching | below 35 | Keep collecting signals |

Two caps keep the queue honest:

- **No signal, never hot.** However well someone fits, without a signal their score stops at 64.
- **No persona match, never above watching.** However strong the company's signal, someone whose title matches no persona stops at 34. Found in testing: an office manager at a company hiring a finance lead scored warm on signal and market alone.

## Reasons

Every result carries plain sentences explaining the number, shown next to the draft in the review queue:

```
Title matches persona "Finance leaders"
Acme GmbH is hiring: Head of Accounting (+1 more matching role)
Newest signal 2 days old
```

## Recruitment agencies

Job boards are full of agencies posting for unnamed clients. Their name gives them away (Personalvermittlung, Zeitarbeit, executive search, Hays, Randstad...). Their market part is set to 0, so they fall out of hot, unless a workspace persona targets recruiters or talent partners, as the job-hunt example does.
