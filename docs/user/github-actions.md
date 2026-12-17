# Use GitHub Actions

This guide sets up the generated GitHub Actions workflows for a repository. The workflows split the release into four jobs: prepare the release data, push the branch and open the pull request, tag the merged commit, and publish. Each job gets only the permissions it needs.

## What you need

- A GitHub repository with Actions enabled
- A `hatsu.config.ts`, `hatsu.config.yaml`, or `hatsu.config.json` at the repository root
- git-cliff 2.14 and tags that match your group tag templates
- A single-file `hatsu.mjs` bundle that the runner can download
- The SHA-256 or SHA-512 integrity of that bundle

The bundle comes from a public GitHub release or any URL the runner can reach without repository secrets. The generated job downloads the bundle and verifies its integrity before it runs.

## Step 1: add the CI block

Add `ci` to the config. The `githubActions` preset sets most of it:

```ts
import { defineConfig } from "@hatsu-js/config";
import { githubActions, nodeLibrary } from "@hatsu-js/presets";

export default defineConfig(
    {
        repository: { forge: "github", owner: "acme", name: "my-lib" },
        engine: { adapter: "git-cliff" },
        ci: {
            adapter: "github-actions",
            node: "26",
            pin: "sha",
            cli: {
                version: "0.1.0",
                integrity: "sha256-...",
                url: "https://example.com/hatsu.mjs",
            },
            schedules: { tagReconcile: "*/15 * * * *" },
            options: { tagWaitWorkflows: ["CI"] },
        },
    },
    nodeLibrary({ name: "@acme/my-lib", dir: "." }),
    githubActions({ node: "26" }),
);
```

`ci.cli` is required for generation. `version` and `integrity` are required. `url` is optional and defaults to a GitHub release asset for that version.

`ci.pin` must be `sha`. The adapter rejects `tag`.

`ci.options.tagWaitWorkflows` is only needed when `tagging.wait.mode` is `ci-event`. It lists the workflow names whose completion schedules the tag job. Remove it and `ci.schedules.tagReconcile` when you use the default `poll` mode.

The full field list is in the [configuration reference](../config-schema.md#cicli).

## Step 2: resolve the lock

```sh
hatsu config resolve
git add hatsu.config.lock.json
git commit -m "chore: lock Hatsu config"
```

The generated workflows read the lock. Commit it with the config.

## Step 3: generate the files

```sh
hatsu ci generate --write
```

Expected output:

```text
wrote 5 generated files
```

The command writes five workflows and two composite actions (four workflows if `commits.ci.enabled` is `false`):

- `.github/workflows/release-pr.yaml`
- `.github/workflows/release-pr-sync.yaml`
- `.github/workflows/release-tag.yaml`
- `.github/workflows/release.yaml`
- `.github/workflows/commits.yaml`
- `.github/actions/hatsu-setup/action.yaml`
- `.github/actions/hatsu-fetch/action.yaml`

Commit the files.

## Step 4: review the generated workflows

The release PR workflow runs on `workflow_dispatch` and uses a matrix over the configured driver lines. It checks out the base commit, installs repository dependencies, runs `hatsu plan` or uses the dispatched version, runs `hatsu prepare`, and uploads the bundle, envelope, and PR body.

The push job downloads the data, runs `hatsu validate-bundle`, and pushes the release branch with `contents: write`. The open-pr job downloads the same data, validates it again, and opens the pull request with `pull-requests: write`.

The sync workflow runs on a push to the base branch, on a schedule, and on `workflow_dispatch`. It runs `hatsu pr sync` with `contents: write`, `pull-requests: write`, and `actions: write`. It creates a release PR when none is open, closes stale release PRs, deletes their branches, and dispatches the release PR workflow from the current base.

The tag workflow runs when a release PR merges. It waits for the required checks on the merge commit, creates the tag create-only, and dispatches the publish workflow at the tag. When `tagging.wait.mode` is `ci-event`, it also runs on `workflow_run` completions from the watched workflows, and `ci.schedules.tagReconcile` adds a scheduled `tag reconcile` job as the backstop. The event job accepts `push` and `merge_group` runs only.

The publish workflow runs on `workflow_dispatch` at the tag. It validates the ref, checks out the tag, runs `hatsu verify` and `hatsu build`, passes the artifacts to the publish job, and runs `hatsu publish` and `hatsu post-verify`.

For each scheduled channel (`trigger: "schedule"`), Hatsu also generates a privilege-split workflow (`.github/workflows/release-<channel>.yaml` by default, configurable via `ci.workflows.scheduled.<channel>`) triggered by `schedule` (`ci.schedules.channels.<channel>`) and `workflow_dispatch`. Because GitHub Actions `schedule` runs on the repository's default branch, `repository.baseBranch` must match the default branch for scheduled channels. Its untrusted `build` job verifies the base commit, plans the snapshot version, builds with `hatsu build --ephemeral`, and uploads content-addressed artifacts; its credentialed `publish` job runs in `release-<channel>` (or `ci.environments.publishByChannel.<channel>`) without installing repository dependencies.

The commits workflow (`commits.yaml`) runs on `pull_request` (`opened`, `edited`, `synchronize`, `reopened`) with `contents: read` only and no repository dependency install. It fetches the pinned `hatsu.mjs` bundle and verifies the pull request title (`--message`) and/or commit range (`--range`) against `commits` in `hatsu.config.lock.json`. You can require this check in branch rulesets instead of installing a third-party commit-linting bot.

The setup action installs Bun, the configured Node version, and git-cliff with `cargo-binstall` (versions can be overridden via `ci.tools`). It installs repository dependencies only when a job passes `install-dependencies: "true"`. The prepare and build jobs install dependencies and run any configured `ci.setup` action steps directly in those jobs (optionally narrowed with `jobs: ["prepare"]` or `jobs: ["build"]`). The push, open-pr, sync, tag, publish, and commits jobs do not install repository dependencies or reference `ci.setup` actions.

The fetch action (`.github/actions/hatsu-fetch/action.yaml`) is the single place that downloads the pinned `hatsu.mjs` bundle and verifies its SRI hash; every workflow job calls `uses: ./.github/actions/hatsu-fetch`.

Action SHAs can be overridden in `ci.actions` without hand-editing generated files. Run `hatsu ci update-pins` to resolve the latest full-SHA pins from GitHub, update `ci.actions` in `hatsu.config.ts`, then run `hatsu config resolve` and `hatsu ci generate --write`.

Every job declares its own permissions. The workflows set top-level `permissions: {}`. Every external action uses a full commit SHA. No `run:` block interpolates a GitHub expression.

## Step 5: create the environments

The generated workflows use three environments:

- `release-pr` for the push and open-pr jobs, and for the sync job
- `release-tag` for the tag jobs
- `release` for the publish job

Create these automatically with `hatsu ci setup` (requires repository admin access on your `gh` token):

```sh
hatsu --dry-run ci setup --reviewer <github-user-or-team>
hatsu ci setup --reviewer <github-user-or-team>
```

`hatsu ci setup` is idempotent: it creates missing environments, updates existing ones without wiping existing reviewers when `--reviewer` is omitted, adds branch (`baseBranch`) and tag (`v*`) deployment policies, and prints a JSON summary of what was created or kept plus any missing secrets (such as `NPM_TOKEN` for npm publishers). If you are a solo maintainer who merges release PRs and also approves deployments, pass `--no-prevent-self-review`.

Also enable **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create and approve pull requests** so `release-pr.yaml`'s `open-pr` job can open release PRs.

Environments alone are enough for the workflows to run and gate credentials. Repository rulesets (protecting `main` against force-push and protecting `v*` tags against deletion or rewrite) are optional defense-in-depth and are managed separately in repository settings.

The workflows use `GITHUB_TOKEN`. The publish job requests `id-token: write` for npm Trusted Publishing (OIDC) and `packages: write` for OCI registries. Once a package exists on npm, you can configure Trusted Publishing with npm 12+ (`npm login` first):

```sh
npm trust github <package> --file release.yaml --repo <owner>/<repo> --env release --allow-publish --yes
```

`--allow-publish` alone is sufficient for single-tag channels (`next`, `latest`) because Hatsu applies the primary dist-tag atomically on `npm publish`. No `NPM_TOKEN` secret is needed after Trusted Publishing is attached; for first-time package publishes or token auth, add `NPM_TOKEN` to the `release` environment (mapped to `NODE_AUTH_TOKEN`). Remove a permission when your publishers do not need it.

## Step 6: name the required checks

The tag job reads `tagging.requiredChecks` and waits for those check names on the merge commit. Use the names that already post on the base branch or merge queue:

```ts
tagging: {
    requiredChecks: [{ name: "CI Passed" }],
    wait: { mode: "poll", timeoutSeconds: 7200, intervalSeconds: 60 },
},
```

A check that only runs on `pull_request` cannot satisfy the tag gate. The check must post on the SHA that Hatsu tags.

When you watch a workflow name with `ci-event`, the event only schedules the tag job. `hatsu tag create` or `hatsu tag reconcile` re-reads the checks before it writes anything.

## Step 7: run a release

1. Push a conventional commit to the base branch. The sync workflow runs `hatsu pr sync` and dispatches the release PR workflow when no release PR is open.
2. The release PR workflow prepares the bump commit, pushes the release branch, and opens the pull request.
3. Review and merge the pull request.
4. The tag workflow waits for the required checks on the merge commit, creates the tag, and dispatches the publish workflow.
5. The publish workflow validates the tag, builds, and publishes.

If the base branch moves while a release PR is open, the sync workflow closes the stale PR, deletes its branch, and dispatches a new release PR from the current base. The one-commit shape and the changelog stay current.

## Step 8: check drift in CI

Run `hatsu ci check` in your own CI with the same pinned Hatsu bundle. The command fails when the committed workflows do not match the lock, when a file is missing, or when a security invariant regresses.

The check compares the setup action and the generated workflows with the lock, and it runs the security checks on the workflows. It does not need GitHub credentials.

## Current limits

The publish phase supports npm and OCI. `hatsu verify`, `hatsu build`, `hatsu stage`,
`hatsu smoke`, `hatsu publish`, and `hatsu post-verify` run in order. OCI publishers get a
buildx setup, a GHCR login, and `packages: write`; npm reads `NODE_AUTH_TOKEN`.

`ci.cli.url` must be reachable from the runner. The default points at the Hatsu repository; if that asset is private, host the bundle somewhere public or authenticated for the runner.

`ci-event` mode needs `ci.options.tagWaitWorkflows` and `ci.schedules.tagReconcile`. Without them, `hatsu ci generate` fails instead of emitting a trigger that watches nothing or a tag job with no backstop.
