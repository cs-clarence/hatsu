# Configuration is code, executed once

Date: 2026-12-08
Status: accepted

## Context

Hatsu needs a repository config rich enough for monorepos, channels, and per-publisher
targets. YAML is declarative and diffable, but repeats package lists, cannot derive from
the workspace, and offers no type checking. TypeScript gives composition, presets, and
authoring-time errors.

The obstacle is security. Hatsu's privilege split requires that the credentialed jobs —
`validate-bundle`, `push`, `tag`, `publish` — run **no repository code** with a write
token or an OIDC credential. A `.ts` config is code.

## Decision

Author in `hatsu.config.ts`; lower it to a committed data lock; execute the lock.

```
hatsu.config.ts --resolve (untrusted)--> hatsu.config.lock.json --read--> every phase
```

- `hatsu config resolve` evaluates the config to canonical JSON, hashes it, and writes
  `hatsu.config.lock.json`. The lock records the allowlisted `RELEASE_CONFIG_*` values in
  `env`, and the hash covers `{ config, env }`.
- Credentialed commands read the lock and fail when it is missing, stale, or invalid.
  They never evaluate a `.ts` file.
- `hatsu config check` fails in CI when the lock no longer matches its source, or when a
  `hatsu.config.local.ts` is present.
- Per-machine overrides are merged only by `hatsu config resolve --local --out <path>`; that
  development lock is never the committed one.

Determinism is required for the hash to mean anything: the config is a pure function of
the repository tree — no network, no clock, no `process.env` beyond a recorded
`RELEASE_CONFIG_*` allowlist — and the resolved value is JSON-serializable, so hooks are
command arrays rather than closures. Erasable TypeScript syntax only, because Node strips
types rather than transpiling.

## Consequences

- Composition, presets, and type checking at authoring time.
- Credentialed jobs keep executing zero repository code; the lock is the reviewed artifact.
- The committed lock is machine-independent: local overrides cannot leak into CI, and a
  changed `RELEASE_CONFIG_*` value invalidates the hash.
- `.ts` configs need a resolver step in CI, which `hatsu ci generate` wires in.
- A stale lock is a hard failure, never a silent fallback to the source.
