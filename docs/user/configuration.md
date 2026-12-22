# Configure Hatsu

This guide covers the configuration tasks most repositories need. The full field list, types, defaults, and lock format are in the [configuration reference](../config-schema.md).

## Choose one source

Hatsu discovers exactly one of these files at the repository root:

- `hatsu.config.ts`
- `hatsu.config.yaml`
- `hatsu.config.json`

Having two files is an error. The resolver does not apply a precedence order.

Use TypeScript when you want presets, loops, and local imports. Use YAML or JSON when you want a data file with no evaluation. This guide uses TypeScript for the composition examples and JSON for the minimal examples.

## Start from presets

```ts
import { defineConfig } from "@hatsu-js/config";
import { githubActions, nodeLibrary } from "@hatsu-js/presets";

export default defineConfig(
    {
        repository: { forge: "github", owner: "acme", name: "my-lib" },
        engine: { adapter: "git-cliff" },
    },
    nodeLibrary({ name: "@acme/my-lib", dir: "." }),
    githubActions({ node: "26" }),
);
```

`defineConfig` deep-merges each partial from left to right. Objects merge, arrays replace, and `defineConfig` skips `undefined`. The presets return partials, so the order matters when two presets set the same key.

`nodeLibrary` declares one driver, a `package.json`, a lockfile, a changelog, and an npm publisher. It defaults to Bun; pass `packageManager: "npm"`, `"pnpm"`, or `"yarn"` to match your lockfile. `githubActions` declares the five workflow paths and three environments. Neither preset sets `ci.cli`; add that yourself before you generate workflows.

The git-cliff adapter accepts `engine.options.config` with a `cliff.toml` path. Without it, git-cliff uses its built-in template. Hatsu derives the tag pattern from the group tag template and passes the line's path scope, so no separate tag prefix setting is needed.

The `@hatsu-js/config` and `@hatsu-js/presets` packages are not published yet. Until they are, use the JSON form from the [quickstart](quickstart.md) or run the config inside a checkout that links the workspace packages.

## Resolve and commit the lock

Resolve the source to `hatsu.config.lock.json`:

```sh
hatsu config resolve
```

Commit the lock with the source file. Every execution phase reads the lock and never evaluates the TypeScript source. The lock records the resolved config, the allowlisted environment values, the source filename, and the config hash.

Check that the lock is current before you merge:

```sh
hatsu config check
```

The command fails when the source changed without a new lock, when the lock is invalid, or when `hatsu.config.local.ts` exists. Run it in CI.

Validate the resolved data without reading the source:

```sh
hatsu config validate
```

## Use environment values

A config may read environment values with the `RELEASE_CONFIG_` prefix. The resolver records those values in the lock and includes them in the hash. A changed value changes the lock, so the policy stays reviewable.

```ts
const channel = process.env.RELEASE_CONFIG_CHANNEL ?? "stable";
```

Do not read other environment variables in the config. The resolver does not record them, and the credentialed phases do not see the same policy.

## Use a local override

Put personal settings in `hatsu.config.local.ts` and keep the file out of git. Resolve a development lock with an explicit output path:

```sh
hatsu config resolve --local --out hatsu.config.dev.lock.json
```

`--local` requires `--out`. The command never writes a local override into the committed lock. `hatsu config check` fails when `hatsu.config.local.ts` is present, so CI cannot depend on it.

## Define channels

A channel names a release line and the publisher targets for that line. The `rank` orders channels from early to late. `supports` lists the release kinds the channel accepts. `targets` is keyed by publisher id.

```ts
channels: [
    {
        name: "rc",
        rank: 3,
        preRelease: "-rc.N",
        supports: ["major", "minor", "patch"],
        targets: { npm: { tag: "next" } },
    },
    {
        name: "stable",
        rank: 4,
        preRelease: null,
        supports: ["major", "minor", "patch"],
        targets: { npm: { tag: "latest" } },
    },
],
```

A stable channel has `preRelease: null`. A counter pre-release channel sets `-<name>.N`, such as `-rc.N`. A scheduled snapshot channel (such as `nightly`) sets `trigger: "schedule"`, `versionScheme: "snapshot"`, and `preRelease: "-<name>.{{timestamp}}"` (emitting `<base>-<name>.<YYYYMMDDHHmmss>` UTC versions). Scheduled channels are tagless by default (`tag: false`; set `tag: true` to create a create-only git tag) and skip publishing when no trigger-matching commits landed (`skipIfUnchanged: true` by default). Configure each scheduled channel's cron expression under `ci.schedules.channels.<name>` and optional publish environment override under `ci.environments.publishByChannel.<name>` (defaults to `release-<name>`). The counter and version shape come from the core policy, not from the adapter.

## Define version groups

A driver group owns a version. A follower group copies the driver's version. This release keeps followers flat. A follower names one driver in `follows`.

```ts
versioning: {
    groups: {
        core: {
            role: "driver",
            versionSource: "package.json",
            trigger: { from: "paths", include: ["packages/core/**", "apps/**"] },
            tag: "v{{version}}",
            files: [
                { path: "package.json", kind: "manifest" },
                {
                    path: "bun.lock",
                    kind: "lockfile",
                    refresh: ["bun", "install", "--lockfile-only"],
                },
            ],
            changelog: { path: "CHANGELOG.md" },
        },
        "@acme/tooling": {
            role: "follower",
            follows: "core",
            files: [{ path: "packages/tooling/package.json", kind: "manifest" }],
        },
    },
},
```

Each group lists the files that carry its version. A file has one of three kinds:

| Kind       | Meaning                                                                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest` | A JSON, JSONC, YAML, TOML, or XML (`.xml`, `.csproj`, `.props`, `.targets`, `.nuspec`) file with a version field (optional dotted `field`, default `"version"`, preserving comments and formatting). |
| `lockfile` | A generated lockfile. `refresh` is the argv command that regenerates it.                                                                                                                             |
| `pattern`  | A regular expression and replacement for a version line in any text file.                                                                                                                            |

`trigger.from` selects what triggers a release. `paths` releases when a changed path matches `include` and not `exclude`. `manual` releases only when you dispatch an explicit version. The schema also accepts `deps` and `changesets`, but v0 does not implement their trigger logic; use `paths` or `manual`.

`tag` is the tag template. The placeholders are `{{version}}`, `{{X.Y}}`, `{{X}}`, `{{group}}`, `{{groupBaseName}}`, and `{{channel}}`. A follower may omit `tag`, set it to `null`/`false`, or declare a distinct tag template (containing `{{version}}`) to emit an additional non-triggering tag at its driver's release commit without creating a separate release PR or publish run.

The full versioning model is in [design/versioning.md](../design/versioning.md).

## Write a changelog

Set `changelog.path` to the file Hatsu writes. `also` lists extra paths that receive the same content. `scope` limits the changelog to paths.

```ts
changelog: { path: "CHANGELOG.md", also: ["docs/CHANGELOG.md"], scope: ["packages/**"], rollup: true },
```

git-cliff filters the changelog by `scope`. When a group has no `scope`, Hatsu derives it from the group's file directories.

By default (`rollup: true`), the changelog starts at the newest tag with a channel rank `>=` the target channel and rolls up any lower-ranked pre-release tags into one section (for example, a `stable` release rolls up all intermediate `alpha`/`beta`/`rc` tags since the previous stable into one `## [v0.2.0]` section). Set `rollup: false` to start at the immediately preceding tag without rolling up. The tag workflow creates the tag after the release PR merges.

## Configure the release PR

```ts
releasePr: {
    enabled: true,
    defaultChannel: "rc",
    branchName: "release/{{groupBaseName}}/{{version}}",
    commitMessage: "chore(version): v{{version}}",
    prTitle: "chore(release): v{{version}}",
    sync: { enabled: true, autoOpen: false, maxAttempts: 5 },
},
```

`defaultChannel` chooses which registered channel automatic release PRs target by default (and sets the default option of the `channel` dropdown in `release-pr.yaml`). When omitted, Hatsu defaults to the stable channel. `branchName` customizes the release PR branch name using `{{version}}`, `{{group}}`, and `{{groupBaseName}}` (defaulting to `release/{{version}}` for one driver and `release/{{groupBaseName}}/{{version}}` for multiple drivers). `commitMessage` and `prTitle` accept `{{version}}`. `sync.enabled` controls the repair of stale open release PRs; `sync.autoOpen` defaults to `false` (reconcile-only: open a release PR manually by dispatching `release-pr.yaml`, or set `autoOpen: true` to open one automatically on push). `sync.maxAttempts` caps retries on the same base commit; after that `hatsu pr sync` exits `1` for an operator. When a release PR is stale, `hatsu pr sync` closes it, deletes its branch, and dispatches a new release PR from the current base.

## Gate the tag on checks

The tag job waits for checks that already exist on the merge commit. List exact check names:

```ts
tagging: {
    requiredChecks: [{ name: "CI Passed" }, { name: "lint", allowSkipped: true }],
    wait: { mode: "poll", timeoutSeconds: 7200, intervalSeconds: 60 },
},
```

A check is a fact from the forge, matched by name. Only a `success` conclusion passes. `skipped` and `neutral` fail unless the requirement sets `allowSkipped: true`. An absent check stays pending until the timeout, then fails.

`wait.mode` is `poll` or `ci-event`. `poll` holds the runner and reads the checks on an interval. `ci-event` adds a `workflow_run` trigger to the generated tag workflow. The adapter option `ci.options.tagWaitWorkflows` lists the workflow names to watch, and `ci.schedules.tagReconcile` sets the scheduled backstop. Without either, `ci generate` fails for `ci-event`.

The check must post on the SHA that Hatsu tags. A check that only runs on `pull_request` cannot satisfy the tag gate.

## Configure CI generation

```ts
ci: {
    adapter: "github-actions",
    node: "26",
    pin: "sha",
    cli: {
        source: "github-release", // or "npm" (no integrity required when source is "npm")
        version: "0.1.0",
        integrity: "sha256-...",
        url: "https://example.com/hatsu.mjs",
    },
    schedules: { releasePrSync: "*/5 * * * *", tagReconcile: "*/15 * * * *" },
    environments: { releasePr: "release-pr", tag: "release-tag", publish: "release" },
    tools: { gitCliff: "2.14.2", cargoBinstall: "1.29.0" },
    actions: {
        checkout: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
    },
    options: { tagWaitWorkflows: ["CI"] },
},
```

`ci.cli` pins the Hatsu CLI fetched by `.github/actions/hatsu-fetch/action.yaml`. `source` defaults to `"github-release"`, which downloads the single-file `hatsu.mjs` asset (from `url` or the GitHub Release for `version`) and checks its `integrity` SRI hash. Set `source: "npm"` (with optional `package`, defaulting to `"@hatsu-js/cli"`) to install the pinned package from npm with `--ignore-scripts` instead.

`ci.pin` must be `sha`. The GitHub Actions adapter rejects `tag` because every action must use a full commit SHA.

`ci.workflows` overrides the generated workflow paths (`releasePr`, `sync`, `tag`, `publish`, `commits`). `ci.environments` names the GitHub environments that gate the credentialed jobs (created automatically by `hatsu ci setup`). `ci.schedules` sets the sync and reconcile cron entries.

`ci.tools` overrides the `git-cliff` and `cargo-binstall` versions installed by `.github/actions/hatsu-setup/action.yaml`. `ci.setup` injects custom action steps (`uses`, optional `name`, `with`, and `jobs: ["prepare" | "build"]`) into the unprivileged workspace jobs (`prepare` and `build`) right after `hatsu-setup`, keeping credentialed jobs free of custom actions. Each `uses` must be a local action (`./...`) or an external action pinned to a 40-character commit SHA. `ci.actions` overrides any built-in GitHub Action SHA pin without editing generated files; run `hatsu ci update-pins` to resolve the latest SHAs from GitHub.

[Use GitHub Actions](github-actions.md) describes the generated files.

## Configure publishing

```ts
publish: {
    enabled: true,
    artifacts: { store: "ci" },
    checks: {
        previousRelease: true,
        since: "0.2.0",
        abandonmentFile: "tooling/abandoned-releases.json",
        retryWindowHours: 48,
    },
    verify: [["bun", "run", "check", "test", "build"]],
    after: [["gh", "workflow", "run", "release-assets.yaml"]],
    publishers: [
        {
            id: "npm",
            adapter: "npm",
            order: 1,
            build: ["bun", "run", "pack", "--out", "{{outDir}}"],
            options: {
                provenance: true,
                packages: [{ name: "@acme/my-lib", dir: "." }],
            },
        },
    ],
},
```

Every adapter slot (`engine`, `ci`, `publish.publishers[]`) puts adapter-specific settings under a nested `options` object. Registered adapters expose a `validateOptions` hook that runs during `hatsu config resolve` and `hatsu config validate`, catching unknown or invalid options before any release runs. For strong TypeScript typing in `hatsu.config.ts`, you can also use the typed helpers exported by built-in adapters (`npmPublisher`, `ociPublisher`).

`hatsu build` runs each publisher's `build` argv with `{{outDir}}` rendered and `RELEASE_ARTIFACTS_DIR` set, then writes `SHA256SUMS` and `hatsu.artifacts.json`.

`publish.verify` is a list of argv commands that re-check the tag commit. `publish.after` is a list of argv commands that run after `post-verify` in the publish job. The generated workflow runs them with `GH_TOKEN`.

`hatsu verify`, `hatsu build`, `hatsu stage`, `hatsu smoke`, `hatsu publish`, and
`hatsu post-verify` are available. The npm publisher supports npm Trusted Publishing (OIDC)
with `provenance: true` and `id-token: write`, or token auth via `NODE_AUTH_TOKEN`, and
automatically uses `bun pm pack` when `bun.lock` is present so `workspace:` and `catalog:`
references are resolved in published tarballs. The OCI publisher builds one archive per image
with buildx, stages them under `stagingTag`, and publishes the staged manifests. The generated
workflow logs in to `ghcr.io` and grants `packages: write`.

An incomplete previous stable release blocks a new stable. Set `publish.checks.since` when
adopting Hatsu on an existing repository so pre-adoption tags older than `since` are ignored.
Inside `retryWindowHours`, the error asks you to retry it; after the window, it asks for a
reviewed `{ version, reason }` entry in `abandonmentFile`.

## Configure commit rules

`hatsu.config.ts` can be the single source of truth for commit message verification and
`git-cliff` commit parsing:

```ts
commits: {
    maxHeaderLength: 100,
    scopes: ["cli", "core"], // optional scope allowlist; `feat(cli,core):` checks each scope
    ignore: ["^(Merge |fixup! |squash! |amend! )"],
    types: [
        { type: "feat", group: "Features", bump: "minor" },
        { type: "fix", group: "Bug Fixes", bump: "patch" },
        { type: "perf", group: "Performance", bump: "patch" },
        { type: "security", group: "Security", bump: "patch" },
        { type: "docs", group: "Documentation", skip: true },
        { type: "chore", group: "Miscellaneous Tasks", skip: true },
    ],
    ci: {
        enabled: true,       // emit .github/workflows/commits.yaml (default: true)
        checkPrTitle: true,  // verify pull request titles (default: true)
        checkCommits: true,  // verify commits in the PR range (default: true)
    },
},
```

If you omit `commits`, Hatsu defaults to the 11 standard Conventional Commit types: `feat`
(`minor`), `fix` (`patch`), `perf` (`patch`), and `revert` (`patch`) trigger releases, while
`refactor`, `docs`, `style`, `test`, `build`, `ci`, and `chore` are accepted by
`hatsu commit verify` and marked `skip: true` so they do not trigger a release on their own
(breaking commits with `!` remain protected).

After resolving the lock, sync the managed `# @@hatsu-managed` blocks into `cliff.toml`:

```sh
hatsu config sync
```

`hatsu config sync` manages `[remote.github]`, `[changelog]` (forge-neutral template for
`CHANGELOG.md`), `[git]` (including `tag_pattern` derived from the driver's tag template and
`commit_parsers`), and `[bump]`. Everything outside the managed markers in `cliff.toml` (such
as `initial_tag`) stays untouched. To enforce the same commit rules locally on every commit,
install the managed `commit-msg` hook:

```sh
hatsu hooks install
```

## Validate the result

Run the config commands before you commit:

```sh
hatsu config resolve
hatsu config sync
hatsu config validate
hatsu config check
```

`resolve` writes the lock, `sync` updates managed blocks in external tool configs such as
`cliff.toml`, `validate` checks the resolved data, and `check` verifies that the lock matches
the source, no local override exists, and managed blocks have not drifted or been edited by
hand.
