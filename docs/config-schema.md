# Configuration (`hatsu.config.ts`)

Hatsu is configured in TypeScript for composition, type safety, and presets, with static
YAML/JSON as an escape hatch for repositories that prefer data. A `.ts` config is code, so
it is evaluated **once, in the untrusted phase**, and lowered to a committed data lock.
Credentialed jobs read the lock and never execute repository code.

```
hatsu.config.ts ──resolve (untrusted/dev)──► hatsu.config.lock.json ──read──► every phase
        ▲                                            │
        └──────── hatsu config check fails if the lock is stale ────────────┘
```

## Two-phase model

1. **Author** — `hatsu.config.ts` may compose, loop, import local modules, and read the
   working tree.
2. **Resolve** — `hatsu config resolve` evaluates it to plain JSON, canonicalizes, hashes,
   and writes `hatsu.config.lock.json`. Commit the lock.
3. **Execute** — `guard`, `verify`, `validate-bundle`, `push`, `tag`, `publish` load the
   lock. They fail if it is missing or if it does not validate. They never evaluate `.ts`.

The lock diff is the release policy of a given commit, reviewable like any other file —
strictly better auditability than a YAML file that can be edited without a visible hash.

## Vocabulary

`releasePr` names a lifecycle role, not a forge: the reviewable change that carries the
bump (GitHub PR, GitLab MR, Gerrit CL). The privilege split and create-only tagging are
invariants, not knobs.

Policy sections — `repository` identity, `engine` policy, `channels`, `versioning`,
`releasePr`, `tagging`, `publish` — are platform-neutral. Only `ci` and each adapter's
`options` bag may name a runner or forge concept (cron syntax, check apps, approval
environments). If a field only makes sense on GitHub, it is not policy yet.

## Determinism rules

Config is a pure function of the repository tree:

- No network, no clock.
- No `process.env`, except an explicit `RELEASE_CONFIG_*` allowlist whose values are recorded
  in the lock's `env` map and hashed with the config.
- Local file reads (workspaces, manifests) are allowed and expected.
- The resolved value is JSON-serializable. A function, class instance, or `Symbol` in the
  output is a **resolve error**; hooks are command arrays, not closures.
- `.ts` config uses **erasable syntax only** (Node strips types): no `enum`, `namespace`,
  parameter properties, or decorators.

## Loading

`hatsu.config.ts` may import `@hatsu-js/config` (types and `defineConfig`), `node:` built-ins,
JSON, and local `.ts` modules. It runs with Node's native type stripping; the resolver
reports syntax it cannot strip instead of transpiling silently.

## Static configs

Repositories that prefer data can author `hatsu.config.yaml` or `hatsu.config.json`
instead. The source discovers **exactly one** of `hatsu.config.ts`, `hatsu.config.yaml`,
`hatsu.config.json`; two present is an error, never a silent precedence. Static sources
hold the resolved shape directly and cannot compose:

```yaml
# yaml-language-server: $schema=./docs/schemas/hatsu.schema.json
repository: { forge: github, owner: acme, name: my-lib }
engine: { adapter: git-cliff }
channels:
    - {
          name: stable,
          rank: 1,
          preRelease: null,
          supports: [major, minor, patch],
          targets: { npm: { tag: latest } },
      }
versioning:
    groups:
        default:
            role: driver
            versionSource: package.json
            trigger: { from: paths, include: ["**"] }
            tag: "v{{version}}"
            files: [{ path: package.json, kind: manifest }]
            changelog: { path: CHANGELOG.md }
publish:
    enabled: true
    publishers: [{ id: npm, adapter: npm, packages: [{ name: "@acme/my-lib", dir: "." }] }]
```

`hatsu config resolve` reads any of the three and writes the same lock, so execution,
`hatsu ci generate`, and `hatsu ci check` never learn which source was used. The static
schema is generated from `packages/schema/src/config.ts`; run `bun run schema:generate`
instead of editing it by hand. The schema is
[`schemas/hatsu.schema.json`](schemas/hatsu.schema.json); the lock schema is
[`schemas/hatsu.lock.schema.json`](schemas/hatsu.lock.schema.json).

---

## Full example: `launchpad-kit/launchpad`

```ts
import { defineConfig } from "@hatsu-js/config";

const shipped = [
    "packages/services",
    "packages/database",
    "packages/dokku",
    "packages/auth",
    "packages/client-core",
    "packages/contracts",
    "packages/sdk",
    "packages/alias-router",
    "apps",
];

const manifests = [
    "package.json",
    ...["packages/contracts", "packages/sdk", "packages/client-core", "apps/cli", "apps/mcp"].map(
        (dir) => `${dir}/package.json`,
    ),
].map((path) => ({ path, kind: "manifest" as const }));

export default defineConfig({
    repository: {
        forge: "github",
        owner: "launchpad-kit",
        name: "launchpad",
        baseBranch: "main",
        tagPrefix: "v",
    },

    engine: {
        adapter: "git-cliff",
        mode: "detect-and-render",
        options: { config: "cliff.toml" },
    },

    channels: [
        {
            name: "rc",
            rank: 3,
            preRelease: "-rc.N",
            supports: ["major", "minor", "patch"],
            targets: { npm: { tag: "next" }, ghcr: { exact: true, tags: ["rc", "next"] } },
        },
        {
            name: "stable",
            rank: 4,
            preRelease: null,
            supports: ["major", "minor", "patch"],
            targets: { npm: { tag: "latest" }, ghcr: { exact: true, tags: ["{{X.Y}}", "latest"] } },
        },
    ],

    versioning: {
        groups: {
            core: {
                role: "driver",
                versionSource: "package.json",
                trigger: {
                    from: "paths",
                    include: [
                        ...shipped.map((dir) => `${dir}/**`),
                        "containers/**",
                        "docker-compose.yaml",
                    ],
                },
                tag: "v{{version}}",
                files: [
                    ...manifests,
                    {
                        path: "bun.lock",
                        kind: "lockfile",
                        refresh: ["bun", "install", "--lockfile-only"],
                    },
                    {
                        path: "apps/cli/src/version.ts",
                        kind: "pattern",
                        pattern: 'export const VERSION = "(?<version>[^"]+)"',
                        replace: 'export const VERSION = "{{version}}"',
                    },
                ],
                changelog: { path: "CHANGELOG.md", scope: ["packages/**"] },
                check: ["omni", "-i", "run", "check:versions"],
            },
            "@launchpad-kit/tsconfig": {
                role: "follower",
                follows: "core",
                files: [{ path: "packages/tsconfig/package.json", kind: "manifest" }],
                changelog: { path: "packages/tsconfig/CHANGELOG.md" },
            },
            "@launchpad-kit/vite-config": {
                role: "follower",
                follows: "core",
                files: [{ path: "packages/vite-config/package.json", kind: "manifest" }],
                changelog: { path: "packages/vite-config/CHANGELOG.md" },
            },
            "@launchpad-kit/vitest-config": {
                role: "follower",
                follows: "core",
                files: [{ path: "packages/vitest-config/package.json", kind: "manifest" }],
                changelog: { path: "packages/vitest-config/CHANGELOG.md" },
            },
        },
    },

    releasePr: {
        enabled: true,
        sync: { enabled: true, maxAttempts: 5 },
    },

    tagging: {
        requiredChecks: [{ name: "CI Passed" }],
        wait: { mode: "poll", timeoutSeconds: 7200, intervalSeconds: 60 },
    },

    publish: {
        enabled: true,
        artifacts: { store: "ci" },
        checks: {
            previousRelease: true,
            abandonmentFile: "tooling/abandoned-releases.json",
            retryWindowHours: 48,
        },
        verify: [["omni", "-i", "run", "check", "test", "build"]],
        after: [["gh", "workflow", "run", "release-assets.yaml"]],
        publishers: [
            {
                id: "npm",
                adapter: "npm",
                order: 1,
                provenance: true,
                fallbackTag: "retry",
                build: ["bun", "tooling/package-clients.ts", "pack", "--out", "{{outDir}}"],
                smoke: ["omni", "-i", "run", "test:packages"],
                packages: [
                    { name: "@launchpad-kit/contracts", dir: "packages/contracts" },
                    { name: "@launchpad-kit/sdk", dir: "packages/sdk" },
                    { name: "@launchpad-kit/client-core", dir: "packages/client-core" },
                    { name: "@launchpad-kit/cli", dir: "apps/cli" },
                    { name: "@launchpad-kit/mcp", dir: "apps/mcp" },
                ],
            },
            {
                id: "ghcr",
                adapter: "oci",
                order: 2,
                registry: "ghcr.io/launchpad-kit",
                versionLabel: "org.opencontainers.image.version",
                stagingTag: "sha-{{sha}}",
                attest: true,
                images: [
                    {
                        name: "launchpad-controller",
                        dockerfile: "apps/controller/Dockerfile",
                        context: ".",
                    },
                    {
                        name: "launchpad-worker",
                        dockerfile: "apps/worker/Dockerfile",
                        context: ".",
                    },
                    {
                        name: "launchpad-router",
                        dockerfile: "apps/router/Dockerfile",
                        context: ".",
                    },
                    {
                        name: "launchpad-admin",
                        dockerfile: "apps/controller/Dockerfile",
                        target: "admin",
                        context: ".",
                    },
                    {
                        name: "launchpad-dokku",
                        dockerfile: "containers/dokku/Dockerfile",
                        context: ".",
                    },
                ],
            },
        ],
    },

    ci: {
        adapter: "github-actions",
        node: "26",
        pin: "sha",
        cli: { version: "0.1.0", integrity: "sha512-…" },
        schedules: { releasePrSync: "*/5 * * * *", tagReconcile: "*/15 * * * *" },
        workflows: {
            releasePr: ".github/workflows/release-pr.yaml",
            sync: ".github/workflows/release-pr-sync.yaml",
            tag: ".github/workflows/release-tag.yaml",
            publish: ".github/workflows/release.yaml",
        },
        environments: { releasePr: "release-pr", tag: "release-tag", publish: "release" },
    },
});
```

## Minimal example

```ts
import { defineConfig } from "@hatsu-js/config";

export default defineConfig({
    repository: { forge: "github", owner: "acme", name: "my-lib" },
    engine: { adapter: "git-cliff" },
    channels: [
        {
            name: "stable",
            rank: 1,
            preRelease: null,
            supports: ["major", "minor", "patch"],
            targets: { npm: { tag: "latest" } },
        },
    ],
    versioning: {
        groups: {
            default: {
                role: "driver",
                versionSource: "package.json",
                trigger: { from: "paths", include: ["**"] },
                tag: "v{{version}}",
                files: [
                    { path: "package.json", kind: "manifest" },
                    {
                        path: "package-lock.json",
                        kind: "lockfile",
                        refresh: ["npm", "install", "--package-lock-only"],
                    },
                ],
                changelog: { path: "CHANGELOG.md", scope: ["packages/**"] },
            },
        },
    },
    publish: {
        enabled: true,
        publishers: [
            {
                id: "npm",
                adapter: "npm",
                provenance: true,
                packages: [{ name: "@acme/my-lib", dir: "." }],
            },
        ],
    },
    ci: { adapter: "github-actions" },
});
```

## Composition and presets

`defineConfig` accepts one or more partials and deep-merges objects left to right,
replacing arrays and skipping `undefined`. That contract is what makes presets composable:

```ts
import { defineConfig } from "@hatsu-js/config";
import { nodeLibrary, githubActions } from "@hatsu-js/presets";

export default defineConfig(
    nodeLibrary({ name: "@acme/my-lib", dir: "." }),
    githubActions({ node: "26" }),
);
```

Presets shipped in v0, each returning a partial:

| Preset                | Provides                                                                     |
| --------------------- | ---------------------------------------------------------------------------- |
| `nodeLibrary(opts)`   | one driver, `package.json` + lockfile, changelog, npm publisher              |
| `nodeMonorepo(opts)`  | driver + followers from workspace globs, path triggers, per-group changelogs |
| `githubActions(opts)` | `ci` block with the four workflow paths and environments                     |

Per-machine overrides go in a git-ignored `hatsu.config.local.ts`, merged only by
`hatsu config resolve --local --out <path>`. That output is a development lock and is never
written to the committed `hatsu.config.lock.json`. `hatsu config check` fails if the local
file exists, so CI never depends on it.

## The lock

```json
{
    "schemaVersion": 1,
    "source": "hatsu.config.ts",
    "env": {},
    "configHash": "sha256-3f1c…",
    "config": { "repository": {}, "engine": {}, "channels": [], "versioning": {} }
}
```

- `configHash` is SHA-256 over RFC 8785 (JCS) canonical JSON of `{ config, env }`.
- `env` records the allowlisted `RELEASE_CONFIG_*` values used during resolution; it is part
  of the hash, so a changed environment changes the lock.
- `source` records which file was resolved, so the lock is auditable for any source.
- `plugins` is normalized to `[{ id, options }]` in the lock, whichever source form was used.
- Plugin package versions are pinned by the repository's package manager lock, not duplicated
  here; the package manager installs them, and Hatsu loads the installed package.
- Local overrides never appear here; they use a separate development lock.
- The lock schema is [`schemas/hatsu.lock.schema.json`](schemas/hatsu.lock.schema.json);
  its `config` points at [`schemas/hatsu.schema.json`](schemas/hatsu.schema.json).
- `hatsu ci generate` derives the pipelines from the lock, so generation and execution
  cannot read different policies.

## Commands

| Command                                         | Reads the source file | Purpose                                                                   |
| ----------------------------------------------- | --------------------- | ------------------------------------------------------------------------- |
| `hatsu config resolve [--out <path>] [--local]` | yes                   | Evaluate `.ts`, or parse YAML/JSON, then canonicalize and write the lock. |
| `hatsu config check`                            | yes                   | Fail if the lock is stale or invalid, or if a local override is present.  |
| `hatsu config validate`                         | no (reads lock)       | Semantic checks on the resolved data.                                     |
| everything else                                 | no                    | Reads the lock.                                                           |

## Section reference

| Key          | Required | Purpose                                                                                   |
| ------------ | -------- | ----------------------------------------------------------------------------------------- |
| `repository` | yes      | Forge, base branch, tag prefix.                                                           |
| `engine`     | yes      | Version/changelog engine and mode.                                                        |
| `channels`   | yes      | Ordered channels with per-publisher targets.                                              |
| `versioning` | yes      | Version groups (drivers and followers). See [design/versioning.md](design/versioning.md). |
| `plugins`    | no       | Adapter packages and their options.                                                       |
| `releasePr`  | no       | Release lifecycle: commit/PR templates and sync policy.                                   |
| `tagging`    | no       | Required checks and wait trigger.                                                         |
| `publish`    | no       | Verification, artifacts, retry/ledger, post-hooks, publishers.                            |
| `ci`         | no       | CI adapter, Hatsu pin, schedules, workflows, environments.                                |

### `channels[].targets`

Keyed by publisher id. The core reads `exact` (default `true`), `tag`, and `tags` to
compute forward-only moves and no-regression; other fields are the publisher's to validate.

### `plugins`

`plugins` declares adapter packages and their options. The same forms work in TypeScript,
JSON, and YAML:

```ts
plugins: ["@acme/hatsu-registries"]
plugins: [{ "@acme/hatsu-cloud": { region: "eu" } }]
plugins: { "@acme/hatsu-cloud": { region: "eu" }, "@acme/hatsu-npm": {} }
```

TypeScript configs may also import a package's factory and call it:

```ts
import ghcrPlugin from "@acme/hatsu-ghcr";
export default defineConfig({ plugins: [ghcrPlugin({ someOption: true })] });
```

The same declaration in YAML:

```yaml
plugins:
    "@acme/hatsu-cloud": { region: eu }
    "@acme/hatsu-npm": {}
```

A plugin may provide several adapters. Reference the host-namespaced id in the slot:

```ts
publish: {
    publishers: [{ id: "ghcr", adapter: "@acme/hatsu-cloud/ghcr", order: 1 }],
},
```

- A package provides one or more adapters. A local id `ghcr` in `@acme/hatsu-cloud` is
  exposed as `@acme/hatsu-cloud/ghcr`; the host does the namespacing, never the plugin.
- Adapter slots reference the namespaced id: `engine.adapter`, `repository.forge`,
  `publish.artifacts.store`, `publish.publishers[].adapter`, `ci.adapter`.
- Built-ins need no `plugins` entry. Use the bare id (`npm`, `ghcr`, `github`, `git-cliff`,
  `ci`, `dir`, …) or `builtin/<id>`. The `builtin` namespace and bare built-in ids are
  reserved.
- Plugin ids are unique; local ids are unique within a plugin; fully qualified adapter ids
  are unique across built-ins and plugins.
- Options belong to the plugin, not the adapter slot. The package's factory receives them.
- Plugin packages are normal repository dependencies. The package manager's lockfile pins
  them and the package manager installs them; Hatsu loads the installed package and ships no
  separate plugin installer.
- Plugins implement ports; they cannot change SemVer, channels, bundle validation, publish
  planning, sync, or the lifecycle.
- Package loading is post-v0; the shape, namespacing, and validation rules are reserved now.
  Built-ins keep working unchanged.

### `tagging.requiredChecks` and `tagging.wait`

`requiredChecks` names pre-existing forge checks; Hatsu never generates, discovers, or parses
them. Only a completed `success` passes; `skipped` and `neutral` fail unless
`allowSkipped: true`. If any run for a required name is still pending, the check is pending.
`wait.mode` is `poll` (default) or `ci-event`; the latter is implemented by the CI adapter
and still re-verifies the tag before creating it. A scheduled `ci.schedules.tagReconcile`
heals missed events.

### `publish.checks` and `publish.after`

- `previousRelease` — require the previous stable to be complete on content.
- `abandonmentFile` — reviewed `{ version, reason }` entries for releases that cannot complete.
- `retryWindowHours` — default 48. Before the window ends, the error asks for a retry of the
  incomplete previous release; after it, the error asks for an abandonment entry.
- `after` — argv command arrays run after `post-verify` in the credentialed publish job, e.g.
  `[["gh", "workflow", "run", "release-assets.yaml"]]`. A dry run prints them without running.

### `ci.cli`

`ci.cli: { version, integrity, url? }` pins the Hatsu CLI used by generated workflows. The
workflow downloads that single-file bundle (defaulting to the GitHub release asset for the
version), verifies the SRI, and runs it with Node; it does not install the repository or Hatsu
through the package manager. `ci check` verifies the pin matches the lock. The URL must be
reachable from the workflow without repository secrets: publish the bundle to a public release,
or set `ci.cli.url` to a location the runner can fetch.

`ci generate` writes the four workflows and one composite action,
`.github/actions/hatsu-setup/action.yaml`. The action is adapted from Launchpad's
`setup-workspace`: it installs Bun, the configured Node version, and git-cliff with
`cargo-binstall`, and it installs repository dependencies only when a job passes
`install-dependencies: "true"`. Credentialed jobs pass `"false"` and run only the pinned Hatsu
bundle; the untrusted prepare and build jobs may install dependencies.

`ci.options.tagWaitWorkflows` is the GitHub Actions adapter option used when
`tagging.wait.mode` is `ci-event`: an array of workflow names whose completion schedules the tag
job. The generated `workflow_run` trigger is filtered to the base branch and the tag job accepts
only `push` or `merge_group` runs, never `pull_request` runs. Without it, `ci generate` fails
closed for `ci-event`. Event mode also requires `ci.schedules.tagReconcile`; the scheduled job
runs `hatsu tag reconcile` as the backstop for a dropped event.

The GitHub Actions adapter requires `ci.pin: "sha"`; every `uses:` is a full commit SHA from the
shipped pin table. `ci generate` fails closed on `ci.pin: "tag"` rather than emitting workflows
that `ci check` would reject.

### `versioning.groups[]`

| Field           | Role     | Meaning                                                                                                                                                           |
| --------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `role`          | both     | `driver` or `follower`; inferred from `follows` when omitted.                                                                                                     |
| `follows`       | follower | Required for a follower; forbidden on a driver.                                                                                                                   |
| `versionSource` | driver   | Manifest path holding the current version; forbidden on a follower.                                                                                               |
| `trigger`       | driver   | `paths` (default) or `manual`; forbidden on a follower.                                                                                                           |
| `tag`           | both     | Required tag template on a driver; optional on a follower (`null`/`false` omits it; a distinct template creates a non-triggering tag alongside the driver's tag). |
| `after`         | both     | Groups that must publish first (validated acyclic and topological).                                                                                               |
| `files`         | both     | `manifest` / `pattern` / `lockfile` specs; exactly one owner per path.                                                                                            |
| `changelog`     | both     | `{ path, also?, scope? }`; scope defaults to the group’s directories.                                                                                             |
| `check`         | both     | Command that verifies versions agree.                                                                                                                             |

### `versioning.groups[].files[].kind`

| Kind       | Meaning                                                   | Bundle rule                      |
| ---------- | --------------------------------------------------------- | -------------------------------- |
| `manifest` | JSON file whose `.version` is set                         | changed only on the version line |
| `pattern`  | Regex with a named `version` group; `replace` rewrites it | changed only on the matched line |
| `lockfile` | Refreshed by `refresh` after manifests change             | changed only on version lines    |

`bumpShape(group)` in the core derives the validator's `allowedPaths` and `versionOnly` from
these specs; the config never repeats the allowlist and the adapter never decides the shape.

## Semantic validation

1. **Channels** — exactly one `stable` (`preRelease: null`) with the highest `rank` and all
   kinds support; unique lowercase names not in `{x, latest, retry, next, bootstrap}`; unique
   ranks ordered by SemVer for pre-release names; pre-release form `-<name>.N`; only `stable`
   may use `latest` or `{{X.Y}}`; `trigger: schedule` and `versionScheme: snapshot` reserved.
2. **Versioning** — at least one driver; `follows` names a driver (flat in v0); a follower
   declares no trigger/versionSource; every path owned by exactly one group; tags unique;
   `after` acyclic. `strategy` is reported, never asserted. Full rules in
   [design/versioning.md](design/versioning.md#9-validation).
3. **Targets** — every `targets` key names a configured publisher; templates resolve.
4. **Release PR** — every group file is representable in `BumpShape`.
5. **Publishers** — unique ids and orders; each package order is a topological order of the
   internal dependency graph; `fallbackTag` collides with no channel tag.
6. **Abandonment** — the file, if present, holds unique stable SemVers with reasons, each tagged.
7. **Lock** — `configHash` recomputes over `{ config, env }`; `config` validates; `source`
   exists; `env` keys match `^RELEASE_CONFIG_`. A local override file present in CI is a failure.
8. **Checks** — required check names are unique and non-empty; `wait.intervalSeconds` is less
   than `wait.timeoutSeconds`; `wait.mode: ci-event` requires a CI adapter that can emit a
   completion trigger and a `ci.schedules.tagReconcile` backstop.
9. **Plugins** — plugin package ids are unique; local ids are unique within a plugin; fully
   qualified adapter ids are unique across built-ins and plugins; `builtin/` and bare
   built-in ids are reserved; every adapter slot references a registered id; a package
   declares a supported `apiVersion`.
