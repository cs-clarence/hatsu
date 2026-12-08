# System interface

> **Keeping this up to date:** Update this file and [`README.md`](README.md) in the same PR when the pattern changes.

- **Problem:** Filesystem, working directory, CLI argument, and environment access need to be deterministic, capability-scoped, and testable without touching the host OS.
- **Approach:** Inject `System` (`FileSystem`, `Process`, `Env`) from `@omni-oss/system-interface`. Production entrypoints wire `NodeFileSystem` + `NodeProcess`; tests wire `VirtualFileSystem` + `VirtualProcess`.
- **Avoid:** Direct `node:fs` or `process.env` reads inside orchestration or policy modules.
- **Examples:** [Architecture §1](../architecture.md#1-runtime--system-layer); the CLI wiring lands with the first adapter (M3).
