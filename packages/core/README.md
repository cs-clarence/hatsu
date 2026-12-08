# @hatsu-js/core

Pure release policy. Every function takes facts plus policy and returns a decision or a
`Problems` list; nothing here reads a file, runs a process, calls a network, or reads a clock.

## Modules

- `version` / `semver-compare` — SemVer parsing and precedence.
- `channels` — channel registry, release kind, no-regression.
- `planning` — next version, per-line counters, changelog range.
- `bump-shape` — the paths and lines a legal bump commit may touch.
- `publish-policy` — forward-only, immutable-exact publish plans.
- `ci-verdict` — required-check verdicts from forge facts.
- `partial-release` / `abandonment` — previous-release completeness and the ledger.
- `config-semantics` — cross-section validation of a resolved config.

## Tasks

Run `omni run test -p @hatsu-js/core` or `bun run test:unit` in this package. `build` produces
the package bundle; `check:types` type-checks sources and config files.
