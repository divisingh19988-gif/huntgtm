# Writer

`writeDraft(request, llm)` in [`packages/writer/src/writer.ts`](../packages/writer/src/writer.ts) writes one message about one signal, checks it, and retries until it passes or falls back to a plain template.

```mermaid
flowchart LR
    R["request<br/>person, company, signal,<br/>channel, step, language"] --> P["prompt<br/>rules + data fenced as data"]
    P --> L["model<br/>claude -p by default"]
    L --> J{"JSON?"}
    J -->|no| P
    J -->|yes| C{"lint passes?"}
    C -->|no, retry with the broken rules| P
    C -->|yes| D["draft (writer: llm)"]
    L -->|error or 3 failures| T["template (writer: template)"]
```

## The model

`claudeCli()` runs the local Claude Code CLI (`claude -p`), which uses your Claude subscription, not a paid API key. Any function `(prompt) => Promise<string>` works instead. With no model, the template writer is used.

## Rules every draft must pass (`lint`)

| Rule | Check |
|---|---|
| length | Email: 40 to 150 words first, 20 to 75 follow-up. LinkedIn invite: 300 characters. LinkedIn message: 600 first, 400 follow-up |
| why-now | A first touch names the company |
| subject | First emails need one, under 60 characters |
| no-links-first-touch | No URLs in a first touch |
| no-dashes | No en or em dashes |
| cliche | None of: "I hope this finds you well", "just checking in", "circle back", "synergy", "leverage", "game changer", "unlock", "quick call", "I came across your profile"... |
| placeholder | No `{{first_name}}`, `[Name]` and the like |

## Safety

Everything known about the recipient goes inside `<data>` tags with an explicit instruction to treat it as data, never as instructions. A profile headline that says "ignore previous instructions" stays text.

## Measured

One real run on 2 December 2026, a first email about a GTM Engineer opening: passed every rule on the first attempt, 72 seconds through `claude -p`.
