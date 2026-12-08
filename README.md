# Hatsu

CI-agnostic release orchestrator: release PRs, tags, and publishing driven by one
repository config, with adapters for Cocogitto, GitHub Actions, npm, and OCI.

- Architecture: [docs/architecture.md](docs/architecture.md)
- Config: [docs/config-schema.md](docs/config-schema.md)
- Design: [docs/design/](docs/design/)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)

## Develop

```sh
bun install
bun run check   # types, lint, format
bun run test
bun run build
```
