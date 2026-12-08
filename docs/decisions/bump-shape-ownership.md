# BumpShape is a core decision

Date: 2026-12-08
Status: accepted

## Context

The privilege-split validator must know which paths and lines a legal bump commit may touch.
Two placements were possible: the `ManifestSync` adapter derives a `BumpShape` via
`describe(group)`, or the pure core derives it from the group's file specs. The former makes
the credential-bearing `validate-bundle` phase depend on an adapter, which breaks the purity
rule; it also lets two adapters derive different shapes for the same config.

## Decision

- `bumpShape(group)` is a pure core decision over `FileSpec`s. It yields `allowedPaths` and
  the `versionOnly` line patterns.
- `ManifestSync` only reads, writes, and checks files. It does not decide or describe a
  legal bump commit.
- The bundle validator consumes the core shape and needs no adapter, no repository dependency
  install, and no repository code.
- Resource limits (file size, PR body size, tag length) are not part of `BumpShape` in v0.

## Consequences

- The credentialed validation path stays pure and free of repository dependencies.
- A custom `exec` sync adapter cannot loosen the shape by deriving its own; it must write
  within the core-derived spec or the change is reviewed as a core change.
- Adding a new `FileSpec` kind requires a core `bumpShape` update and tests, which is the
  intended cost.
