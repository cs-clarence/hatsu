# Dry-run mode

Date: 2026-12-08
Status: accepted

## Context

Publishing is irreversible, but the command surface had no consistent way to rehearse it.
`plan` and the decision commands are read-only, `ci generate` prints unless `--write`, and the
publisher protocol already carries `dryRun`; the mutating lifecycle commands did not. Reading a
plan is not the same as exercising the actual command composition and adapters.

## Decision

- Every mutating command accepts a global `--dry-run`.
- A dry run performs the same reads and the same core decisions, prints the planned effects,
  and passes `dryRun` to effect adapters. It performs no branch push, PR create/close, marker
  write, tag create, artifact write, or registry publish.
- `prepare --dry-run` writes only to `--out-dir`; it does not create a commit in the working
  tree.
- `publish --dry-run` stops after `snapshot` and the core `PublishPlan`: no build, stage,
  smoke, publish, or post-verify.
- `pr sync --dry-run` prints the `SyncPlan` without closing, deleting, or dispatching.
- The core does not change; dry run is an orchestration flag and an adapter obligation.
- `EffectOptions.dryRun` is part of the port contracts for `Git`, `Forge`, and `ArtifactStore`;
  `PublishContext.dryRun` covers publishers.
- Dry-run output is a plan, not a guarantee: it proves the decisions and intended effects, not
  that a real registry would accept them.

## Consequences

- The v0 acceptance run can rehearse the full flow before the single real `rc` publish.
- Adapter tests must assert “no writes” under dry run, not just the happy path.
- A dry run is not an approval gate and does not replace the publish environment; a real run
  still requires approval.
- Adding a new effect adapter requires implementing `dryRun` or explicitly failing when it is
  set.
