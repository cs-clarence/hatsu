# Cloudflare Pages publisher (`@hatsu-js/publisher-cloudflare-pages`)

## Assessment

- **Kind:** Medium work (new publisher package, CLI registry & option validation, GitHub Actions workflow & environment secrets, tests, and docs; reviewable in 3–5 steps).
- **Risk tier:** **High** — runs inside the credentialed `publish` job with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, alters generated CI workflows, and enforces Hatsu's forward-only and immutability invariants.
- **Four questions:**
    - _What changes:_ New workspace package `packages/publisher-cloudflare-pages`; CLI wiring in `apps/cli/src/publishers.ts`, `apps/cli/src/validate-options.ts`, and `apps/cli/src/build.ts` (so the adapter's `build(ctx)` packaging hook still runs after a configured `build` command); GitHub CI/environment wiring in `packages/adapters-github/src/workflow.ts` and `packages/adapters-github/src/environments.ts`. No changes to `packages/core` or `packages/schema`.
    - _Unknowns:_ Exact Cloudflare Pages Direct Upload API contract (BLAKE3 asset hashing format, upload-token chunking limits, multipart fields for `_headers`/`_redirects`/`_routes.json`) and pagination limits on deployment listing.
    - _Reversibility:_ Moderate — easy to revert before release; config options become a user-facing contract once adopted.
    - _Collaborators / time:_ Single developer, a few focused sessions.
- **Main unknowns:** Cloudflare's undocumented/lightly documented Direct Upload asset hash format and upload batch limits (see [Riskiest assumption & spike](#riskiest-assumption--spike)).
- **Chosen next step:** Review and settle this design, run a bounded spike against a real Cloudflare Pages test project to confirm the Direct Upload wire format, then implement in reviewable slices.
- **What would move this up to Large:** Adding Pages Functions / `_worker.js` bundling (which would require esbuild/`wrangler`), or introducing a general third-party plugin loader at the same time.

---

## Problem & constraints

Hatsu currently ships built-in publishers for `npm`, `oci`, and `github-release`. Static web apps and documentation sites deployed to Cloudflare Pages need the same release guarantees without breaking Hatsu's supply-chain boundaries:

- **Privilege split:** The untrusted `build` job compiles the static site(s) and hands verified files to Hatsu's artifact store (`hatsu.artifacts.json` + digest). The credentialed `publish` job runs with `install-dependencies: "false"`, never executes repository code, and never installs `wrangler` or repo `node_modules`.
- **Direct REST API (`fetch` only, static assets):** All Cloudflare communication uses Node's `fetch` against the Cloudflare Pages v4 REST API. Pages Functions (`functions/` / `_worker.js` bundling) are explicitly **out of scope** for v1.
- **Gather, decide, apply:** `snapshot` reports truthful deployment facts; `packages/core`'s `planPublish` decides `create | move | skip` (immutable exact targets, forward-only floating targets); `publish` applies the plan literally.
- **Multi-project support:** A single publisher entry supports one or more Cloudflare Pages projects (`projects: [...]`), mirroring `npm.packages` and `oci.images`, and using `TargetState.resources` / `PublishResult.resources` for per-project tracking.
- **Pure policy core:** `packages/core` remains untouched and free of I/O.

---

## Proposed design

### 1. Package & pattern alignment

Create `packages/publisher-cloudflare-pages` (`@hatsu-js/publisher-cloudflare-pages`) using the Omni `ts-package` generator ([`docs/patterns/scaffolding.md`](../patterns/scaffolding.md)).

- **Follows:**
    - [Gather, decide, apply](../patterns/gather-decide-apply.md): `snapshot` gathers facts, `planPublish` decides, `publish` applies.
    - [Policy core isolation](../patterns/policy-core.md): zero I/O in `packages/core`.
    - Existing built-in publisher conventions (`@hatsu-js/publisher-npm`, `@hatsu-js/publisher-oci`): exports `CloudflarePagesPublisher`, `validateCloudflarePagesOptions`, `parseCloudflarePagesOptions`, and typed config helper `cloudflarePagesPublisher`.
- **Intentional departure from [`docs/patterns/command-runner.md`](../patterns/command-runner.md):**
    - Rather than shelling out to `wrangler` via `CommandRunner`, the publisher accepts an injectable `FetchLike` function (`typeof fetch`, defaulting to `globalThis.fetch`). This eliminates external CLI installation in the credentialed job while keeping unit tests 100% deterministic and offline.

### 2. Configuration & options interface

Registered under `adapter: "cloudflare-pages"` (and alias `"builtin/cloudflare-pages"`).

```ts
export interface CloudflarePagesProject {
    /** Cloudflare Pages project name. */
    readonly name: string;
    /** Path to the built static output directory relative to the repo root. */
    readonly dir: string;
    /**
     * Optional mapping from Hatsu channel target names to Cloudflare Pages branch names
     * (e.g. `{ latest: "main", production: "main" }`).
     * Unmapped targets use the target name verbatim as the branch name.
     */
    readonly branchMap?: Readonly<Record<string, string>>;
}

export type CloudflarePagesCredentialRef =
    | string
    | { readonly secret: string; readonly env?: string }
    | { readonly var: string; readonly env?: string }
    | { readonly env: string };

export interface CloudflarePagesCredentialsOptions {
    readonly apiToken?: CloudflarePagesCredentialRef;
    readonly accountId?: CloudflarePagesCredentialRef;
}

export interface CloudflarePagesPublisherOptions {
    /** One or more Cloudflare Pages projects managed by this publisher. */
    readonly projects: readonly CloudflarePagesProject[];
    /** Custom env/secret/var bindings for Cloudflare credentials. */
    readonly credentials?: CloudflarePagesCredentialsOptions;
    /** Poll the created deployment until Cloudflare reports deploy success. Defaults to true. */
    readonly postVerify?: boolean;
    /** Optional HTTP GET check on the deployed URL during postVerify. Defaults to false. */
    readonly verifyUrl?: boolean;
    /** Maximum deployment pages to scan in snapshot/inspect (25 per page). Defaults to 10. */
    readonly maxSnapshotPages?: number;
}
```

Typed helper for `hatsu.config.ts`:

```ts
export function cloudflarePagesPublisher(spec: {
    readonly id: string;
    readonly order?: number;
    readonly groups?: string[];
    readonly build?: string[];
    readonly options: CloudflarePagesPublisherOptions;
});
```

Credentials are supplied exclusively via environment variables in the credentialed job (never in `hatsu.config.ts` or `hatsu.config.lock.json`):

- `CLOUDFLARE_API_TOKEN` — API token with `Account → Cloudflare Pages → Edit` (default `{ secret: "CLOUDFLARE_API_TOKEN" }`).
- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare account ID (default `{ secret: "CLOUDFLARE_ACCOUNT_ID" }`).
- Either credential can be remapped via `options.credentials.{apiToken,accountId}` using `"NAME"` / `{ secret: "NAME", env?: "ENV" }` (maps from `${{ secrets.<NAME> }}` and checks the secret in `setup-environments`) or `{ var: "NAME", env?: "ENV" }` / `{ env: "NAME" }` (maps from `${{ vars.<NAME> }}`).

### 3. Target-to-branch mapping & version metadata

Cloudflare Pages deployments do not have a native SemVer version field. Hatsu needs truthful version facts per target to enforce immutable exact targets and forward-only floating targets.

#### Branch resolution

For each `(project, target)`:

```ts
const branch = project.branchMap?.[target] ?? target;
```

- **Production target:** When `branch` equals the project's `production_branch` on Cloudflare Pages (for example `branchMap: { production: "main" }` or `tag: "main"`), Cloudflare promotes the deployment to the production environment and custom domains.
- **Preview / exact targets:** Any other branch (for example `"next"`, `"nightly"`, or exact `"1.2.3"`) creates a Cloudflare Pages preview deployment and updates its branch alias (`https://<sanitized-branch>.<project>.pages.dev`), while storing the exact `branch` string in `deployment_trigger.metadata.branch`.

#### Version & digest marker

Every deployment created by `publish` sets `commit_message` to a structured, single-line Hatsu marker:

```text
hatsu:release version=<version> line=<line> channel=<channel> tag=<tag> digest=<sha256>
```

And sets `commit_hash` to `commitSha` read from `hatsu.artifacts.json` **only after** `apps/cli/src/publish.ts` validates that `commitSha` matches the checked-out release commit (`HEAD`) for both scheduled and tag-triggered releases (omitting `commit_hash` when `commitSha` is absent, so `PublishContext` stays unchanged in v1), with `commit_dirty: "false"`.

Why `commit_message` instead of injecting a file into the user's static site?

- Does not mutate user build output or break content hashes / CSP / route matching.
- Returned directly in `GET /accounts/{account_id}/pages/projects/{project_name}/deployments` without extra HTTP requests per deployment.

### 4. Lifecycle hooks

`capabilities`:

```ts
{
    build: true,
    stage: false,
    attest: false,
    smoke: false,
    inspect: true,
    postVerify: options.postVerify ?? true,
}
```

#### `build(ctx)` (untrusted job)

1. Requires `ctx.artifactsDir`.
2. For each `project` in `options.projects`:
    - Verifies `project.dir` exists and is a non-empty directory.
    - Rejects symlinks escaping `project.dir` and rejects any file exceeding Cloudflare Pages' 25 MiB per-file limit (fail fast before upload).
    - Copies all files recursively into `<ctx.artifactsDir>/cloudflare-pages/<project.name>/...`, preserving relative POSIX paths.
    - Computes a deterministic SHA-256 digest over sorted `(relativePath, fileBytes)` pairs for that project.
3. Returns `ArtifactRef` with combined `digest`, `files`, and `resources[project.name] = { digest, files }`.

#### `snapshot(ctx, targets)` (read-only)

1. For each `project` in `options.projects`:
    - Paginates `GET /accounts/{account_id}/pages/projects/{project.name}/deployments?per_page=25&page=N` up to `maxSnapshotPages`, stopping early once every requested target's resolved branch has been seen.
    - **Fail closed on truncated pagination:** If pagination hits `maxSnapshotPages` while additional pages remain (`result_info.total_pages > maxSnapshotPages` or the last page returned a full 25 items) and any requested target's resolved branch has not been found yet, throw an incomplete-snapshot error rather than reporting those unresolved targets as `{ exists: false }`.
    - Considers only deployments whose `latest_stage.name === "deploy"` and `latest_stage.status === "success"`.
    - For each `target`, finds the newest successful deployment matching `deployment_trigger.metadata.branch === branch`:
        - None found → project is absent on this target.
        - Found with valid `hatsu:release version=<v> digest=<d>` marker → `{ version: v, digest: d }`.
        - Found **without** a Hatsu marker (e.g., manual or Git-connected deploy) → existing unversioned deployment (fail closed).
2. Aggregates per-project states into `Record<string, TargetState>` using the same partial-recovery contract as `NpmPublisher.snapshot` so `packages/core`'s `planPublish` works without core changes:
    - **Unmarked deployment guard (fail closed):** If any project has an existing deployment on `target` without a parseable `hatsu:release` version marker, return `{ exists: true }` (no `version`) for single-project, or include that project with no `version` in `resources` (and `{ exists: true }`) for multi-project, so `planPublish` rejects overwriting an unknown deployment.
    - Otherwise, record only **existing** projects in `versions` / `resources` (absent projects are omitted from `resources`, never emitted as versionless entries).
    - If no project exists on `target` → `{ exists: false }`.
    - **Exact target (`target === ctx.version`):**
        - **Digest integrity check (fail closed):** Whenever `ctx.artifactsDir` is available, compute each project's SHA-256 digest from the verified artifact manifest; if any project already has a deployment at `ctx.version` whose recorded `digest` is missing or differs from the artifact's digest, throw a digest-mismatch error immediately so an existing exact target can never be overwritten.
        - All projects exist at `ctx.version` (and matching digest when verified) → `{ exists: true, version: ctx.version, resources }` (`planPublish` emits `skip`).
        - Some projects exist at `ctx.version` (all with matching digest) and the remaining projects are absent (partial exact publish) → `{ exists: false, resources }` so `planPublish` emits `create`, and `publish()` deploys only the absent projects without touching existing immutable deployments.
        - Any project exists at a different version → `{ exists: true, version: nonCurrent[0], resources }` so `planPublish` fails closed with an exact-target version mismatch.
    - **Floating target (`target !== ctx.version`):**
        - All projects exist at `ctx.version` → `{ exists: true, version: ctx.version, resources }` (`planPublish` emits `skip`).
        - Some projects exist at `ctx.version` and the remaining projects are absent (partial first create) → `{ exists: false, resources }` (`planPublish` emits `create`; `publish()` deploys only the missing projects).
        - One or more projects exist at non-current version(s) → `{ exists: true, version: nonCurrent[0], resources }` containing only the existing projects' `{ version, digest }` (absent projects omitted from `resources`). `planPublish` checks forward-only across every existing project in `resources`, rejects backward moves, and emits `move`; `publish()` skips projects already at `ctx.version` with matching `digest` and deploys both older and absent projects.

#### `publish(ctx, plan)` (credentialed job)

1. If `ctx.dryRun` is `true`, performs no writes and returns planned `PublishResult[]` without calling write endpoints.
2. Reads static files **exclusively** from the verified `files` list in `<ctx.artifactsDir>/hatsu.artifacts.json` (already digest-verified by `hatsu publish` via `checkArtifactManifest`), selecting only entries under `cloudflare-pages/<project.name>/` and rejecting any extra/unlisted files present in that directory before upload. Computes each project's expected SHA-256 digest from those verified files.
3. **Immutability & digest preflight (before any write):** Before issuing any upload or deployment call, inspects the current deployment state for every planned target and project:
    - If **any** project already has a deployment at `ctx.version` (on an exact target or a floating target) whose recorded `digest` is missing or does not match the project's computed artifact digest, fail immediately before any deployment is created. Never overwrite an existing `ctx.version` deployment with different content.
4. For each entry in `plan`:
    - If `entry.action === "skip"` → records `{ target: entry.target, action: "skip" }` and does nothing.
    - If `entry.action === "create" | "move" | "retry"`:
        - For each `project` in `options.projects` (skipping projects that already have `version === ctx.version` with matching `digest` on that target; only deploying absent projects on exact targets, or absent/older-version projects on floating targets):
            1. `GET /accounts/{account_id}/pages/projects/{project.name}/upload-token` → upload `jwt`.
            2. Hash every static asset file using Cloudflare Pages' BLAKE3 Direct Upload hash (`blake3(base64(bytes) + extWithoutDot)` truncated to 32 hex chars), excluding special control files (`_headers`, `_redirects`, `_routes.json`).
            3. `POST /pages/assets/check-missing` with `{ hashes }` (Bearer `jwt`) → missing hashes.
            4. Chunk missing files into batches (respecting Cloudflare's per-request payload budget, e.g. ≤ 30 MiB encoded / ≤ 1000 files per request) and `POST /pages/assets/upload` (Bearer `jwt`) with `{ key, value, metadata: { contentType }, base64: true }`.
            5. `POST /pages/assets/upsert-hashes` with all asset `{ hashes }` (Bearer `jwt`).
            6. `POST /accounts/{account_id}/pages/projects/{project.name}/deployments` (Bearer `CLOUDFLARE_API_TOKEN`) as `multipart/form-data`:
                - `manifest`: JSON object `{ "/index.html": "<hash>", ... }`
                - `branch`: resolved branch name
                - `commit_message`: Hatsu release marker (`hatsu:release version=... digest=...`)
                - `commit_dirty`: `"false"`
                - `_headers`, `_redirects`, `_routes.json` as multipart files when present in the artifact directory.
            7. Record the returned deployment `id` and `digest` in `PublishResult` (and `resources[project.name]`).
5. Note on multi-target deduplication: When a channel publishes both an exact target (`1.2.3`) and a floating target (`production`) in the same run, Cloudflare's `/pages/assets/check-missing` returns `[]` for the second target because all asset hashes are already cached — only the lightweight `POST /deployments` call repeats.

#### `inspect(ctx, version)` (read-only)

1. Determines the expected target(s) for `ctx.channel` via `publishTargets(version, ctx.channel, this.id)`.
2. Queries deployments for each project and checks that every project has a successful (`deploy/success`) deployment for `version` (exact target at `version`, or — when `exact: false` — at least one channel target at `>= version` with exact match for `version`).
3. When `options.verifyUrl === true`, also issues a `HEAD` (fallback `GET`) against each verified deployment's `url` and records a problem if the response is not HTTP `2xx`/`3xx`. This ensures the standalone `hatsu post-verify` CLI command (`apps/cli/src/post-verify.ts`, which calls `publisher.inspect(...)`) enforces `verifyUrl` as well.
4. Returns `{ complete: problems.length === 0, problems }`.

#### `postVerify(ctx, results)` (read-only)

1. For each non-skipped deployment created/moved in `publish` (when invoked in-process after `publish` or by the conformance harness):
    - Polls `GET /accounts/{account_id}/pages/projects/{project.name}/deployments/{id}` until `latest_stage.name === "deploy"` and `latest_stage.status === "success"`, failing on `"failure"` / `"canceled"` or timeout.
    - If `options.verifyUrl === true`, runs the same `HEAD` (fallback `GET`) `2xx`/`3xx` check against the deployment's `url`.

### 5. CLI & GitHub Actions integration

1. **CLI registry (`apps/cli/src/publishers.ts`):** Instantiate `CloudflarePagesPublisher` for `adapter === "cloudflare-pages" || adapter === "builtin/cloudflare-pages"`.
2. **Option validation (`apps/cli/src/validate-options.ts`):** Register `validateCloudflarePagesOptions` in `PUBLISHER_VALIDATORS`.
3. **Build command + adapter hook (`apps/cli/src/build.ts`):** Currently `runBuildCommand` skips `publisher.build(context)` whenever a publisher declares a `build` command array (`if (builds.some((build) => build.id === publisher.id)) continue;`). Update `runBuildCommand` so that after running a publisher's configured `build` command (e.g. `["bun", "run", "build:sites"]`), it still invokes `publisher.build(context)` for adapters that package repo build outputs into `artifactsDir` (or only skips when the command itself already wrote the publisher's files into `out`), ensuring both site compilation and artifact staging run together.
4. **GitHub environments (`packages/adapters-github/src/environments.ts`):** Add `hasCloudflarePagesPublisher(config)`; when true, include `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the `publish` environment's `expectedSecrets` with clear setup hints.
5. **GitHub workflows (`packages/adapters-github/src/workflow.ts`):** When `hasCloudflarePagesPublisher(config)` is true, add to the `publish` job's `env` (in both `publishWorkflow` and `scheduledWorkflow`):
    ```yaml
    CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
    CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
    ```
    No extra setup steps or CLI installs are added to the credentialed job.

---

## Worked example

### Config (`hatsu.config.ts`)

```ts
import { cloudflarePagesPublisher } from "@hatsu-js/publisher-cloudflare-pages";

channels: [
    {
        name: "stable",
        rank: 1,
        preRelease: null,
        supports: ["patch", "minor", "major"],
        targets: {
            pages: { exact: true, tag: "production" },
        },
    },
    {
        name: "rc",
        rank: 2,
        preRelease: "-rc.N",
        supports: ["patch", "minor", "major"],
        targets: {
            pages: { exact: true, tag: "next" },
        },
    },
],
publish: {
    enabled: true,
    publishers: [
        cloudflarePagesPublisher({
            id: "pages",
            order: 2,
            build: ["bun", "run", "build:sites"],
            options: {
                projects: [
                    { name: "acme-docs", dir: "apps/docs/dist", branchMap: { production: "main" } },
                    { name: "acme-web", dir: "apps/web/dist", branchMap: { production: "main" } },
                ],
                postVerify: true,
            },
        }),
    ],
},
```

### Scenarios the implementation must handle

1. **Happy path (`v1.2.0` on `stable`):**
    - `build` copies `apps/docs/dist` and `apps/web/dist` into `<out>/cloudflare-pages/{acme-docs,acme-web}/` and hashes them into `hatsu.artifacts.json`.
    - `snapshot` queries `["1.2.0", "production"]`: `"1.2.0"` → `{ exists: false }`; `"production"` (mapped to `"main"`) → `{ exists: true, version: "1.1.0", resources: { "acme-docs": { version: "1.1.0" }, "acme-web": { version: "1.1.0" } } }`.
    - Core `planPublish` produces `[{ target: "1.2.0", action: "create" }, { target: "production", action: "move" }]`.
    - `publish` uploads missing assets once, creates `"1.2.0"` preview deployments for both projects, then creates `"main"` production deployments for both projects (with `check-missing` returning `[]` on the second deploy).
    - `postVerify` confirms both deployments reach `deploy/success`.

2. **Complexities (idempotent retry after partial failure):**
    - Suppose `acme-docs` succeeds on `"production"` (`1.2.0`), then `acme-web` hits a 502 error.
    - Re-running `hatsu publish` sees `acme-docs` at `1.2.0` and `acme-web` still at `1.1.0` on `"production"`.
    - Core plans `move` for `"production"`; `publish` skips `acme-docs` (already at `1.2.0` with matching digest) and deploys only `acme-web`.
    - Re-running a third time converges to all `skip`.

3. **Edge cases & failure paths:**
    - **Backward move:** Re-running `v1.1.0` when `"main"` is already at `1.2.0` fails in `planPublish` before any write.
    - **Foreign deployment on target branch:** If someone manually deployed to `"main"` without a `hatsu:release` marker, `snapshot` returns `{ exists: true }` without `version`, and `planPublish` fails closed rather than guessing.
    - **Missing credentials:** Missing `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID` fails immediately with a clear error before any network call; token value is never logged or included in error messages.
    - **Oversized file (> 25 MiB) or escaping symlink:** Rejected during `build` with the offending file path.
    - **Cloudflare API 4xx/5xx / rate limit (429):** Non-2xx responses surface Cloudflare's `errors[].message` cleanly; `dryRun: true` never sends any `POST` write request.

---

## Alternatives rejected

1. **`wrangler` CLI via `CommandRunner`:**
    - _Pros:_ Official Cloudflare tool, handles Direct Upload internals and Pages Functions (`_worker.js`).
    - _Cons:_ Requires installing a pinned `wrangler` (plus `workerd`/native deps) inside the credentialed `publish` job, enlarging the supply-chain surface of the only job holding secrets. Rejected in favor of zero-CLI `fetch` for static sites.
2. **Custom `exec` publisher:**
    - _Pros:_ Keeps Cloudflare logic outside Hatsu core.
    - _Cons:_ The `exec` adapter is not yet implemented, and every repo would have to re-implement Direct Upload, snapshot parsing, secret wiring, and CI generation.
3. **Single-project options (`projectName`, `dir`) only:**
    - _Pros:_ Slightly flatter config for single-site repos.
    - _Cons:_ Diverges from `npm.packages` and `oci.images`, forcing monorepos with docs + marketing + app sites to duplicate publisher entries and channel target maps.
4. **Embedding a `/.well-known/hatsu-release.json` file in deployed sites for version tracking:**
    - _Pros:_ Readable via public HTTPS without API pagination.
    - _Cons:_ Mutates user static artifacts, can be broken by SPA rewrite rules (`/* /index.html 200`), and breaks CDN/cache expectations. Using Cloudflare's `commit_message` metadata keeps static output untouched.

---

## Failure modes & rollback

| Failure                                        | Guard                                                                                                                          | Recovery / Undo                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Secret leaked in logs or errors                | Never interpolate `CLOUDFLARE_API_TOKEN` into error strings; redact in error formatting                                        | Rotate token in Cloudflare dashboard and GitHub environment secrets                                   |
| Partial multi-project deploy                   | Per-project idempotency check (`version` + `digest`) on retry; `previousRelease` + `inspect` block next release until repaired | Re-run `hatsu publish` within `retryWindowHours`, or record abandonment if unrecoverable              |
| Bad static site promoted to production         | Exact target preview deployment (`1.2.3`) + `postVerify` check; Cloudflare retains previous immutable deployments              | Roll back in Cloudflare Pages dashboard/API to previous deployment ID, or cut a forward patch release |
| Asset hash mismatch / Direct Upload API change | Pinned pure-JS BLAKE3 implementation + early spike against live Cloudflare Pages                                               | Revert/fix adapter before release; feature is opt-in per `hatsu.config.ts`                            |

---

## Riskiest assumption & spike

Cloudflare's Direct Upload asset hashing (`blake3(base64(content) + extension)` truncated to 32 hex chars) and `multipart/form-data` manifest format are implemented inside `wrangler` rather than formally frozen as a versioned OpenAPI spec.

- **Dependency choice:** Node's `node:crypto` does not provide BLAKE3. Use a small, audited, zero-native-dependency pure-JS implementation (`@noble/hashes/blake3` pinned in the root catalog).
- **Spike results (verified against `cloudflare/workers-sdk` and local mock Cloudflare Pages server):**
    1. **BLAKE3 input encoding:** `blake3(base64(bytes) + extname(path).slice(1)).hex().slice(0, 32)` (no leading dot; empty string for extensionless files). Pure-JS `@noble/hashes/blake3.js` matched Wrangler's `hash-wasm` byte-for-byte across text (`index.html`), binary (`logo.png`), extensionless (`CNAME`), and multi-dot (`assets/app.min.js`) files.
    2. **Upload limits:** Max 25 MiB per file, 40 MiB / 2,000 files per `/pages/assets/upload` bucket (adapter uses a conservative 30 MiB / 1,000-file budget and refreshes the upload JWT on `401`).
    3. **Control files:** `_headers`, `_redirects`, and `_routes.json` are excluded from the asset `manifest` and attached as `FormData` `File` parts on `POST /deployments`.
    4. **Commit metadata:** `commit_message` has a 384-byte UTF-8 limit (Hatsu's marker is ~130 bytes) and round-trips through `GET /deployments` under `deployment_trigger.metadata.commit_message` alongside `deployment_trigger.metadata.branch`.
    5. **Live smoke:** Opt-in live E2E against a disposable Cloudflare Pages project remains gated by `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`.

---

## Testing & rollout

- **Pre-implementation live spike:** Validate the Direct Upload wire format (BLAKE3 asset hashing across text/binary/extensionless files, `upload-token` → `check-missing` → chunked `upload` → `upsert-hashes` → `deployments`, `_headers`/`_redirects`/`_routes.json`, and `GET /deployments` metadata) against a disposable Cloudflare Pages project.
- **Unit tests (`packages/publisher-cloudflare-pages/src/index.spec.ts`):**
    - Option validation (`validateCloudflarePagesOptions` / `parseCloudflarePagesOptions`) for valid, missing, unknown, and malformed fields.
    - `build`: directory copy, deterministic digest, symlink rejection, >25 MiB rejection.
    - `snapshot` & `inspect`: pagination early-stop, fail-closed on truncated `maxSnapshotPages`, `branchMap`, Hatsu marker parsing, fail-closed on unmarked deployments, multi-project `resources` aggregation against real `planPublish`, and `verifyUrl` in `inspect()`.
    - `publish`: fake `FetchLike` asserting exact Direct Upload call sequence (`upload-token` → `check-missing` → chunked `upload` → `upsert-hashes` → `deployments`), manifest-only uploads (rejecting extra files), digest-mismatch preflight failing before any write, skip-on-`skip`, partial retry idempotency, `dryRun` makes zero `POST` calls, and secret never appears in thrown errors.
    - `postVerify`: polling until `success`, failing on `failure`/timeout, optional `verifyUrl`.
- **CLI & CI integration tests:**
    - `apps/cli/src/validate-options.spec.ts`, `build.spec.ts` (configured `build` command + adapter `build(ctx)` hook), `publish.spec.ts`, and `post-verify.spec.ts` against a temp fixture repo and local mock Cloudflare HTTP server.
    - `packages/adapters-github/src/environments.spec.ts` and `workflow.spec.ts` covering `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` environment secrets and workflow env injection (and confirming they are omitted when no Cloudflare Pages publisher is configured).
- **Opt-in live E2E smoke test (gated by env vars):** Against a sandbox Cloudflare Pages project, run `1.0.0` create → `hatsu post-verify` → idempotent `1.0.0` re-run (`skip`) → modified `1.0.0` digest-mismatch rejection (zero writes) → `1.1.0` forward move → `1.0.0` backward-move rejection.
- **Rollout:** Additive and opt-in; existing configs without `adapter: "cloudflare-pages"` produce identical lockfiles and generated workflows.

---

## Resolved decisions

1. **First-time adoption on an existing Pages project — strict fail-closed in v1:** Keep `snapshot` strictly fail-closed when a target branch has a non-Hatsu deployment (no `allowUntrackedBaseline` bypass in `hatsu publish`). For bootstrapping brand-new projects or explicitly adopting an existing project's baseline, use the operator-run, idempotent `hatsu publisher init` command (see [`publisher-init.md`](publisher-init.md)).
2. **Branch mapping — explicit via `branchMap`:** Do not auto-map `production` or `latest` by querying `GET /projects/{name}` for `production_branch`. Explicit `branchMap` keeps target-to-branch behavior transparent in config and avoids an extra API round-trip per project.
3. **Commit SHA — read from `hatsu.artifacts.json` after verifying against `HEAD`:** `CloudflarePagesPublisher` reads `commitSha` from `hatsu.artifacts.json` (already written by `apps/cli/src/build.ts`) when present and omits `commit_hash` otherwise. Because the artifact digest covers only artifact files and not `hatsu.artifacts.json` itself, `apps/cli/src/publish.ts` must reject any manifest whose `commitSha` (when present) does not match the checked-out release commit (`HEAD`) on tag-triggered releases as well as scheduled releases. This keeps `PublishContext` unchanged in v1 without trusting an unverified manifest SHA.
