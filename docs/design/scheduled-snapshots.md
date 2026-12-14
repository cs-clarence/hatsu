# Scheduled & snapshot releases (nightly)

## Problem & constraints

Hatsu's v0 lifecycle cuts releases through a human-reviewed Release PR → merge → create-only tag → publish flow with sequential counter pre-releases (`-rc.1`, `-rc.2`, …). That model fits promotion channels (`alpha → beta → rc → stable`), where every release is an intentional commit on `baseBranch` with changelog history.

Nightly (and other scheduled snapshot) releases have different requirements:

- **No PR or commit churn on `baseBranch`.** Cutting a nightly release must not open a PR, commit manifest bumps, or rewrite `CHANGELOG.md` on `main`.
- **Tagless by default, tags optional.** Repositories should not accumulate hundreds of nightly git tags unless they opt in (`tag: true`).
- **Scheduled cadence with skip-if-unchanged.** Cron runs should publish only when releasable commits landed since the last snapshot (unless configured to publish unconditionally).
- **Same supply-chain invariants.** Untrusted build steps still never hold registry credentials; credentialed publish jobs still run only pinned Hatsu core + publisher adapters against a verified artifact envelope, and `HEAD` must pass `tagging.requiredChecks`.
- **Pure policy core.** `packages/core` must remain free of I/O, clock, and network; timestamps and commit SHAs are gathered as facts by adapters and passed in.
- **Forward-only SemVer publishing.** Snapshot versions must be valid SemVer 2.0.0 and strictly monotonically increasing under `compareSemver`, compatible with both npm and OCI/GHCR (no `+build` metadata, no leading-zero numeric identifiers).

---

## Proposed design

### 1. Channel model (`trigger: "schedule"`, `versionScheme: "snapshot"`)

The schema already reserves `trigger: "tag" | "schedule"` and `versionScheme: "counter" | "snapshot"` on `Channel` ([packages/schema/src/config.ts](/home/rencedm112/Repositories/hatsu/packages/schema/src/config.ts)). This design gives them concrete semantics:

| Field                  | `counter` (existing)            | `snapshot` (new)                                                                                         |
| ---------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `preRelease`           | `null` (stable) or `-<name>.N`  | `-<name>.<timestamp>` (form `"-<name>.T"`, default `"-<name>.T"` when omitted on snapshot channels)      |
| Version format         | `X.Y.Z` or `X.Y.Z-<name>.<N>`   | `X.Y.Z-<name>.<YYYYMMDDHHmmss>` (UTC, 14 digits)                                                         |
| `trigger`              | `"tag"`                         | `"schedule"` (may also be dispatched manually via `workflow_dispatch`)                                   |
| Git tags               | Required (create-only, Phase 3) | Optional: `tag: false` by default (`tag: true` creates a create-only git tag after build/before publish) |
| Release PR / Changelog | Yes (Phases 1–2)                | No (skips Phases 1–2)                                                                                    |
| `skipIfUnchanged`      | N/A                             | `true` by default (skip if no trigger-matching commits landed since last snapshot)                       |

#### Why `<base>-<channel>.<YYYYMMDDHHmmss>`?

- **Strictly monotonic:** UTC timestamps (`20261214020000 < 20261214153000`) always sort forward in SemVer 2.0.0, even on multiple manual re-runs on the same day.
- **Zero-state planning:** Does not require querying registries or tags to compute a counter `N`.
- **Registry-safe:** Starts with `2` (never a leading zero in SemVer numeric identifiers), contains no `+` (npm strips build metadata; OCI tags forbid `+`).
- **Commit traceability:** The exact `commitSha` is recorded in the artifact envelope (`hatsu.artifacts.json`), OCI image labels / attestations, and npm provenance (or optional git tag when `tag: true`).

#### Channel registry & no-regression rules

Snapshot channels form an **orthogonal lane** from the promotion ladder (`alpha < beta < rc < stable`):

1. `stable` must remain `preRelease: null`, `trigger: "tag"`, `versionScheme: "counter"`.
2. Snapshot channels are **excluded** from the alphabetical promotion-channel order check in `registryProblems` (`alpha < beta < rc`), so a repo can declare `alpha`, `beta`, `nightly`, `rc`, and `stable` without SemVer naming conflicts.
3. Snapshot channels **must not** target `latest` or `{{X.Y}}` (enforced by `configProblems`).
4. In `regressionProblems`, a snapshot channel checks only:
    - `stable` for the same `X.Y.Z` does not already exist (never publish a `0.3.0-nightly.*` after `0.3.0` shipped).
    - No newer version on the _same_ snapshot channel already exists for that `X.Y.Z`.
    - Promotion pre-releases (`0.3.0-rc.1`) do **not** block `0.3.0-nightly.*` (and vice versa).
5. `planChangelogRange` and `partial-release` completeness checks **ignore** snapshot-channel versions so nightlies never affect stable changelog ranges or block stable publishing.

---

### 2. Lifecycle: Direct-from-`baseBranch` privilege-split pipeline

Scheduled channels bypass Phases 1–2 (and Phase 3 unless `tag: true`) and run a two-job pipeline:

```text
[Job 1: plan-and-build — untrusted, permissions: { contents: read }]
  1. guard/verify (commit mode):
       - HEAD is on repository.baseBranch (and matches origin/<baseBranch>)
       - tagging.requiredChecks all passed on HEAD (via Forge.checks + ciVerdict)
       - lockfile hash matches hatsu.config.lock.json
  2. plan --channel <name>:
       - gathers Runtime.now() (UTC YYYYMMDDHHmmss) + Git.head()
       - determines last snapshot commit (from publisher snapshot metadata / marker / tags)
       - if skipIfUnchanged && no trigger-matching commits since last snapshot → empty plan, exit 0
       - runs engine.detect() for base X.Y.Z (if null and !skipIfUnchanged, next patch of current)
       - calls pure core planVersion(..., { snapshot: { timestamp, sha } })
  3. build --ephemeral:
       - rewrites manifests in the workspace via ManifestSync (never commits or pushes)
       - runs publisher build commands + packs artifacts into --out
       - writes hatsu.artifacts.json with { apiVersion, configHash, line, channel, version,
         commitSha, ephemeral: true, files: [{ path, sha256 }] }
  4. stage → smoke (when configured) → upload artifact bundle

[Job 2: publish — credentialed, environment: publishByChannel[ch] ?? "release-<ch>", no repo code]
  1. download artifact bundle + hatsu.config.lock.json (pinned Hatsu CLI only)
  2. verify envelope:
       - configHash matches lock
       - channel is a registered scheduled snapshot channel
       - commitSha is on baseBranch and tagging.requiredChecks passed on commitSha
       - every artifact file matches its SHA-256 in hatsu.artifacts.json
  3. (optional, only if channel.tag === true) tag create (create-only) at commitSha
  4. publish:
       - Publisher.snapshot → core planPublish (forward-only, idempotent) → apply
       - skips publish.checks.previousRelease completeness check for snapshot channels
       - records commitSha in publisher metadata / marker for next run's skipIfUnchanged check
  5. post-verify
```

---

### 3. Configuration & data interfaces

#### Schema additions (`packages/schema/src/config.ts`)

```ts
export const channelSchema = z.strictObject({
    name: z.string().regex(/^[a-z]+$/),
    rank: z.number().int().positive(),
    preRelease: z
        .union([z.string(), z.literal(false), z.null()])
        .optional()
        .transform((value): string | null =>
            value === false || value === undefined ? null : value,
        ),
    supports: z.array(releaseKindSchema).min(1),
    targets: z
        .record(z.string(), targetSchema)
        .refine((targets) => Object.keys(targets).length > 0, "at least one target")
        .meta({ minProperties: 1 }),
    trigger: z.enum(["tag", "schedule"]).default("tag"),
    versionScheme: z.enum(["counter", "snapshot"]).default("counter"),
    /** For scheduled channels: create a git tag (default false = tagless). */
    tag: z.boolean().default(false),
    /** For scheduled channels: skip when no trigger-matching commits landed since last snapshot. */
    skipIfUnchanged: z.boolean().default(true),
});
```

And in `ciSchema` (keeping runner-specific cron & environments in `ci`, per [config-schema.md](/home/rencedm112/Repositories/hatsu/docs/config-schema.md)):

```ts
schedules: z
    .strictObject({
        releasePrSync: z.string().min(1).optional(),
        tagReconcile: z.string().min(1).optional(),
        channels: z.record(z.string().min(1), z.string().min(1)).optional(),
    })
    .optional(),
workflows: z
    .strictObject({
        releasePr: z.string().min(1),
        sync: z.string().min(1),
        tag: z.string().min(1),
        publish: z.string().min(1),
        commits: z.string().min(1).optional(),
        scheduled: z.record(z.string().min(1), z.string().min(1)).optional(),
    })
    .optional(),
environments: z
    .strictObject({
        releasePr: z.string().min(1),
        tag: z.string().min(1),
        publish: z.string().min(1),
        publishByChannel: z.record(z.string().min(1), z.string().min(1)).optional(),
    })
    .optional(),
```

Default environment for a scheduled channel `<name>`: `ci.environments.publishByChannel[name] ?? "release-<name>"` (so `nightly` defaults to `release-nightly`, separate from `release`, allowing unattended cron runs without manual reviewers). `hatsu ci setup` creates these environments automatically.

#### Core interfaces (`packages/core/src/planning.ts`)

```ts
export interface SnapshotFacts {
    /** 14-digit UTC timestamp YYYYMMDDHHmmss supplied by Runtime.now(). */
    readonly timestamp: string;
    /** Commit SHA being released, supplied by Git.head(). */
    readonly sha?: string;
}

export interface PlanVersionInput {
    readonly channel: Channel;
    readonly channels: readonly Channel[];
    readonly tags: readonly string[];
    readonly detected: string | null;
    readonly explicit?: string | null;
    readonly current: string;
    readonly snapshot?: SnapshotFacts;
}
```

#### Artifact envelope (`hatsu.artifacts.json`)

Extend the artifact manifest written by `build` and verified by `publish`:

- Add `configHash`, `commitSha`, `channel`, `ephemeral: boolean`.
- `publish` refuses an ephemeral artifact manifest unless the channel has `trigger: "schedule"` and `configHash` matches the lockfile.

---

### 4. Worked example

Repository: lockstep monorepo (`core` driver at `0.2.0`, `npm` + `ghcr` publishers), channels `nightly` (rank 1, `trigger: "schedule"`, `versionScheme: "snapshot"`, `tag: false`, `skipIfUnchanged: true`), `rc` (rank 2), `stable` (rank 3).

1. **Happy path:**
    - `feat(core): add streaming` merges to `main` at commit `abc1234`; required CI checks pass.
    - At `02:00 UTC` on `2026-12-14`, `release-nightly.yaml` runs on `main`.
    - `guard` confirms `HEAD === abc1234` is on `main` and required checks passed.
    - `plan --channel nightly` detects base `0.3.0`, receives `timestamp: "20261214020000"`, and plans `0.3.0-nightly.20261214020000`.
    - `build --ephemeral` rewrites workspace `package.json` files to `0.3.0-nightly.20261214020000`, packs tarballs / builds image, writes `hatsu.artifacts.json` with `commitSha: "abc1234"`, and uploads artifacts. Nothing is committed or tagged.
    - Credentialed `publish` job (in environment `release-nightly`) verifies the envelope, snapshots `npm` (`nightly` dist-tag) and `ghcr` (`nightly` tag), plans `create` for exact `0.3.0-nightly.20261214020000` and `move` for `nightly`, publishes, and runs `post-verify`.
2. **Complexities:**
    - **Coexistence with `rc`:** Later that day, a maintainer cuts `v0.3.0-rc.1`. Next night at `02:00 UTC`, a new commit lands on `main`. `plan --channel nightly` plans `0.3.0-nightly.20261215020000`; `regressionProblems` allows it because `rc` is a promotion channel, not `stable`. When `v0.3.0` later ships as `stable`, `planChangelogRange` ignores all `0.3.0-nightly.*` entries and rolls up only `v0.3.0-rc.1`.
    - **Multi-line monorepo:** A second driver `docs` with `channels: ["stable"]` is skipped by `plan --channel nightly`; only lines accepting `nightly` are planned and built.
    - **Optional tagging (`tag: true`):** When a repo sets `tag: true` on `nightly`, the credentialed job creates `v0.3.0-nightly.20261214020000` create-only before publishing, and `planChangelogRange` still ignores it for `stable` rollups.
3. **Edge cases & failure paths:**
    - **No new commits (`skipIfUnchanged: true`):** Next night at `02:00 UTC`, `HEAD` is still `abc1234` (or only non-triggering files like `README.md` changed). `plan --channel nightly` outputs `plans: []` with reason `"no trigger-matching changes since last nightly (abc1234)"` and exits `0`; build and publish jobs are skipped.
    - **Failing CI on `main`:** Required check `ci` is red or pending on `HEAD`. `guard` fails closed with `ciVerdict` problems; nothing is built or published.
    - **Same-day manual re-run:** Maintainer dispatches `release-nightly.yaml` at `15:30 UTC` after a bugfix commit. Version `0.3.0-nightly.20261214153000` > `0.3.0-nightly.20261214020000`, so `planPublish` moves `nightly` forward cleanly.
    - **Stable already shipped for base:** If `v0.3.0` already exists and `git-cliff` somehow yields `0.3.0`, `regressionProblems` refuses `0.3.0-nightly.*`.
    - **Tampered artifact envelope:** If the untrusted job tries to pass `channel: "stable"` with `ephemeral: true` or alters `configHash`, the credentialed `publish` job rejects the envelope before touching any registry.

---

## Alternatives rejected

1. **PR + tag flow for nightlies:** Would clutter git history with daily bump commits and PRs, conflict with in-flight `rc`/`stable` release PRs, and require `contents: write` on a cron schedule. Rejected.
2. **`<base>-nightly.<YYYYMMDD>.<shortSha>` version format:** Hex SHAs are not monotonically ordered within the same day, breaking Hatsu's forward-only `planPublish` floating-tag invariant on same-day re-runs. Rejected in favor of `<YYYYMMDDHHmmss>`.
3. **`<base>-nightly.<YYYYMMDD>.<N>` counter format:** Requires querying external registry/tag state just to pick a version number, coupling `plan` to registry availability. Rejected in favor of stateless UTC timestamps.
4. **Reusing the `release` GitHub Environment for nightlies:** Repos with required reviewers on `release` would stall every nightly cron run waiting for manual approval. Rejected in favor of defaulting to `release-<channel>` (overridable via `ci.environments.publishByChannel`).

---

## Failure modes & rollback

- **Failure to publish mid-run (partial nightly):** Does not block `stable` or `rc` releases (excluded from `partial-release` completeness checks); the next scheduled or manual run publishes a newer timestamp and moves the `nightly` floating tag forward.
- **Bad nightly published:** Re-run the workflow on a reverted/fixed `main` commit to move `nightly` forward; exact npm versions follow npm's standard deprecate/fix-forward policy.
- **Security regression in generated workflow:** Caught by `hatsu ci check` mutation tests ensuring the untrusted build job has read-only permissions and the credentialed publish job runs no repository code.

---

## Open questions (non-blocking)

- **State source for `skipIfUnchanged` when `tag: false`:** Where should Hatsu read the last published nightly `commitSha`?
    - **Default proposal:** Store a lightweight forge marker (reusing `Forge.markers`, already used by `pr sync`) keyed by `nightly:<line>:<channel>` with `{ sha, version }`, falling back to git tags when `tag: true`. This keeps `plan` decoupled from registry-specific metadata formats across npm/OCI/GitHub Releases.
    - Owner: confirm during Slice 3 (`apps/cli` plan/publish wiring).
