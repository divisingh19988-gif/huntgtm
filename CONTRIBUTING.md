# Contributing

## Setup

```sh
pnpm install
pnpm typecheck   # tsc, strict, erasable syntax only
pnpm test        # vitest
pnpm smoke       # runs the packages under plain Node, no bundler
```

All three run in CI on every push and pull request.

## Rules of the codebase

- **TypeScript that Node can run directly.** No enums, namespaces or constructor parameter properties (`erasableSyntaxOnly` enforces this). Relative imports end in `.ts`.
- **No network in tests.** Map external data in a pure function and test it with a fixture.
- **No personal data in the repo.** Tests and examples use invented people and `*.example` domains. Real workspaces live in `~/.huntgtm`, never here.
- **Every write that people or agents trigger** goes through `updateWithRevision` or `idempotent`.
- **Every send path checks** `suppressedReason` first.
- **No em dashes or en dashes** in docs and copy.

## Adding a signal source

See [docs/SIGNALS.md](docs/SIGNALS.md#adding-a-source).

## Commit messages

Imperative subject under 72 characters, a body that says why.
