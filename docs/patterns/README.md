# Patterns

> **Keeping this up to date:** These docs describe the patterns this repository follows today. When a pattern changes, update its file, its example paths, and this index in the same PR; delete stale entries rather than leaving them behind.

| Pattern                                         | Status  | Summary                                                                                 |
| ----------------------------------------------- | ------- | --------------------------------------------------------------------------------------- |
| [System interface](system-interface.md)         | Adopted | Abstract filesystem, working directory, args, and env via `@omni-oss/system-interface`. |
| [Policy core isolation](policy-core.md)         | Adopted | Keep release decisions pure; trusted libraries are allowed, I/O is not.                 |
| [Command runner](command-runner.md)             | Adopted | Execute external CLIs through an injectable `CommandRunner` port.                       |
| [Gather, decide, apply](gather-decide-apply.md) | Adopted | Split capabilities into adapter facts, pure decisions, and adapter effects.             |
| [Scaffolding](scaffolding.md)                   | Adopted | Generate new packages with the local Omni `ts-package` generator and shared presets.    |
