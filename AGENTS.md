# Agent Instructions

Follow the guidelines in [`docs/guidelines/`](docs/guidelines/README.md).

## Repository docs

- User docs: [`docs/user/`](docs/user/README.md) (tutorial, guides, reference, explanation)
- Contributor guide, checks, and git workflow: [`CONTRIBUTING.md`](CONTRIBUTING.md)
- Tooling and local CLIs: [`docs/tooling.md`](docs/tooling.md)
- Codebase patterns: [`docs/patterns/README.md`](docs/patterns/README.md)
- Architecture, config, and design: [`docs/architecture.md`](docs/architecture.md), [`docs/config-schema.md`](docs/config-schema.md), [`docs/design/`](docs/design/) (core model, versioning, publisher contract)

## Artifacts

- Plans: `docs/plans/<short-slug>.md` (create folder when first written; delete when work ends after promoting lasting context)
- Design docs: `docs/design/<short-slug>.md` (create folder when first written)
- Decision records: `docs/decisions/<short-slug>.md` (create folder when first written; supersede with a new record rather than editing)
- Assessments: placed at the top of the plan, or in the change description for small work (no separate file)
- User docs: `docs/user/` (kept apart from `docs/guidelines/` and design docs)

## Agent-only rules

- Commit, push, open PRs, or modify branch protections/remotes/git config only when explicitly asked.
- Never edit generated or Omni-projected files (`docs/guidelines/`, `.agents/skills/`, or Omni-managed sections of `.gitignore`).
- Update [`CONTRIBUTING.md`](CONTRIBUTING.md), [`docs/tooling.md`](docs/tooling.md), and [`docs/patterns/`](docs/patterns/README.md) in the same change whenever you alter check commands, tooling, a pattern, or the git workflow they describe.
