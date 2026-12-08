# Config lock: JCS and published package names

Date: 2026-12-09
Status: accepted

## Context

Two user-facing contracts were still open: the canonical form hashed into the lock, and the
package names users import from `hatsu.config.ts`. Both are hard to change after release.

## Decision

- **Canonical JSON is RFC 8785 (JCS).** `configHash` is SHA-256 over JCS of `{ config, env }`.
  This removes ambiguity around key ordering, string escaping, and number formatting, including
  arbitrary plugin `options`.
- **Published packages are scoped.** The authoring imports are:
    - `@hatsu-js/config` — `defineConfig` and merge
    - `@hatsu-js/presets` — `nodeLibrary`, `nodeMonorepo`, `githubActions`
    - `@hatsu-js/cli` — the `hatsu` bin
    - `@hatsu-js/schema` and `@hatsu-js/plugin-api` — types for plugin authors
      No unscoped `hatsu` umbrella package is introduced; the bin keeps the `hatsu` name.

## Consequences

- The lock hash has a real specification and test vectors.
- Docs and config examples import `@hatsu-js/config`, not `hatsu/config`.
- Package boundaries stay visible; plugin authors can depend on stable type packages.
