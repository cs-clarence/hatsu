# Lock records env, never local overrides

Date: 2026-12-08
Status: accepted

## Context

`hatsu.config.ts` is lowered to a committed lock. Two inputs could make the lock differ by
machine: the `RELEASE_CONFIG_*` allowlist and a git-ignored `hatsu.config.local.ts`. The first is
part of the policy and must be auditable; the second is a developer convenience and must not
enter the artifact CI executes. Recording local overrides in the committed lock would either
leak machine-specific values or make the hash fail on every CI run.

## Decision

- The lock records allowlisted `RELEASE_CONFIG_*` values in a top-level `env` map.
- `configHash` is SHA-256 over canonical `{ config, env }`, so a changed environment changes
  the lock and is reviewable.
- `hatsu.config.local.ts` is merged only by `hatsu config resolve --local --out <path>`.
  That writes a development lock; it is never the committed `hatsu.config.lock.json`.
- `hatsu config check` fails when a local override file exists, so CI cannot depend on one.
- The lock has no `localSource` or `sources` field; the committed lock has exactly one source.

## Consequences

- The committed lock is machine-independent and safe to review and execute in CI.
- Local experimentation still works, against a separate output path.
- A changed `RELEASE_CONFIG_*` value is a visible lock diff, not an invisible environment
  difference.
- Supporting local overrides in CI would require a new, explicit decision; it is not a
  silent fallback.
