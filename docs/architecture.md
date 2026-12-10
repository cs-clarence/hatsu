# Hatsu Architecture & Design

**Hatsu** is a CI-runner-agnostic release orchestrator built on the release engineering and supply-chain security patterns developed for [`launchpad-kit/launchpad`](https://github.com/launchpad-kit/launchpad).

Like Google's `release-please`, Hatsu automates the path from commits to release PRs, tags, and published artifacts. Unlike `release-please`, Hatsu:

- **Does not replace your versioning/changelog tool** — it orchestrates existing engines (starting with [git-cliff](https://git-cliff.org/)) through a `VersionEngine` port.
- **Is not tied to any CI runner or Git forge** — the workflow state machine and release policies are platform-neutral; CI runners (GitHub Actions, GitLab CI, local CLI) and forges (GitHub, GitLab, Gitea) are adapters.
- **Treats security boundaries as first-class primitives** — privilege splitting between untrusted build/prepare steps and credentialed push/tag/publish steps is built into the core design, not bolted on in YAML.
- **Covers the full release lifecycle** — channels, release PRs, PR sync/regeneration, create-only tagging, artifact handoff, staging, forward-only idempotent publishing, partial-release detection, and post-publish verification — all driven by a single repository config, `hatsu.config.ts`, lowered to a committed lock.

The durable decision behind the boundaries below is recorded in [decisions/abstraction-boundaries.md](decisions/abstraction-boundaries.md).

---

## 1. Runtime & System Layer

- **Runtime**: Latest Node.js LTS (Node 26+, ESM, TypeScript). Not Bun-specific.
- **System Abstraction**: Uses [`@omni-oss/system-interface`](https://www.npmjs.com/package/@omni-oss/system-interface) (`System`, `FileSystem`, `Process`, `Env`) for all filesystem, working directory, argument, and environment access.
    - Production CLI wires `NodeFileSystem` + `NodeProcess`.
    - Tests wire `VirtualFileSystem` + `VirtualProcess`, allowing deterministic, zero-I/O testing of every policy and orchestration step.
    - Capability-filtered `Env` prevents untrusted steps from reading unintended environment variables.
- **Subprocess Abstraction**: A thin `CommandRunner` port wraps external binaries (`git`, `git-cliff`, `npm`, `docker`, `gh`, …) with structured `{ code, stdout, stderr }` results and injectable fakes for tests.
- **Configuration is code, lowered to data.** `hatsu.config.ts` (or static YAML/JSON) is resolved in the untrusted phase to a canonical, hashed `hatsu.config.lock.json`; every phase, including credentialed ones, executes the lock. Config is a pure function of the repository tree — no network, clock, or ambient env — so the hash is meaningful.
- **Dependency Hygiene**: The **policy core** owns release decisions and may use trusted supporting libraries pinned in the root catalog. It stays free of I/O, network, clock, and repository code. Credentialed CI jobs install only Hatsu's pinned runtime and the configured adapter packages; they never run repository source, engine hooks, or build/test scripts.

---

## 2. Core Principles

1. **Abstract mechanisms, not decisions.**
   Adapters answer _where_ and _how_ an effect happens (which forge, which registry, which runner). The _what_ — SemVer rules, channel ordering, bundle validation, forward-only publishing, partial-release logic — stays in Hatsu's core and is configurable only through explicit, small knobs. If a decision became an adapter, every repository would re-implement it and Hatsu would stop being an orchestrator.

2. **Gather → Decide → Apply.**
   Each capability is three separable pieces:
    - **Gather**: an adapter reads facts (current tags, registry state, commit checks, file versions).
    - **Decide**: a pure function in the core turns facts into a decision (plan, problem list, tag moves).
    - **Apply**: an adapter executes the decision (push, publish, comment).
      The decision functions are pure and unit-tested exhaustively; adapters stay thin and dumb. This is the pattern that made Launchpad's `release-core.ts` testable while `release-publish.ts` did the I/O.

3. **Privilege Split by Construction.**
   Untrusted operations (running repository source, engine hooks, building artifacts) never hold write tokens or OIDC credentials. `prepare` produces **data only** (a git bundle of one bump commit + a rendered PR body); a step that runs Hatsu's pinned core and no repository source validates that data before any credentialed push, tag, or publish runs.

4. **Fail-Closed & Idempotent.**
   A missing tag listing, an unreadable registry label, or any unexpected command error fails; it is never read as "absent". Every mutation is re-runnable: existing artifacts are skipped **only** when content integrity and provenance match, otherwise the run fails loudly.

5. **Forward-Only Channels.**
   Channels form an ordered registry (`alpha < beta < rc < stable`) with rank, pre-release form, supported kinds, and per-publisher targets. A lower-ranked channel never follows a higher-ranked one for the same `X.Y.Z`, and a pre-release never follows a shipped stable. Floating tags move only forward; older/backport releases go to an explicit fallback target instead of regressing one.

6. **Partial-Release Safety & Explicit Abandonment.**
   A new stable release starts only when the previous stable release is _complete on content_. A release that cannot be completed inside the retry window is recorded in a version-controlled ledger with a reason, so the check walks down to the previous complete release instead of deadlocking.

---

## 3. Release Lifecycle

```
  Commits on base branch (e.g. main)
                 │
                 ▼
  ┌──────────────────────────────┐
  │  1. RELEASE PR (Plan & Cut)  │◄──── 2. PR SYNC (reconcile when base moves)
  │  plan ─► prepare ─► validate │      marker ─► close ─► delete ─► re-plan
  │      ─► push ─► open PR      │
  └──────────────┬───────────────┘
                 │  (human review + required CI green + merge)
                 ▼
  ┌──────────────────────────────┐
  │  3. TAGGING                  │
  │  wait CI ─► verify ─► approve│
  │  ─► create-only tag ─► emit  │
  └──────────────┬───────────────┘
                 │  (tag ref v<version>)
                 ▼
  ┌──────────────────────────────┐
  │  4. PUBLISH & VERIFY         │
  │  guard ─► verify ─► build    │
  │  ─► stage ─► smoke           │
  │  ─► publish ─► post-verify   │
  └──────────────────────────────┘
```

- **Phase 1 — Release PR.** `plan` resolves the version (engine in `auto`, or explicit) and refuses invalid tags/counters/regressions. A repository with more than one driver has one release line per driver, each with its own PR, tag, and publish run ([design/versioning.md](design/versioning.md)). `prepare` cuts one bump commit via `ManifestSync` (+ engine changelog) and exports a git bundle plus a `hatsu.bundle.json` envelope and a PR body. `validate` inspects the bundle without checking it out (shape from core `bumpShape(group)`) and binds the result to the envelope. `push` re-validates and runs no repository code.
- **Phase 2 — PR Sync.** When the base moves, a stale `release/<version>` (or `release/<line>/<version>`) PR is closed, its branch deleted, a retry marker written, and Phase 1 re-dispatched **explicitly** for the same version. Markers make the reconcile resumable and never override a maintainer's manual close.
- **Phase 3 — Tagging.** After a release PR merges, `wait` verifies ancestry and required checks — by polling, or by a CI-completion trigger where the adapter supports one — with a scheduled reconcile as the backstop; `tag create` re-validates, creates the tag **create-only**, and emits the publish event.
- **Phase 4 — Publish.** `guard` → `verify` (tag = manifests, ancestry, CI, no-regression) → `build` (checksums) → `stage` (immutable staging digest + attestation) → `smoke` → `publish` (previous-release completeness, ordered, forward-only, idempotent) → `post-verify` (attestations/signatures) → `publish.after` commands.

**CI gates.** Hatsu consumes pre-existing checks as facts; it never generates or discovers
them. `tagging.requiredChecks` names the checks that must pass on the merge commit, and only
a completed `success` counts (`skipped`/`neutral` fail unless explicitly allowed). A check
that does not post on the SHA being waited for stays pending until timeout, by design. The
release PR's merge gate remains the forge's ruleset; `tag wait` and `guard` re-check because
an admin merge or bypassed ruleset must not be enough to publish.

**Dry run.** A global `--dry-run` runs the same gather and decide steps, prints the planned
effects, and hands `dryRun` to the effect adapters. It must not push a branch, open or close a
PR, write or delete a marker, create a tag, write an artifact, or publish a registry target.
`prepare --dry-run` writes its bundle/body only to `--out-dir`; `publish --dry-run` stops after
`snapshot` and the core `PublishPlan`, with no build, stage, or publish.

---

## 4. Ports & Adapters

The domain these ports serve — values, policy entities, decisions, and facts — is in
[design/core-model.md](design/core-model.md).

Nine ports. Each lists what it _owns_, what varies behind it, and what is deliberately **not** in it. Adapters are built in or supplied by a configured package ([§4.8](#48-package-based-adapter-plugins)); either way the port contract is identical.

| Port            | Owns                                                                               | Varies by                                                    | Deliberately excluded                                 |
| --------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------- |
| `VersionEngine` | Commit analysis, next version, changelog text, message convention                  | `git-cliff`, conventional-commits, changesets, `exec`        | Version math, channel rules, tag shapes               |
| `ManifestSync`  | Reading/writing version files and lockfiles                                        | npm/pnpm/yarn/bun, cargo, pyproject, helm, `exec`, `pattern` | `BumpShape`, whether the version is allowed, PR shape |
| `Git`           | Local plumbing: HEAD, rev-parse, ancestry, tags, commit, bundle, `cat-file`, diffs | any git binary                                               | Remote refs, PRs                                      |
| `Forge`         | Remote refs, tags, PRs/MRs, checks, dispatch, markers                              | GitHub, GitLab, Gitea, `local`                               | Push/publish permissions, policy                      |
| `ArtifactStore` | Moving built artifacts between jobs (content-addressed, checksum-verified)         | CI artifacts, dir, S3, OCI                                   | What to build, whether to publish                     |
| `Publisher`     | Build/stage/smoke/publish/post-verify/inspect per registry                         | npm, OCI, crates, PyPI, JSR, GH Releases, `exec`             | Tag-selection policy, ordering, partial-release rules |
| `CiRuntime`     | Reading runner context; writing outputs/summaries                                  | GitHub Actions, GitLab, local                                | The pipeline itself                                   |
| `CiWorkflow`    | Generating and drift-checking the pipeline files                                   | GitHub Actions, GitLab CI, Woodpecker                        | Release decisions                                     |
| `Runtime`       | Clock and sleep (testable waits/polling)                                           | real, virtual                                                | —                                                     |

An optional `Approval` interaction (interactive `--yes`/prompt) covers local runs; in CI, approval is an environment gate owned by `CiWorkflow`.

### 4.1 `VersionEngine`

```ts
interface VersionEngine {
    readonly id: string;
    /** Base version (X.Y.Z) implied by history, or null when nothing warrants a bump. */
    detect(ctx: EngineContext, channel: Channel): Promise<Detected | null>;
    /** Platform-facing changelog for a range; Hatsu owns where it is written. */
    changelog(
        ctx: EngineContext,
        range: ChangelogRange,
        scope?: readonly string[],
    ): Promise<string>;
    /** Optional commit-message convention check. */
    verifyMessage?(ctx: EngineContext, message: string): Promise<string[]>;
    /** Only for engines whose bump is inseparable from manifest writes (mode: full-bump). */
    bump?(ctx: EngineContext, version: string): Promise<{ commit: string }>;
}
```

- **`detect-and-render` (default).** Hatsu asks the engine for the base and the changelog, then writes files through `ManifestSync` and commits through `Git`. This keeps the bump commit shape known and validatable, and keeps the tag Hatsu's to create.
- **`full-bump`.** For engines that must own the commit (hooks, lockfile rewrites). The produced commit is still validated against `BumpShape`; the engine's tags are ignored and deleted locally.
- git-cliff maps to: `git-cliff --bumped-version --tag-pattern '<line tag pattern>' --include-path '<line paths>'`, `git-cliff --tag <version> --tag-pattern '<line tag pattern>' --include-path '<scope>'`. It does not verify commit messages; the adapter leaves `verifyMessage` unimplemented.

### 4.2 `ManifestSync`

```ts
interface ManifestSync {
    readonly id: string;
    read(groups: VersionGroup[]): Promise<Map<string, string>>; // path -> version
    write(group: VersionGroup, version: string): Promise<string[]>; // changed paths
    check(group: VersionGroup, version: string): Promise<string[]>;
}

interface BumpShape {
    allowedPaths: RegExp[];
    versionOnly: { path: RegExp; line: RegExp }[];
}
```

`bumpShape(group)` is the **crossing contract** and a core decision: the config declares files, core derives exactly which paths and lines a legal bump commit may touch, and the privilege-split validator consumes that shape. `ManifestSync` only reads, writes, and checks; it never decides the shape. One source of truth, no hand-maintained allowlist drift.

File specs (config) cover three kinds: `manifest` (JSON version field), `pattern` (regex + replacement over a source file), `lockfile` (refresh command). A `builtin` adapter handles all three; an `exec` adapter delegates the whole group to a repository script.

### 4.3 `Git` and `Forge`

```ts
interface Git {
    head(): Promise<string>;
    revParse(ref: string): Promise<string>;
    isAncestor(commit: string, ref: string): Promise<boolean>;
    tags(): Promise<string[]>;
    commit(message: string, paths: string[]): Promise<string>;
    bundle(ref: string, out: string): Promise<void>;
    readCommit(ref: string): Promise<CommitObject>;
    changes(base: string, head: string): Promise<ChangedFile[]>;
}

interface Forge {
    readonly id: string;
    pushRef(commit: string, ref: string): Promise<void>;
    deleteRef(ref: string): Promise<void>;
    createTag(tag: string, commit: string): Promise<"created" | "reused">;
    pullRequests(q: PullQuery): Promise<PullRequest[]>;
    openPull(input: OpenPull): Promise<PullRequest>;
    closePull(id: string, note: string): Promise<"closed" | "already-closed">;
    reopenPull(id: string): Promise<void>;
    checks(commit: string): Promise<CheckRun[]>;
    dispatch(workflow: string, ref: string, inputs?: Record<string, string>): Promise<void>;
    markers(prefix: string): Promise<Marker[]>;
    writeMarker(name: string, commit: string): Promise<void>;
    deleteMarker(name: string): Promise<void>;
}
```

The split matters: bundle shape validation is pure `Git` plumbing and needs no forge token. The credentialed `push` job needs `Git` + `Forge.pushRef` only; `open` needs `Forge.openPull` only. Each job gets the narrowest port set.

### 4.4 `ArtifactStore`, `Publisher`

```ts
interface Publisher {
    readonly id: string;
    readonly capabilities: {
        build: boolean;
        stage: boolean;
        attest: boolean;
        smoke: boolean;
        inspect: boolean;
        postVerify: boolean;
    };
    build?(ctx: PublishContext): Promise<ArtifactRef>;
    stage?(ctx: PublishContext, artifacts: ArtifactRef): Promise<StagedRef>;
    smoke?(ctx: PublishContext, staged: StagedRef): Promise<void>;
    /** Facts only: what each requested target currently points at. */
    snapshot(ctx: PublishContext, targets: string[]): Promise<Record<string, TargetState>>;
    publish(ctx: PublishContext, plan: readonly PublishPlanEntry[]): Promise<PublishResult[]>;
    postVerify?(ctx: PublishContext, results: readonly PublishResult[]): Promise<void>;
    /** Completeness of a prior version, for the partial-release check. */
    inspect(ctx: PublishContext, version: string): Promise<Completeness>;
}
```

`Publisher.snapshot` returns facts; the **core** computes `PublishPlan` (per-target `create | move | skip | retry`, forward-only, ordered). The publisher applies it. That is why `npmDistTag`, `floatingMoves`, and `exactTagAction` live in the core, not in adapters.

A publisher that owns several packages or images still reports one target state per channel
target. It adds optional per-resource facts: `ArtifactRef.resources`, `StagedRef.resources`,
`TargetState.resources`, and `PublishResult.resources`. npm uses the top-level fields because
all packages share one version; OCI records one digest and staging reference per image.

Capabilities are declared, not assumed: a publisher without `stage` skips staging and publishes from `build` output; one without `inspect` makes the partial-release check report "unverifiable" (a fail-closed problem) rather than silently passing.

### 4.5 `CiRuntime`, `CiWorkflow`

```ts
interface CiWorkflow {
    readonly id: string;
    generate(config: HatsuConfig): Promise<GeneratedFile[]>;
    check(config: HatsuConfig, fs: FileSystem): Promise<WorkflowProblem[]>;
}
```

`generate` turns the resolved config into the privilege-split pipelines (permissions default-deny, approval environments, SHA-pinned actions, no `${{ }}` interpolation inside `run:`). Credentialed jobs run the `ci.cli` pinned bundle; the workflow verifies its SRI before use. `check` proves the committed files still match the config and still satisfy the security invariants — the generalized form of Launchpad's `ci.spec.ts` / `release.spec.ts` / `release-pr.spec.ts`. When `tagging.wait.mode` is `ci-event`, `generate` also emits the completion trigger (GitHub `workflow_run`) with a base-branch-only filter, and `check` proves a `pull_request` run cannot fire the credentialed tag job.

### 4.6 The second crossing contract: channel targets

Channels do not know about npm or OCI. Each channel declares **per-publisher targets**, and the core maps them into a plan:

```yaml
channels:
    - name: rc
      rank: 3
      supports: [major, minor, patch]
      targets:
          npm: { tag: next }
          ghcr: { exact: true, tags: [rc, next] }
    - name: stable
      rank: 4
      supports: [major, minor, patch]
      targets:
          npm: { tag: latest }
          ghcr: { exact: true, tags: ["{{X.Y}}", latest] }
```

Target templates: `{{version}}`, `{{X}}`, `{{X.Y}}`, `{{channel}}`. `exact` (default `true`) also emits the immutable version tag. A publisher validates its own target payload; the core only relies on `exact`/`tag`/`tags` to compute forward-only moves and no-regression.

### 4.7 Configuration vocabulary

`releasePr` names a lifecycle role, not a forge: the reviewable change that carries the bump
(GitHub PR, GitLab MR, Gerrit CL). Policy sections — `repository` identity, `engine` policy,
`channels`, `versioning`, `releasePr`, `tagging`, `publish` — stay platform-neutral. Only
`ci` and each adapter's `options` bag may name a runner or forge concept: cron syntax, check
app filters, approval environments. A field that only makes sense on GitHub is not policy
yet, and the privilege split is an invariant rather than a configurable step.

### 4.8 Package-based adapter plugins

A plugin is a package that provides one or more adapters. `plugins` works the same in TS, JSON,
and YAML; TS adds the option to call the package's factory directly:

```ts
// static forms
plugins: ["@acme/hatsu-registries"]
plugins: [{ "@acme/hatsu-cloud": { region: "eu" } }]
plugins: { "@acme/hatsu-cloud": { region: "eu" }, "@acme/hatsu-npm": {} }

// TS-only form
import ghcrPlugin from "@acme/hatsu-ghcr";
export default defineConfig({ plugins: [ghcrPlugin({ someOption: true })] });
```

A package's default export is `(options) => HatsuPlugin`:

```ts
interface HatsuPlugin {
    id: string; // package name, host-validated
    apiVersion: 1;
    options?: Record<string, unknown>;
    provides: {
        engine?: Record<string, EngineAdapter>;
        forge?: Record<string, ForgeAdapter>;
        artifactStore?: Record<string, ArtifactStoreAdapter>;
        publisher?: Record<string, PublisherAdapter>;
        ci?: Record<string, CiAdapter>;
    };
}
```

- **Namespacing is the host's job.** A local id `ghcr` in `@acme/hatsu-cloud` is exposed as
  `@acme/hatsu-cloud/ghcr`. Adapter slots reference the namespaced id:
  `engine.adapter`, `repository.forge`, `publish.artifacts.store`,
  `publish.publishers[].adapter`, `ci.adapter`.
- **Built-ins** are always available by bare id (`npm`, `ghcr`, `github`, `git-cliff`, `ci`,
  `dir`, …) or explicitly as `builtin/<id>`. Both namespaces are reserved.
- **Uniqueness** is enforced by the host: plugin ids unique in `plugins`, local ids unique
  within a plugin, fully qualified adapter ids unique across built-ins and plugins.
- **Pinning** — plugin packages are normal repository dependencies. The package manager's
  lockfile pins them; Hatsu loads the installed package and ships no separate plugin installer.
- **Compatibility** — `apiVersion` is a hard gate and the host checks the exported `provides`
  shape at load. The plugin package owns its conformance tests.
- **No decision plugins** — SemVer, channels, bundle validation, publish planning, sync, and
  the lifecycle stay in the core.

The publisher `exec` adapter remains a built-in mechanism for repository scripts; it is not a
package plugin. Runtime package resolution is post-v0; the config shape, namespacing, and
options are reserved now.

---

## 5. What Is Not Abstracted

Fixed in the core, on purpose:

- SemVer 2.0.0 parsing and precedence; tag grammar.
- Channel registry validation, release-kind support, no-regression, counter math.
- Bundle validation (single ref/commit/parent, headers, message, paths, modes, version-only diffs).
- The PR-sync state machine and marker semantics.
- Partial-release comparison and abandonment-ledger validation.
- Publish planning: ordering, forward-only, idempotent skip-on-verified-match.

Repositories tune these through explicit knobs (channel rows, target specs, checks, retry windows), never by replacing the logic.

---

## 6. CLI Surface

```
hatsu config resolve [--out <path>] [--local]
hatsu config check
hatsu config validate
hatsu ci generate [--write]
hatsu ci check

hatsu plan [--mode auto|explicit] [--base X.Y.Z] --channel <name>
hatsu prepare --version <v> [--out-dir <dir>] [--dry-run]
hatsu validate-bundle --bundle <file> --envelope <file> [--body <file>]
hatsu push --bundle <file> --envelope <file> [--dry-run]
hatsu pr open --envelope <file> --body <file> [--dry-run]
hatsu pr sync [--dry-run]

hatsu tag wait --sha <sha> [--timeout <s>]
hatsu tag reconcile [--dry-run]
hatsu tag create --version <v> --sha <sha> [--line <line>] [--dry-run]

hatsu guard <tag>
hatsu verify --tag <tag>
hatsu build --version <v> --out <dir>
hatsu stage --version <v> --artifacts <dir> [--dry-run]
hatsu smoke --version <v> --artifacts <dir>
hatsu publish --version <v> --artifacts <dir> [--publisher <id>] [--dry-run]
hatsu post-verify --version <v>

hatsu publisher test --publisher <id> [--fixture <dir>]
```

Each command is a thin composition of `gather → decide → apply`; none embeds policy.

`--dry-run` is global. It runs the same reads and decisions, prints the planned effects, and
passes `dryRun` to every effect adapter; no branch, PR, marker, tag, artifact, or registry
write happens. `prepare --dry-run` writes only to `--out-dir`.

---

## 7. Repository Layout

```
hatsu/
├── hatsu.config.ts
├── hatsu.config.lock.json
├── docs/
│   ├── architecture.md
│   ├── config-schema.md
│   ├── design/
│   │   ├── core-model.md
│   │   ├── versioning.md
│   │   └── publisher-contract.md
│   ├── decisions/
│   └── schemas/hatsu.schema.json, hatsu.lock.schema.json
├── packages/
│   ├── schema/               # zod config + lock types
│   ├── config/               # defineConfig + deep merge
│   ├── plugin-api/           # port + plugin contracts
│   ├── manifest-sync/        # built-in manifest/pattern/lockfile writes
│   ├── command-runner/       # Node argv-only subprocess runner
│   ├── adapters-git/         # local Git plumbing
│   ├── core/                 # pure policy; may use trusted libraries
│   │   └── src/
│   │       ├── semver-compare.ts, version.ts
│   │       ├── channels.ts, planning.ts
│   │       ├── bump-shape.ts, publish-policy.ts
│   │       ├── ci-verdict.ts, partial-release.ts
│   │       └── abandonment.ts, config-semantics.ts, problems.ts
│   ├── adapters-git-cliff/
│   ├── adapters-github/      # Forge + CiWorkflow + CiRuntime
│   ├── adapters-npm/         # ManifestSync + Publisher
│   ├── adapters-oci/         # Publisher
│   ├── plugin-runtime/       # resolve and load configured adapters
│   └── presets/              # nodeLibrary, nodeMonorepo, githubActions
├── apps/
│   └── cli/
└── examples/launchpad/hatsu.config.ts
```

`core` stays pure (no I/O) and uses only trusted, pinned libraries so credentialed jobs run it clean.
