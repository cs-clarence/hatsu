# Tooling

> **Keeping this up to date:** This doc describes the tools used in this repository today. Update it in the same PR whenever a runtime, task runner, generator, or CLI is added, changed, or removed.

## Toolchain

- **Node.js (v26 LTS)** — runtime for Hatsu (`node --version`; confirmed `v26.13.1` on this machine). Node is the runtime; Bun is used only as the package manager.
- **Bun (1.4.4)** — package manager and workspace runner (`bun --version`; confirmed `1.4.4`), with a `catalog` in the root `package.json` and `workspace:^` for internal packages (`bun.lock`).
- **Omni (`omni`)** — workspace task runner and projection manager (`omni --version`; confirmed `0.21.0`).
    - `omni remote-sources install` — materialize pinned remote projections from `workspace.omni.yaml` into `.omni/sources/`.
    - `omni projection sync` — link the `swe-docs`, `swe-skills`, and local skills projections into the workspace.
    - `omni ignore sync` — synchronize Omni-managed entries in `.gitignore`.

## CLIs confirmed on this machine

- **`git`** (`2.56.1`) — version control, bundle creation, and tag/ref operations.
- **`gh`** (`2.106.1`) — GitHub CLI used by the GitHub forge adapter and release workflows.
- **`git-cliff`** (`2.14.2`) — version and changelog engine used by the shipped adapter.
- **`cargo-binstall`** (`1.26.0` locally) — installs prebuilt Rust binaries; generated workflows pin `1.29.0` for git-cliff.
- **`docker`** (`29.10.1`) — container builds and OCI registry operations (`docker buildx imagetools`).

## Quality tools

- **TypeScript 7** — type-checker (`bun run check:types`); configs in `packages/tsconfig`.
- **`@typescript/typescript6`** — JS compiler API for `unplugin-dts`, which TypeScript 7 no longer ships.
- **oxlint 1.97** — linter (`bun run check:lint`); config in `oxlint.config.ts`.
- **oxfmt 0.82** — formatter (`bun run format`, `bun run check:format`); config in `oxfmt.config.ts`.
- **Vitest 5.1** — test runner (`bun run test`); shared projects in `packages/vitest-config`.
- **Vite 8.4** — bundler for packages that ship a build; shared config in `packages/vite-config`.
- **zod 4** — schema and data modelling in `packages/schema`.
- **commander 15 + `@commander-js/extra-typings`** — CLI in `apps/cli`.

## Schema generation

- `bun run schema:generate` — regenerate `docs/schemas/hatsu.schema.json` from the zod config schema with `z.toJSONSchema`, then format.
- The committed JSON schema is generated; do not edit it by hand.
- `bun run test` fails when the file differs from the generator output (`json-schema.spec.ts`).

## Generate TypeScript projects

New packages come from the local Omni generator; the rules are in
[patterns/scaffolding.md](patterns/scaffolding.md).

```sh
omni gen run --name ts-package --output packages/my-package \
  --use-defaults --value package_name=my-package \
  --value release_group=core --value integration_test=false --save-session=false
bun install
bun run check:versions
omni -i run check test build -p @hatsu-js/my-package
```

`release_group=core` adds the package to the core include list in `cliff.toml`;
`release_group=tooling` registers an independent package; `none` leaves release config
unchanged. `bun run check:versions` verifies the chosen group and manifest versions.

The generator is at `omni/generators/ts-package`, copied from launchpad-kit/launchpad and
originally Pureform; its [README](../omni/generators/ts-package/README.md) records the
provenance and the Hatsu adaptations.

## Release configuration

The repository's single source of truth for release configuration is `hatsu.config.ts` (resolved to `hatsu.config.lock.json`).

- `hatsu.config.ts` / `hatsu.config.lock.json` — defines the `core` driver group (shipped packages and `apps/**`) and the independent tooling groups (`@hatsu-js/tsconfig`, `@hatsu-js/vite-config`, `@hatsu-js/vitest-config`). New packages are wired into `hatsu.config.ts` through the `ts-package` generator's anchors.
- `cliff.toml` — its `[bump]`, `[remote.github]`, `[changelog]`, and `[git]` (including `tag_pattern` and `commit_parsers`) sections are synced from `hatsu.config.lock.json` via `hatsu config sync`.
- `tooling/versions.ts` — reads `hatsu.config.lock.json`, syncs the selected manifests and refreshes `bun.lock`; `check` verifies all versions and group registration.
- `bun run check:versions` — runs the version consistency check.
- `bun run hooks:install` — installs the Hatsu-managed `commit-msg` hook (`hatsu hooks install`) to verify commit headers with `hatsu commit verify`.

## Omni workspace

- `workspace.omni.yaml` — projects, local generator discovery, and projections.
- `omni/projections/skills` — a local projection that installs the `unslop` skill from `cursor/plugins` into `.agents/skills`.
- `omni/generators/ts-package` — the TypeScript package generator.
- `omni/presets` — shared project presets (`ts`, `ts-vite-lib`, `ts-vite-app`, `ts-vite-script`, `ts-vite-test`).

## Workspace packages

- `packages/tsconfig` — shared `tsconfig` bases (`base.json`, `node.json`, `types.json`, `with-paths.json`).
- `packages/vitest-config` — shared Vitest projects (`unit`, `integration`, `component`, `e2e`, `service`).
- `packages/vite-config` — shared Vite build config for libraries, apps, scripts, and tests.
- `packages/schema` — zod schemas and inferred types for `hatsu.config.ts` and the resolved lock.
- `packages/config` — `defineConfig` and the deep-merge contract used by presets.
- `packages/presets` — pure config presets (`nodeLibrary`, `nodeMonorepo`, `githubActions`).
- `packages/plugin-api` — port interfaces, `HatsuPlugin`, and the plugin API version.
- `packages/manifest-sync` — built-in `ManifestSync`: JSON/JSONC/YAML/TOML versions, regex patterns, lockfile refresh.
- `packages/command-runner` — Node `CommandRunner` over argv-only subprocesses.
- `packages/artifact-store` — `DirArtifactStore` and `CiArtifactStore`: SHA-256 file hashes and `SHA256SUMS`.
- `packages/publisher-npm` — npm publisher: snapshot, pack fallback, publish, dist-tag moves, inspect, init.
- `packages/publisher-oci` — OCI publisher: buildx archives, staging tags, smoke, manifest copies, inspect.
- `packages/publisher-cloudflare-pages` — Cloudflare Pages publisher: Direct Upload v4 REST API, BLAKE3 asset hashing, snapshot, publish, inspect, post-verify, init.
- `packages/adapters-git` — local `Git` plumbing through the command runner.
- `packages/adapters-git-cliff` — git-cliff `VersionEngine` for detection and scoped changelogs.
- `packages/adapters-github` — GitHub `Forge`: refs, tags, PRs, checks, dispatch, comments/markers.
- `packages/core` — pure release policy; no I/O; may use trusted, pinned libraries.
- `apps/cli` — the `hatsu` command; runs from source with `node apps/cli/src/cli/index.ts` (Node 26 strips types). It builds in two modes: `dist/cli.mjs` (`build:npm`, unbundled with external dependencies for independent npm publishing) and `dist/bundle/hatsu.mjs` (`build:bundle`, a single tree-shaken self-contained bundle with all dependencies inlined for CI workflow download and SRI verification).
