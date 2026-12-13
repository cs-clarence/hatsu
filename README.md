# Hatsu

Hatsu is a CI-agnostic release orchestrator driven by one repository config (`hatsu.config.ts`). It plans the next version, prepares one reviewable release commit and changelog, opens and reconciles release PRs, creates the tag after required checks pass, and publishes through privilege-split workflows. It does not run your tests or replace your CI — it gates releases on the checks you already run.

## What Hatsu v0 supports

- **Forge & CI:** GitHub + generated privilege-split GitHub Actions workflows (`release-pr.yaml`, `release-pr-sync.yaml`, `release-tag.yaml`, `release.yaml`, `commits.yaml`, plus `hatsu-setup` and `hatsu-fetch` composite actions), environment provisioning (`hatsu ci setup`), and action SHA pin resolution (`hatsu ci update-pins`).
- **Versioning & changelogs:** `git-cliff` engine, multi-group release lines, channel-rank changelog rollups (`changelog.rollup`), forge-neutral `CHANGELOG.md` with forge-enriched PR descriptions, and managed `cliff.toml` sync (`hatsu config sync`).
- **Lossless manifest sync:** JSON, JSONC, YAML, TOML, and native XML (`.xml`, `.csproj`, `.props`, `.targets`, `.nuspec`) with dotted `field` paths (e.g. `package.version`, `project.version`, `Project.PropertyGroup.Version`), plus regex `pattern` and `lockfile` refresh.
- **Publishers:** built-in `npm` (OIDC Trusted Publishing with `--provenance`, `bun pm pack` workspace rewriting, idempotent partial-publish resume), `oci` (GHCR buildx archives, staging, smoke), and `github-release` (release creation + asset uploads).
- **Commit governance:** `hatsu commit verify` (file, `--message`, `--range`), `hatsu hooks install`, and generated PR title + commit verification (`commits.yaml`).

## Use Hatsu

Install or run the CLI from npm:

```sh
npx @hatsu-js/cli@next --help
```

Or build from source (emits both the unbundled npm binary `dist/cli.mjs` and the standalone tree-shaken bundle `dist/bundle/hatsu.mjs`):

```sh
bun install
bun run build
node apps/cli/dist/bundle/hatsu.mjs --help
```

- [User docs](docs/user/README.md)
- [Quickstart](docs/user/quickstart.md)
- [Configure Hatsu](docs/user/configuration.md)
- [Use GitHub Actions](docs/user/github-actions.md)
- [CLI reference](docs/user/cli.md)

## Develop

```sh
bun install
bun run check          # types, lint, format
bun run test
bun run build
bun run check:versions
```

- Architecture: [docs/architecture.md](docs/architecture.md)
- Config reference: [docs/config-schema.md](docs/config-schema.md)
- Design: [docs/design/](docs/design/)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)

## License

Apache-2.0. See [LICENSE](LICENSE).
