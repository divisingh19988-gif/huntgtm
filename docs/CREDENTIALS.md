# Credentials

Everything that needs an account or key, how to get it, and what works without it. huntgtm reads credentials from environment variables only; they are never written to workspace files or logs.

| Feature | Variable(s) | Cost | How to get it | Without it |
|---|---|---|---|---|
| Reddit asks and complaints | `HUNTGTM_REDDIT_CLIENT_ID`, `HUNTGTM_REDDIT_CLIENT_SECRET` | Free | reddit.com/prefs/apps, create a **script** app, copy the id under its name and the secret | Reddit source returns nothing |
| Adzuna jobs | `HUNTGTM_ADZUNA_ID`, `HUNTGTM_ADZUNA_KEY` | Free tier | developer.adzuna.com | Source skipped |
| Jooble jobs | `HUNTGTM_JOOBLE_KEY` | Free | jooble.org/api/about | Source skipped |
| Company job boards | `HUNTGTM_GREENHOUSE_TOKENS`, `HUNTGTM_ASHBY_BOARDS`, `HUNTGTM_PERSONIO_COMPANIES`, `HUNTGTM_RECRUITEE_COMPANIES`, `HUNTGTM_SMARTRECRUITERS_COMPANIES` | Free, no key | Board names from each company's careers URL ([SIGNALS](SIGNALS.md#job-sources)) | Those boards are not read |

| Email sending from Gmail | `HUNTGTM_GMAIL_CLIENT_ID`, `HUNTGTM_GMAIL_CLIENT_SECRET`, `HUNTGTM_GMAIL_REFRESH_TOKEN` | Free | Google Cloud console: create an OAuth client (desktop app), enable the Gmail API, authorise the `gmail.send` and `gmail.readonly` scopes once and keep the refresh token | `send run` stays a dry run; `replies fetch --live` and `send run --live` refuse to start |

| LinkedIn sending | `HUNTGTM_UNIPILE_DSN`, `HUNTGTM_UNIPILE_API_KEY`, `HUNTGTM_UNIPILE_ACCOUNT_ID` | Unipile: 7-day free trial, then EUR 49 a month for up to 10 connected accounts (checked 2026-12-02) | unipile.com, connect your LinkedIn through their hosted login, copy the DSN, API key and account id | `linkedin tick` stays a dry run; `--live` refuses to start |

| Approvals and digest in Telegram | `HUNTGTM_TELEGRAM_BOT_TOKEN`, `HUNTGTM_TELEGRAM_CHAT_ID` | Free | Talk to @BotFather to create a bot, send your bot a message, read your chat id from `getUpdates` | `notify push` and `notify poll` refuse to start |
| Digest in Slack | `HUNTGTM_SLACK_WEBHOOK_URL` | Free | Slack app with an incoming webhook for one channel | Digest goes to Telegram or is printed |

Sources that need nothing: Arbeitnow, Bundesagentur fuer Arbeit, EU-Startups and Tech.eu funding feeds.

Rows are added here as each integration ships (email, LinkedIn, CRMs).
