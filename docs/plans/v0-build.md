# v0 build plan

> Detailed execution plan for the v0 release pipeline. Scope, risks, and the acceptance
> definition stay in [v0-scope.md](v0-scope.md); this file tracks the concrete slices and what is
> already built.

## Baseline — what works today

### Workspace

- Bun 1.4.4 package manager, Node 26 runtime, TypeScript 7, Vite 8, Vitest 5, oxfmt/oxlint.
- Root scripts: `bun run check`, `bun run test`, `bun run build`, `bun run schema:generate`.
- `bun run check` passes; `bun run test` is **144 tests across 27 files**; every library package
  builds.
- The repository is not yet `git init`'d and has no remote.

### Packages

| Package                                              | State                                                                                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `@hatsu-js/tsconfig`, `vite-config`, `vitest-config` | `[done]` Shared tooling                                                                                                              |
| `@hatsu-js/schema`                                   | `[done]` Config schema, discriminated unions, generated JSON Schema                                                                  |
| `@hatsu-js/core`                                     | `[done]` SemVer, version, channels, planning, bump shape, publish policy, CI verdict, partial release, abandonment, config semantics |
| `@hatsu-js/config`                                   | `[partial]` `defineConfig` / `mergeConfig`; no resolver or lock                                                                      |
| `@hatsu-js/presets`                                  | `[done]` `nodeLibrary`, `nodeMonorepo`, `githubActions`                                                                              |
| `@hatsu-js/plugin-api`                               | `[done]` Ports, `HatsuPlugin`, `CommandRunner`, dry-run effect options; types only                                                   |
| `@hatsu-js/manifest-sync`                            | `[done]` JSON/JSONC/YAML/TOML manifests, pattern files, lockfile refresh                                                             |
| `apps/cli`                                           | `[partial]` Commander shell, `config` stub, global `--dry-run`; no lifecycle commands                                                |

### Tooling and docs

- Omni `ts-package` generator and shared presets; new packages scaffold consistently,
  including `cliff.toml` core/tooling registration.
- `cliff.toml` and `tooling/versions.ts`; `bun run check:versions` verifies group registration and
  manifest agreement.
- Config and lock JSON Schema in `docs/schemas/`; schema drift test.
- Architecture, config reference, versioning, core model, publisher contract, and all accepted
  decisions under `docs/decisions/`.
- Scaffolding, policy core, command runner, system interface, and gather/decide/apply patterns.

### What is not built

- Config resolver, lock generation, `config check/validate`.
- Local Git/CommandRunner production wiring, git-cliff adapter.
- `plan`, `prepare`, `validate-bundle`, `push`, `pr`, `tag`, `guard`, `verify`, `build`, `stage`,
  `smoke`, `publish`, `post-verify`.
- GitHub forge, CI workflow generation, npm/OCI publishers, artifact stores.
- Plugin loading and namespacing.
- End-to-end release or acceptance fixture.

**Status markers used below:** `[done]` implemented and tested; `[partial]` contract or seed
exists but is not wired; `[ ]` not started.

## Decisions already made

- [Configuration is code](../decisions/config-as-code.md)
- [Adapter and configuration boundaries](../decisions/abstraction-boundaries.md)
- [Configuration vocabulary](../decisions/config-vocabulary.md)
- [Pre-existing CI checks](../decisions/ci-check-gates.md)
- [Tag wait: polling and CI-completion](../decisions/tag-wait-trigger.md)
- [Core may use supporting libraries](../decisions/core-dependencies.md)
- [BumpShape is a core decision](../decisions/bump-shape-ownership.md)
- [Flat followers in v0](../decisions/flat-followers.md)
- [Lock records env, never local overrides](../decisions/lock-overrides.md)
- [Package-based adapter plugins](../decisions/plugin-architecture.md)
- [Dry-run mode](../decisions/dry-run.md)

## Decisions confirmed

| Decision               | Needed by | Decision                                                                                              |
| ---------------------- | --------- | ----------------------------------------------------------------------------------------------------- |
| Canonical JSON         | S2        | RFC 8785 (JCS) — [config-lock](../decisions/config-lock.md)                                           |
| Published specifier    | S2, S8    | `@hatsu-js/config`, `@hatsu-js/presets`, `@hatsu-js/cli` — [config-lock](../decisions/config-lock.md) |
| Changelog scope        | S3/S4     | `changelog.scope`, default group directories — [release-data](../decisions/release-data.md)           |
| Engine adapter         | S3/S4     | git-cliff for detection and scoped changelogs — [engine-git-cliff](../decisions/engine-git-cliff.md)  |
| Bundle envelope        | S4        | Sidecar `hatsu.bundle.json`; `push` re-validates — [release-data](../decisions/release-data.md)       |
| Lockfile rule          | S4        | Path allowlist + same commit — [release-data](../decisions/release-data.md)                           |
| Hatsu bootstrap        | S6        | `ci.cli: { version, integrity }` — [ci-bootstrap](../decisions/ci-bootstrap.md)                       |
| Post-publish dispatch  | S6        | `publish.after` argv commands — [ci-bootstrap](../decisions/ci-bootstrap.md)                          |
| Publish retry / ledger | S7        | 48h default; `{ version, reason }` — [publish-retry](../decisions/publish-retry.md)                   |
| Per-line checks        | post-v0   | Global list in v0                                                                                     |
| Plugin runtime         | post-v0   | Shape reserved; loading later                                                                         |

## Slices

### S0 — Scaffold and shared contracts (done)

**Outcome:** a reproducible workspace, schema, pure policy core, shared config packages, and the
first adapter. **Verification:** `bun run check`, `bun run test`, `bun run build`; current 130 tests.

### S1 — Finish the core decisions

**Outcome:** the remaining pure decisions specified by the docs are implemented and tested; the
adapters have complete contracts to call.

**Work:**

- `[done]` `packages/core/src/trigger.ts` — `triggerMatches(trigger, changedPaths)`; `paths`
  include/exclude, exclude wins, empty include means all. Uses `picomatch`.
- `[done]` `packages/core/src/bundle.ts` — `checkBundle(bundle, shape, expected)`:
  one ref/one commit, exact parent, message, allowlisted paths, unchanged modes, version-only
  diffs.
- `[done]` `packages/core/src/version-agreement.ts` — tag equals every manifest.
- `[done]` `packages/core/src/publish-order.ts` — publisher/package order is a topological order
  of the declared dependency graph.
- `[done]` `packages/core/src/sync-plan.ts` — actions for stale release PRs: close, delete,
  re-dispatch, skip, drop marker.
- `[done]` Tests for each; no I/O.

**Already done:** `VersionPlan`/counter/changelog range (`planning.ts`), `BumpShape`
(`bump-shape.ts`), `PublishPlan` (`publish-policy.ts`), `CiVerdict` (`ci-verdict.ts`),
completeness/abandonment, config semantics.

**Status:** done. **Verification:** 144 tests across 27 files.

### S2 — Config resolver and lock

**Outcome:** `hatsu config resolve|check|validate` work; every later phase can read a lock.

**Work:**

- `[done]` `packages/schema/src/lock.ts` — zod lock schema (`schemaVersion`, `source`, `env`,
  `configHash`, `config`, normalized `plugins`).
- `[done]` `packages/config/src/resolver.ts` — discover exactly one source; load `.ts` via Node type
  stripping, or parse YAML/JSON; merge via `defineConfig`; validate with `hatsuConfigSchema` and
  `configProblems`; read/write/check the lock; `--local --out` dev lock.
- `[done]` `packages/config/src/canonical.ts` — RFC 8785 JCS and SHA-256.
- `[done]` `apps/cli` — real `config resolve|check|validate`; stale lock and local-file failure.
- `[done]` Tests: determinism (resolve twice = same hash), source precedence, env hashing, stale lock,
  local override exclusion.

**Already done:** `hatsuConfigSchema` and generated JSON Schema (`schema`), `defineConfig` /
`mergeConfig` (`config`), presets, and `configProblems` (`core`).

**Decision:** JCS ([config-lock](../decisions/config-lock.md)). **Status:** done. **Verification:** 144 tests across 27 files; CLI resolve/check/validate exercised in a scratch directory.

### S3 — Local effects and `hatsu plan`

**Outcome:** the first read-only end-to-end release decision in a scratch repo.

**Work:**

- `[done]` `packages/command-runner` — Node `CommandRunner` over `node:child_process`; fake
  runner tests. (`CommandRunner` interface was already done.)
- `[done]` `packages/adapters-git` — `Git`: HEAD, rev-parse, ancestry, tags, changes, commit,
  bundle, read commit. (`Git` interface was already done.)
- `[done]` `packages/adapters-git-cliff` — `VersionEngine.detect/changelog`. Detection uses the
  line's tag pattern and trigger paths; changelogs use the line's tag pattern and scope. Per-line
  scoping works for multi-line repositories.
- `[done]` `apps/cli` — `hatsu plan`; load lock, last line tag, changed files, trigger, engine
  base, `planVersion`; print the plan.
- `[done]` Core: `trigger.ts` from S1 is used here.
- `[done]` Tests: fake engine/runner units; a scratch git repo plan produced `0.1.0` from a
  `feat:` commit with no prior tag.

**Already done:** `planVersion`, `changelogRange`, `compareSemver`, `versionOfTag`, and the
engine/port types.

**Decision:** `changelog.scope` ([release-data](../decisions/release-data.md)). **Status:** done; multi-line git-cliff scoping is covered by the adapter tests and a two-driver scratch plan. **Verification:** 144 tests across 27 files at the time; scratch plan works.

### S4 — `prepare` and `validate-bundle`

**Outcome:** a release PR’s data is produced and validated without credentials.

**Work:**

- `[done]` Bundle envelope (`hatsu.bundle.json`): version, line, channel, head, parent, body
  hash, file list; `BundleEnvelope` type in `plugin-api`.
- `[done]` `hatsu prepare` — bump commit through `ManifestSync`, changelog through the engine,
  PR body, bundle, envelope; `--out-dir`; `--dry-run` leaves the worktree untouched.
- `[done]` `hatsu validate-bundle` — envelope hash/config checks, `BundleInspector` without checkout,
  core `checkBundle`.
- `[done]` Tests: core bundle refusal cases, a real bundle inspection, prepare + validate, and a
  dry-run that leaves HEAD/package.json unchanged.

**Already done:** `BuiltinManifestSync` (`manifest-sync`), `BumpShape` and `planVersion`
(`core`), and `--dry-run`/`EffectOptions` plumbing.

**Decision:** sidecar envelope + lockfile path allowlist ([release-data](../decisions/release-data.md)). **Status:** done; per-group changelog scope and the default scope work through git-cliff. **Verification:** 152 tests across 29 files at the time; prepare + validate exercised in a scratch repo, including a scoped two-driver changelog.

### S5 — GitHub forge, PRs, and tags

**Outcome:** real release PRs, sync, checks, and create-only tags on GitHub.

**Work:**

- `[done]` `packages/adapters-github` — `Forge` (refs, tags, PRs, checks, dispatch, comment
  markers) and `CiRuntime` (outputs/summaries).
- `[done]` `hatsu push`, `pr open`, `pr sync`, `tag wait`, `tag create`, `tag reconcile`; all
  accept `--dry-run`.
- `[done]` `pr sync` uses `SyncPlan` with PR head/base SHAs, comment markers, and explicit
  release-PR workflow inputs.
- `[done]` `tag wait` polling and `tag create` create-only re-validation + publish dispatch.
- `[partial]` Tests: fake forge/runtime units and dry-run no-write checks; a real GitHub run remains.

**Already done:** `CiVerdict`, `regressionProblems`, and the `Forge`/`EffectOptions` contracts;
`SyncPlan` lands in S1.

**Decision:** `ci.cli` pin; GitHub credentials in integration tests ([ci-bootstrap](../decisions/ci-bootstrap.md)).
**Status:** all S5 code is implemented; only a real-credential rehearsal remains. **Verification:** 152 tests across 29 files; dry-run push/pr open exercised.

### S6 — CI workflow generation

**Outcome:** `hatsu ci generate` writes and `ci check` proves the four privilege-split
workflows.

**Work:**

- `[done]` `CiWorkflow` implementation for GitHub Actions: release PR, sync, tag, publish,
  plus a generated `hatsu-setup` composite action adapted from Launchpad's `setup-workspace`.
  (`CiWorkflow` interface is `[done]`.)
- `[done]` Default-deny permissions, pinned action SHAs from a shipped table, approval
  environments, no `${{ }}` in `run:`, no `pull_request_target`, concurrency per line.
- `[done]` Credentialed jobs install only Hatsu’s pinned runtime/adapters; no repository install.
  The setup action installs Bun, Node, and git-cliff with `cargo-binstall`; only the untrusted
  prepare/build jobs install repository dependencies. The push and open-pr jobs re-run
  `validate-bundle` on the handed-over data before touching the forge.
- `[done]` `ci check`: drift plus each security invariant with a mutation that fails.
- `[done]` `tagging.wait.mode: ci-event` emits a base-branch-filtered `workflow_run` trigger,
  a scheduled `tag reconcile` backstop, and the event guard that rejects `pull_request` runs.
- `[done]` Tests: generated snapshots; mutation cases; dry-run flags.

**Already done:** the `CiWorkflow`/`CiRuntime`/workflow types and the accepted security
invariants; the four workflow paths already exist in `githubActions()`.

**Decision:** `ci.cli` + `publish.after` ([ci-bootstrap](../decisions/ci-bootstrap.md)). **Status:** done. **Verification:** 196 tests / 32 files; `ci generate --write` and `ci check` exercised against a scratch lock, including a failing permissions mutation.

### S7 — Publish

**Outcome:** npm and OCI publishing with artifacts, staging, verification, and partial-release
safety.

**Work:**

- `[done]` `ArtifactStore` `ci` and `dir`; SHA-256 manifests.
- `[done]` npm publisher: snapshot, pack fallback, publish, dist-tag moves, inspect, postVerify.
- `[ ]` OCI publisher (GHCR, exact/floating tags, staging digest, attestation).
- `[done]` `hatsu guard`, `verify`, `build`, `publish`, `post-verify`, and `publisher test`.
- `[ ]` `hatsu stage` and `smoke`.
- `[done]` `PublishPlan` wiring for npm; exact immutable, floating forward-only, skip only on
  verified version.
- `[ ]` Partial-release completeness and abandonment ledger; previous-release completeness and
  npm registry-read credentials need a design decision.
- `[partial]` Tests: artifact-store, npm publisher, and verify/build coverage; registry fixtures,
  idempotent re-run, and OCI failure cases remain.

**Already done:** `PublishPlan` (`publish-policy`), `CompletenessReport`/`ledgerProblems`
(`partial-release`, `abandonment`), and the `Publisher`/`ArtifactStore`/`PublishContext`
contracts including `dryRun`.

**S7.1 status:** `guard` and `verify` check the tag, ancestry, version agreement, required
checks, no-regression, and `publish.verify` commands. `guard` is the positional alias. `build` runs each publisher's `build` argv with
`RELEASE_ARTIFACTS_DIR`, then writes `SHA256SUMS` and `hatsu.artifacts.json`. Dry-run writes
nothing.

**Decision:** 48h window + `{ version, reason }` ledger ([publish-retry](../decisions/publish-retry.md)). **Status:** S7.1 done; publishers, publish, and partial-release checks remain.

### S8 — Acceptance

**Outcome:** `examples/launchpad/` runs the full flow in a scratch repository: dry run, then one
`rc` publish, with rollback notes.

**Work:**

- `[ ]` Launchpad config fixture; `hatsu.config.lock.json`.
- `[ ]` Scratch repo + remote; four generated workflows; required checks.
- `[ ]` Dry run of every mutating command, then tag and publish.
- `[ ]` Document undo: abandon + deprecate + fix-forward.
- `[ ]` Add the Hatsu repository’s own release policy only when the pipeline is proven.

**Needs:** all prior slices. **Status:** last.

## Dependency graph

```
S0 done
  │
  ▼
S1 core decisions ──► S2 config + lock ──► S3 local plan
                                             │
                                             ▼
                                      S4 prepare/validate
                                             │
                          ┌──────────────────┴──────────────────┐
                          ▼                                     ▼
                    S5 GitHub/PR/tag                    S6 CI workflows
                          └──────────────────┬──────────────────┘
                                             ▼
                                          S7 publish
                                             │
                                             ▼
                                          S8 acceptance
```

S6 can start after S2 because workflow generation only needs the lock and the security
invariants; it does not need a live forge.

## Verification strategy

- Every pure decision: unit tests plus edge cases from the docs (0.x, `-rc.01`, backports,
  same-version re-runs, missing facts).
- Adapters: fake ports first, then a scratch repository or fake registry.
- No-write proof: every mutating command’s dry-run test asserts the effect adapter was not
  called for a write.
- Security: `ci check` has a failing mutation for each invariant.
- End-to-end: dry run, then one real `rc` publish in a disposable repository.

## Risks

| Risk                                | Mitigation                                                        |
| ----------------------------------- | ----------------------------------------------------------------- |
| Irreversible publish                | Dry run, approval env, idempotent skip only on verified integrity |
| Privilege split regresses           | Generated workflows + mutation-tested `ci check`                  |
| Engine output hides manifest writes | Hatsu owns `ManifestSync`; validate the bundle with `BumpShape`   |
| Bundle/validation drift             | Core-owned `BumpShape`; bundle-envelope contract                  |
| Scope creep                         | Closed v0 adapter list; plugins are post-v0                       |
| Plugin supply chain                 | Package-manager pinning; no repo code in credentialed jobs        |

## Deferred

- Plugin runtime loading, per-line checks, follower chains.
- Other forges, engines, publishers, artifact stores.
- Scheduled channels, snapshots, release trains.
- Resource limits, XML manifests, Windows.
- Interactive approval beyond `--yes`.

## Status

- **Done:** S0 — workspace, schema, pure core subset, config merge, presets, plugin-api types,
  manifest-sync, CLI shell, scaffolder, docs; S1 — trigger matcher, bundle report, version
  agreement, publish order, sync plan; S2 — JCS, lock schema, resolver, lock read/write/check,
  real `hatsu config resolve|check|validate`; S3 — Node CommandRunner, local Git, git-cliff
  engine, `hatsu plan` (multi-line); S4 — bundle envelope, `prepare`, `validate-bundle`,
  scoped changelogs; S5 code — GitHub forge, push, PR open/sync, tag wait/create/reconcile;
  S6 — CI workflow generation, drift checks, and the single-file CLI bundle. **Verification:**
  196 tests / 32 files at the S6 checkpoint; build green.
- **Engine:** git-cliff provides version detection, changelogs, and this repository's own release config under `cliff.toml`.
- **Docs:** user docs in `docs/user/` cover install, configuration, the CLI, GitHub Actions,
  concepts, and troubleshooting. The planned publish commands are marked as unavailable.
- **S7.1:** `hatsu guard`, `hatsu verify`, `hatsu build`, and the `ci`/`dir` artifact stores are done.
- **S7.2:** npm publisher, `hatsu publish`, `hatsu post-verify`, and `publisher test` are implemented.
- **Loose ends:** first release PR dispatch, artifact-store selection, `maxAttempts`, and the commit-hook installer are done. The public CLI asset still needs a release.
- **Partial:**
    - S5: real-credential integration.
    - S7.3: OCI publisher, `stage`, `smoke`, and partial-release checks.
    - S7.2: previous-release completeness and npm registry-read credentials need a design decision.
- **Not started:** S8 acceptance.
- **Next:** resolve the previous-release and npm registry-read credential placement, then S7.3 OCI.
