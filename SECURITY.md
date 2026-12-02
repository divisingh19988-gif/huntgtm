# Security

## Reporting

Please report vulnerabilities privately through GitHub's **Report a vulnerability** button on the Security tab of this repository, not in a public issue.

## How huntgtm handles data and secrets

- Workspace data lives in `~/.huntgtm` (or `HUNTGTM_HOME`), created with folder mode `0700` and file mode `0600`.
- Credentials are read from environment variables. They are never written into workspace files or logs.
- `.env` files, databases and the `workspaces/` folder are git-ignored.
- SQL uses bound parameters. The few places that build SQL with names (table and column names for revision updates) check them against a whitelist.
- Workspace names are validated (`[a-z0-9-]`, max 40) so they cannot escape the workspaces folder.
- Text from prospects (replies, profiles, posts) is treated as data and never as instructions to any AI model.
