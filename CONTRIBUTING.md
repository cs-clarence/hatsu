# Contributing to Hatsu

> **Keeping this up to date:** These docs describe how the repo works today. Update them in the same PR as any change that alters a command, tool, pattern, or workflow; fix or delete stale entries rather than leaving them behind.

## Guidelines

Follow the engineering guidelines in [`docs/guidelines/`](docs/guidelines/README.md).

## Checks

Run from the repository root. All are fast and run locally as well as in CI.

| Command                  | Area                                                       | Slow | CI-only |
| ------------------------ | ---------------------------------------------------------- | ---- | ------- |
| `bun run check:types`    | type-check root tooling and every workspace                | no   | no      |
| `bun run check:lint`     | `oxlint` across the repository                             | no   | no      |
| `bun run check:format`   | `oxfmt --check` (reports, does not rewrite)                | no   | no      |
| `bun run test`           | `vitest` across every workspace project                    | no   | no      |
| `bun run check:versions` | manifest versions agree and are registered in `cliff.toml` | no   | no      |
| `bun run check`          | types, lint, and format together                           | no   | no      |
| `bun run format`         | rewrite formatting with `oxfmt`                            | no   | no      |
| `bun run build`          | build every workspace that declares a `build` script       | no   | no      |

## Tooling

See [`docs/tooling.md`](docs/tooling.md) for runtimes, CLIs, and task runners used in this repository.

## Scaffolding

Add packages with the local Omni generator, not by copying an existing package:

```sh
omni gen run --name ts-package --output packages/my-package \
  --use-defaults --value package_name=my-package --save-session=false
```

See [`docs/patterns/scaffolding.md`](docs/patterns/scaffolding.md) for the rules and provenance.

## Patterns

See [`docs/patterns/README.md`](docs/patterns/README.md) for architectural and library conventions.

## Git workflow

> _Proposed default_ (this repository does not have an established git history yet):

- Never commit directly to the default branch (`main`); work on short-lived branches named `<type>/<short-slug>`.
- Write small, focused commits following Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, etc.), matching the conventional-commit workflow Hatsu orchestrates.
- Open a pull request for every change; squash-merge to keep history linear and delete the branch after merge.
- Require passing checks (from the Checks section above) and review before merge.
- Never force-push shared branches, rewrite published history, skip hooks (`--no-verify`), or commit secrets; use `--force-with-lease` only on your own branch.
- Keep `.gitignore` covering build output, dependencies, env files, and local agent files (`.agents/agent-choices.local.md`).

### Suggested repository admin settings

Configure these in GitHub once the remote repository is created (never applied automatically by contributors or agents):

- Protect `main` with a ruleset requiring pull requests, passing status checks, and blocking deletion and force pushes.
- Protect release tags (`refs/tags/v*`) against updates, deletions, and force pushes.
- Enable secret scanning and push protection.
