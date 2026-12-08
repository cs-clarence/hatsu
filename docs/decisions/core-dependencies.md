# Core may use supporting libraries

Date: 2026-12-08
Status: accepted

## Context

The core was originally specified as zero-dependency so credentialed CI jobs could execute
release decisions without installing a third-party tree. That conflates two different
dependency sets: the repository's dependencies, which are untrusted, and Hatsu's own
dependencies, which are reviewed and pinned. Hand-rolling SemVer parsing, glob matching, or
canonical JSON is more risk than using a vetted library, and it makes the core harder to
maintain without improving the security boundary.

## Decision

- The core owns release **business logic**; it is not defined by an empty dependency list.
- It remains **pure**: no filesystem, process, network, clock, or ambient environment access,
  and no repository code. Effects stay behind ports.
- It may use trusted supporting libraries for pure computation — SemVer, glob matching,
  canonical JSON, schema validation — declared with `catalog:` and reviewed like any other
  dependency.
- A core dependency must not perform I/O on the core's behalf. If a capability needs I/O, it
  belongs in an adapter, not in a library call inside a decision.
- Credentialed jobs install only Hatsu's pinned runtime and configured adapter packages. They
  never run repository source or its build/test scripts.
- Type-only imports from `@hatsu-js/schema` remain the default; runtime use is allowed when a
  decision genuinely needs it.

## Consequences

- Less bespoke parsing and matching logic; core changes may add a reviewed dependency.
- The credential path must ship or install Hatsu's dependencies; bundling the CLI stays the
  default way to keep the token-bearing job free of a repository install.
- Purity is enforced by review and tests, not by an empty `dependencies` field.
- Adapters still own every effect; a library that reads files or calls a network is not a
  core dependency.
