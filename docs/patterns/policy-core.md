# Policy core isolation

> **Keeping this up to date:** Update this file and [`README.md`](README.md) in the same PR when the pattern changes.

- **Problem:** Credentialed CI jobs (push, tag, publish) must execute release policy decisions without running repository source or its build/test scripts. At the same time, hand-rolling SemVer, globbing, and canonical JSON is error-prone.
- **Approach:** The core owns the release decisions and stays **pure**: no filesystem, process, network, clock, or ambient environment access, and no repository code. It may use trusted supporting libraries (declared with `catalog:`) for pure computation. If a capability needs I/O, it belongs behind a port and an adapter, not in a library call inside a decision.
- **Examples:** [`packages/core/src/channels.ts`](../../packages/core/src/channels.ts), [`packages/core/src/semver-compare.ts`](../../packages/core/src/semver-compare.ts). Types may still be imported with `import type` from `@hatsu-js/schema` when only the shape is needed.
- **Avoid:** importing an adapter, repository code, or a dependency that reads files, runs processes, or calls the network from `packages/core`. When a supporting library is added, it must be reviewed and pinned like any other dependency.
- **Why it is safe:** Credentialed jobs run Hatsu's pinned core/CLI and configured adapter packages, not repository source. See [core-dependencies.md](../decisions/core-dependencies.md).
