# Publisher initialization & seeding (`hatsu publisher init`)

## Assessment

- **Kind:** Medium work (extends `Publisher` port in `packages/plugin-api`, adds `hatsu publisher init` in `apps/cli`, implements `init()` in `@hatsu-js/publisher-npm` and `@hatsu-js/publisher-cloudflare-pages`, adds tests and docs; reviewable in 3–4 steps).
- **Risk tier:** **High** — runs with operator registry/account credentials, creates remote resources (Pages projects, placeholder npm packages), and establishes the baseline state that `hatsu publish` enforces forward-only and immutability rules against.
- **Four questions:**
    - _What changes:_ Optional `init` capability and `init(ctx)` hook in `packages/plugin-api/src/index.ts`; new CLI command `hatsu publisher init` in `apps/cli/src/publisher-init.ts` and `apps/cli/src/cli/index.ts`; `init()` implementations in `packages/publisher-npm` and `packages/publisher-cloudflare-pages`. No changes to `packages/core`, `packages/schema`, or generated release CI workflows.
    - _Unknowns:_ Whether Cloudflare Pages allows creating a Direct Upload project without a Git repo and what minimal payload `POST /accounts/{account_id}/pages/projects` requires; how npm behaves when seeding a scoped package (`--access public`) under OIDC vs. granular tokens.
    - _Reversibility:_ High for the CLI/port before release; moderate once operators run it against live registries (placeholder `0.0.0` packages on npm cannot be unpublished after 72 hours, though they are harmless and superseded by the first real release).
    - _Collaborators / time:_ Single developer, 2–3 focused sessions.
- **Main unknowns:** Minimal `POST /pages/projects` payload for Direct Upload projects and `--access public` defaults for scoped npm packages.
- **Chosen next step:** Settle this design alongside [`publisher-cloudflare-pages.md`](publisher-cloudflare-pages.md), then implement the port + CLI command and wire each publisher adapter.
- **What would move this up to Large:** Automating external identity setup (e.g. programmatically configuring npm Trusted Publishers or Cloudflare custom domains/DNS records).

---

## Problem & constraints

Several registries have a bootstrap gap before Hatsu's automated `Release` workflow can publish for the first time — or whenever a monorepo adds a new package or site:

- **Cloudflare Pages:** A Pages project must exist before Direct Upload can deploy to it, and Hatsu's `snapshot()` fails closed when a target branch has an unmanaged (non-Hatsu) deployment.
- **npm:** npm Trusted Publishing (OIDC) can only be configured _after_ a package name exists on the registry, so new packages are commonly seeded once at `0.0.0` before the first automated release (which `NpmPublisher.snapshot` already anticipates).
- **Monorepo growth:** Adding a 4th package or 2nd static site to an existing `hatsu.config.ts` should require re-running one safe command, not manual one-off scripts.

Constraints:

- **Strictly idempotent:** Re-running `hatsu publisher init` with no config changes must perform **zero writes** and report every configured resource as `existing`. Adding one new resource to a multi-resource config must initialize only the new resource.
- **Operator-run only (never in automated `Release` CI):** Bootstrap credentials (such as project-creation scopes or an interactive npm login/token) must never be added to the automated `Release` workflow. `hatsu publisher init` parallels `hatsu ci setup`.
- **Fail-closed & non-destructive:** Never overwrite, delete, mutate `production_branch`, or downgrade existing packages, projects, or deployments.
- **Dry-run first:** `--dry-run` inspects live state and reports `would-create` / `existing` without issuing any write request.
- **Pure policy core:** `packages/core` remains untouched and free of I/O.

---

## Proposed design

### 1. Port contract (`packages/plugin-api/src/index.ts`)

Extend `PublisherCapabilities` with an optional `init` flag (defaults to `false` when omitted so existing adapters remain compatible):

```ts
export interface PublisherCapabilities {
    readonly build: boolean;
    readonly stage: boolean;
    readonly attest: boolean;
    readonly smoke: boolean;
    readonly inspect: boolean;
    readonly postVerify: boolean;
    readonly init?: boolean;
}
```

Add the initialization types and optional `Publisher.init` method:

```ts
export interface PublisherInitContext {
    readonly config: ReleaseConfig;
    readonly line: string;
    /** SemVer version used when seeding a missing package or baseline (default "0.0.0"). */
    readonly seedVersion: string;
    /**
     * Explicit opt-in to seed a Hatsu-marked baseline over an existing unmanaged resource
     * (for example, a Cloudflare Pages branch with a manual non-Hatsu deployment).
     * Defaults to false (fail closed).
     */
    readonly adoptBaseline: boolean;
    /** When true, inspect and report planned actions only; perform no remote writes. */
    readonly dryRun: boolean;
}

export type PublisherInitStatus = "created" | "seeded" | "existing" | "would-create" | "skipped";

export interface PublisherInitResourceOutcome {
    readonly resource: string;
    readonly status: PublisherInitStatus;
    readonly detail?: string;
}

export interface PublisherInitResult {
    readonly resources: readonly PublisherInitResourceOutcome[];
    /** Non-fatal operator follow-up instructions (e.g. configure npm Trusted Publisher). */
    readonly hints: readonly string[];
    /** Blocking errors; non-empty causes `hatsu publisher init` to exit non-zero. */
    readonly problems: readonly string[];
}

export interface Publisher {
    // ...existing hooks...
    init?(ctx: PublisherInitContext): Promise<PublisherInitResult>;
}
```

### 2. CLI command (`hatsu publisher init`)

Add `init` under the existing `publisher` command group in `apps/cli/src/cli/index.ts` (alongside `publisher test`), implemented in `apps/cli/src/publisher-init.ts`:

```sh
hatsu publisher init \
  [--publisher <id>] \
  [--line <name>] \
  [--seed-version <semver>] \
  [--adopt-baseline] \
  [--dry-run]
```

Behavior:

1. Reads `hatsu.config.lock.json` (matching all other Hatsu commands) and resolves `line` (auto-selected when there is a single driver group, otherwise `--line` is required).
2. Validates `--seed-version` (default `"0.0.0"`) with `parseVersion` from `@hatsu-js/core`; rejects invalid SemVer strings before calling any adapter.
3. Selects configured publishers for `line` in `order`, then `id` order (filtered by `--publisher <id>` when provided; fails if `--publisher` matches nothing).
4. For each selected publisher:
    - If `!publisher.capabilities.init || !publisher.init`, records `{ publisher: publisher.id, skipped: true, reason: "adapter does not support initialization" }` and continues.
    - Otherwise invokes `await publisher.init(ctx)` and collects `resources`, `hints`, and `problems`.
5. Prints a single structured JSON summary to stdout (mirroring `hatsu ci setup` and `hatsu post-verify`) and sets `process.exitCode = 1` if any publisher reported `problems`.

### 3. Per-adapter semantics

#### Cloudflare Pages (`@hatsu-js/publisher-cloudflare-pages`, `capabilities.init: true`)

For each `project` in `options.projects`:

1. **Determine expected `production_branch`:**
    - Inspect the `stable` channel's floating target(s) for this publisher (`spec.tag` / `spec.tags`, excluding template-only version targets) and resolve each with the same `project.branchMap?.[target] ?? target` rule used by `publish`:
        - Exactly one resolved branch → use it as `production_branch` (so an unmapped `tag: "production"` resolves to `"production"`, matching `publish`, rather than silently diverging to `baseBranch`).
        - Multiple distinct resolved branches on `stable` → fail closed with an ambiguous-production-branch problem.
        - No floating target configured on `stable` for this publisher → fall back to `config.repository.baseBranch`.
2. **Project provisioning (read-before-write):**
    - `GET /accounts/{account_id}/pages/projects/{project.name}`:
        - `404`:
            - `dryRun: true` → record `{ resource: project.name, status: "would-create" }`.
            - `dryRun: false` → `POST /accounts/{account_id}/pages/projects` with `{ name: project.name, production_branch }` → record `{ resource: project.name, status: "created" }`.
        - `200`:
            - If the existing project's `production_branch` differs from the expected `production_branch`, record a problem (`fail closed`; never silently mutate an existing project's production branch).
            - Otherwise record `{ resource: project.name, status: "existing" }`.
        - Any other non-2xx → fail closed with Cloudflare's `errors[].message`.
3. **Optional baseline seeding (for every configured floating target branch):**
    - Collect every static floating target across all channels eligible for `ctx.line` that target this publisher (excluding `{{version}}`/`{{X}}`/`{{X.Y}}` templates), resolve each via `project.branchMap?.[target] ?? target`, and deduplicate (always including `production_branch` if not already listed).
    - For each resolved `branch`, inspect deployments on `branch` (using the same read-only logic as `snapshot`, plus checking for an in-progress Hatsu-marked seed deployment):
        - Already has a successful deployment with a valid `hatsu:release` marker → record `{ resource: `${project.name}:${branch}`, status: "existing" }` (zero writes; never downgrade an existing Hatsu-managed version).
        - Already has an **in-progress** Hatsu-marked seed deployment on `branch` → in `dryRun`, record `existing`; otherwise poll until `deploy/success` (failing on `failure`/`canceled`/timeout) and record `existing` without creating a duplicate placeholder.
        - No deployment exists → in `dryRun`: `would-create`; otherwise upload a minimal static placeholder (`index.html`) tagged with `hatsu:release version=<seedVersion> line=<line> channel=init tag=init digest=<sha256>`, **poll until `latest_stage.name === "deploy"` and `latest_stage.status === "success"`** (failing on `failure`/`canceled`/timeout), and only then record `{ resource: `${project.name}:${branch}`, status: "seeded" }`. Waiting for `deploy/success` guarantees an immediate rerun observes the deployment in `snapshot` and performs zero writes.
        - Existing successful deployment **without** a `hatsu:release` marker:
            - `adoptBaseline: false` → record a problem explaining that an unmanaged deployment exists on `${project.name}:${branch}` and that re-running with `--adopt-baseline` will seed a Hatsu-marked baseline.
            - `adoptBaseline: true` → in `dryRun`: `would-create`; otherwise deploy the minimal Hatsu-marked baseline at `<seedVersion>`, poll until `deploy/success`, and record `{ resource: `${project.name}:${branch}`, status: "seeded" }`.

#### npm (`@hatsu-js/publisher-npm`, `capabilities.init: true`)

> **Reserved seed version:** On npm, published versions are immutable and `NpmPublisher.snapshot` treats an existing exact version as already published (`skip`). `--seed-version` (default `"0.0.0"`) is therefore **permanently reserved** for the placeholder and **must be strictly lower than the first planned release version** (never pass a real release version such as `1.0.0`).

For each `pkg` in `options.packages`:

1. **Read-before-write:** Run `npm view <pkg.name> version --json` (with `--registry` if configured).
    - Package exists (exit 0) → record `{ resource: pkg.name, status: "existing" }` (zero writes, even if the package is already beyond `seedVersion`).
    - Package not found (`E404` / `404 Not Found`):
        - `dryRun: true` → record `{ resource: pkg.name, status: "would-create" }`.
        - `dryRun: false` → create a temporary directory containing only a minimal `package.json` (`{ "name": pkg.name, "version": ctx.seedVersion, "description": "Initial Hatsu placeholder package" }`) with no scripts or repo files, and run `npm publish --ignore-scripts` (adding `--access public` for scoped `@scope/name` packages and `--registry` when configured).
        - Record `{ resource: pkg.name, status: "seeded" }` and add a hint: `"Configure npm Trusted Publishing (OIDC) for <pkg.name> before running automated releases."`.
    - Any other error (auth, network, 5xx) → fail closed and record a problem.

#### OCI & GitHub Releases (`capabilities.init: false`)

Neither registry requires pre-seeding (`ghcr.io` creates image packages on first push; GitHub Releases are created per tag). `hatsu publisher init` reports them as `skipped` without error.

---

## Worked example

### Scenario 1: Happy path (new monorepo with 2 Pages projects + 2 npm packages)

1. Operator runs `hatsu publisher init --dry-run`:
    - All 4 resources report `would-create`; zero write requests are sent.
2. Operator runs `hatsu publisher init`:
    - Cloudflare Pages creates `acme-docs` and `acme-web` (`created`) and seeds `0.0.0` on `main` (`seeded`).
    - npm publishes minimal `0.0.0` placeholders for `@acme/core` and `@acme/cli` (`seeded`) and prints OIDC Trusted Publisher setup hints.
3. Operator immediately re-runs `hatsu publisher init`:
    - All 4 resources report `existing`; **zero write requests** are issued.

### Scenario 2: Incremental growth (adding a 3rd site `acme-blog`)

1. Operator adds `{ name: "acme-blog", dir: "apps/blog/dist", branchMap: { production: "main" } }` to `hatsu.config.ts` and runs `hatsu config sync`.
2. Operator runs `hatsu publisher init --publisher pages`:
    - `acme-docs` and `acme-web` report `existing` (untouched).
    - `acme-blog` reports `created` + `seeded`.

### Scenario 3: Edge cases & failure paths

- **Existing Pages project with manual deployment on `main`:** `hatsu publisher init` reports the project as `existing` and fails closed on baseline seeding until the operator explicitly confirms with `--adopt-baseline`.
- **Existing Pages project with conflicting `production_branch`:** Fails closed with a clear mismatch message rather than mutating Cloudflare's project settings.
- **Invalid `--seed-version` (e.g. `not-a-semver`):** Rejected before any adapter runs.
- **Missing credentials (`CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`):** Fails immediately with a clear error; token values are never echoed in logs or errors.

---

## Alternatives rejected

1. **Auto-creating projects/packages inside `hatsu publish`:**
    - _Rejected_ because it requires granting broader provisioning credentials (e.g. account-level project creation or non-OIDC npm publish tokens) to the automated `Release` CI job, weakening Hatsu's least-privilege boundary.
2. **Separate adapter-specific CLI commands (`hatsu pages init`, `hatsu npm seed`):**
    - _Rejected_ because Hatsu's CLI is adapter-agnostic; routing through `Publisher.init` lets one command (`hatsu publisher init`) bootstrap every configured publisher in a repository consistently.
3. **Mutating existing `production_branch` or overwriting unmanaged deployments by default:**
    - _Rejected_ because silent mutation breaks idempotency and risks disrupting live production sites during onboarding.

---

## Failure modes & rollback

| Failure                                        | Guard                                                                         | Recovery / Undo                                                                                                                                   |
| ---------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Partial init across multiple projects/packages | Each resource checks existence before writing                                 | Fix the underlying error (e.g. token scope) and re-run `hatsu publisher init`; already-created resources report `existing`                        |
| Unintended write during onboarding             | `--dry-run` previews all `would-create` actions; `--adopt-baseline` is opt-in | Delete an unused Pages project in Cloudflare dashboard; npm `0.0.0` placeholder can be unpublished within 72h or left to be superseded by `0.1.0` |
| Secret leaked in error output                  | Never interpolate tokens into errors; redact known secret env vars            | Rotate the token in Cloudflare / npm                                                                                                              |

---

## Testing & rollout

- **Unit tests:**
    - `packages/publisher-cloudflare-pages/src/index.spec.ts`: `init()` with fake `FetchLike` covering `404 → create + seed`, second-run `200 → existing` (zero `POST` calls), `dryRun` (zero `POST` calls), `production_branch` conflict fail-closed, unmarked deployment fail-closed vs. `--adopt-baseline`, and token redaction.
    - `packages/publisher-npm/src/index.spec.ts`: `init()` with fake `CommandRunner` covering `E404 → seed 0.0.0` (with `--access public` for scoped packages and `--ignore-scripts`), existing package → `existing` (no `npm publish`), `dryRun`, and non-404 errors failing closed.
    - `apps/cli/src/publisher-init.spec.ts`: `--publisher` filtering, `--line` resolution, invalid `--seed-version` rejection, skipping adapters with `capabilities.init !== true`, and non-zero exit code when any adapter reports `problems`.
- **Rollout:** Purely additive and operator-invoked; existing `hatsu.config.ts` files, lockfiles, and generated CI workflows are unaffected.
