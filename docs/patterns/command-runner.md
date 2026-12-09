# Command runner

> **Keeping this up to date:** Update this file and [`README.md`](README.md) in the same PR when the pattern changes.

- **Problem:** Adapters invoke external binaries (`git`, `git-cliff`, `npm`, `docker`, `gh`) whose behavior must be testable without live tools or network calls.
- **Approach:** Wrap subprocess execution behind an injectable `CommandRunner` port returning structured `{ code, stdout, stderr }` results; inject fake runners in unit tests.
- **Avoid:** Calling `node:child_process` directly from policy or orchestration logic.
- **Examples:** [Architecture §4](../architecture.md#4-ports--adapters); the `Git` and `Forge` adapters consume the port, and the first binding lands with M3.
