# Release data: changelog scope, bundle envelope, lockfiles

Date: 2026-12-09
Status: accepted

## Context

Three details decide what `prepare` produces and what `validate-bundle` can prove: how a group's
changelog is scoped, how the bundle is described, and how an opaque lockfile is validated.

## Decision

- **Changelog scope.** A group may declare `changelog.scope?: string[]` globs; the default is
  the directories of the group's file specs. The engine contract becomes
  `changelog(ctx, range, scope)`. A follower's section contains only commits touching its scope.
  An adapter that cannot path-filter must fail with a problem rather than render a misleading
  section.
- **Bundle envelope.** `prepare` writes a sidecar `hatsu.bundle.json` with `apiVersion`,
  `configHash`, version, line, channel, head, parent, `bodySha256`, `bundleSha256`, and the file
  list. `validate-bundle` reads bundle + envelope + body; `push` re-runs validation instead of
  trusting a previous verdict.
- **Lockfile rule.** The validator allows an owned lockfile path in the bump commit and does not
  attempt to prove line-level content. The repository's frozen install/CI is the content guard.
  A future `reproduce` mode can re-run `refresh` and compare, but it is not part of the pure
  validator.

## Consequences

- Per-group changelogs are meaningful for followers without duplicating the driver's section.
- The bundle handoff is explicit, hashed, and policy-bound by `configHash`.
- Lockfile validation has a documented residual risk instead of a false guarantee.
