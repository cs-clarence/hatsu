# Adapter and configuration boundaries

Date: 2026-12-08
Status: accepted; the zero-dependency clause is superseded by [core-dependencies.md](core-dependencies.md)

## Context

Hatsu orchestrates existing release tools rather than replacing them. The risk is
boundary confusion: if every decision becomes an adapter, each repository reimplements
version math, channel ordering, and bundle validation, and Hatsu degrades into a config
framework. If nothing is an adapter, it cannot serve more than one forge, runner, or
registry.

## Decision

Three layers:

1. **Core policy** — pure, unit-tested: SemVer, channels, planning, bundle validation,
   publish planning, partial-release comparison, abandonment. It may use trusted supporting
   libraries; see [core-dependencies.md](core-dependencies.md).
2. **Ports** — typed interfaces for effects: `VersionEngine`, `ManifestSync`, `Git`,
   `Forge`, `ArtifactStore`, `Publisher`, `CiRuntime`, `CiWorkflow`, `Runtime`.
3. **Adapters** — implementations of ports for a specific tool.

Each capability is **gather → decide → apply**: an adapter reads facts, the core decides,
an adapter applies. Adapters never decide; the core never does I/O.

Two crossing contracts keep the layers honest:

- `bumpShape(group)` in the core derives the `BumpShape` the privilege-split validator
  enforces, so the allowlist is derived from file specs instead of maintained twice and the
  validator needs no adapter.
- Channels declare per-publisher `targets`; the core computes forward-only `PublishPlan`s
  from them, so channels stop being npm- or OCI-specific.

## Consequences

- Credentialed CI jobs run Hatsu's pinned core and configured adapter packages without running
  repository source or its build/test scripts.
- Decision functions are testable without a forge, registry, or network.
- Adding a forge, runner, engine, or registry is additive, as a built-in adapter or a
  configured plugin; changing policy is a reviewed core change.
- The lifecycle and security model are not configurable, so they cannot drift per repo.
