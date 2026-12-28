# CLI reference

This page describes the commands and options in the current CLI. It is hand-written from the CLI help and command behavior; check `hatsu --help` when the two disagree. For a task-oriented guide, see [Configure Hatsu](configuration.md) and [Use GitHub Actions](github-actions.md).

## Global options

```text
hatsu [--dry-run] <command>
```

| Option              | Meaning                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `--dry-run`         | Run the same reads and decisions, print the planned effects, and do not write, push, tag, dispatch, or publish. |
| `-V, --app-version` | Print the CLI version.                                                                                          |
| `-h, --help`        | Print help for the command.                                                                                     |

`--dry-run` is global. Place it before the command.

Exit code `0` means success. Exit code `1` means the command reported a problem or an error. Commands print problems to stderr.

## `hatsu config`

```text
hatsu config <resolve|sync|check|validate> [options]
```

| Action     | Reads                          | Purpose                                                                                                             |
| ---------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `resolve`  | The config source              | Evaluate the source, canonicalize the result, and write the lock.                                                   |
| `sync`     | The lock                       | Project Hatsu-managed sections into external tool configs (such as `cliff.toml`) using `# @@hatsu-managed` markers. |
| `check`    | The config source and the lock | Fail when the lock is stale, invalid, a local override exists, or synced managed blocks have drifted.               |
| `validate` | The lock                       | Run semantic checks on the resolved data.                                                                           |

### `hatsu config resolve`

| Option         | Required | Meaning                                                 |
| -------------- | -------- | ------------------------------------------------------- |
| `--out <path>` | No       | Lock output path. Defaults to `hatsu.config.lock.json`. |
| `--local`      | No       | Merge `hatsu.config.local.ts`. Requires `--out`.        |

This command writes the lock file. With `--dry-run`, it prints the lock JSON and writes nothing.

The command reads one source file: `hatsu.config.ts`, `hatsu.config.yaml`, or `hatsu.config.json`. Having two present is an error.

### `hatsu config sync`

This command updates Hatsu-managed blocks inside external tool configs (for `git-cliff`, the `[remote.github]`, `[changelog]`, `[git]` including derived `tag_pattern`, and `[bump]` sections of `cliff.toml`) while leaving all hand-written settings intact. With `--dry-run`, it prints the synced file content and writes nothing.

### `hatsu config check`

This command makes no writes. It prints `lock is up to date` when the lock matches the source, no local override exists, and any Hatsu-managed blocks in external tool configs match the lock without hand-edits. Otherwise it prints each problem and exits `1`.

### `hatsu config validate`

This command makes no writes. It prints `lock is valid: <path>` when the lock passes the semantic checks. Otherwise it prints each problem and exits `1`.

## `hatsu commit`

```text
hatsu commit verify [file] [--message <text>] [--range <rev>]
```

Verifies commit messages or pull request titles against the `commits` rules in `hatsu.config.lock.json` (or default Conventional Commits if no lock is present). Pass a commit message file path (for a `commit-msg` git hook), `--message <text>` (for an inline message or PR title), or `--range <rev>` (for example `origin/main..HEAD` in CI).

## `hatsu hooks`

```text
hatsu hooks install [--command <cmd>]
hatsu hooks uninstall
```

Installs or removes a `# @@hatsu-managed` block in the repository's `commit-msg` hook (resolved via `git rev-parse --git-path hooks`) without clobbering existing hook logic. Pass `--command <cmd>` to override how the hook invokes Hatsu. Both subcommands respect `--dry-run`.

## `hatsu ci`

```text
hatsu ci <generate|check|setup|update-pins>
```

### `hatsu ci generate`

| Option    | Required | Meaning                            |
| --------- | -------- | ---------------------------------- |
| `--write` | No       | Write the generated files to disk. |

This command reads the lock and the `ci` block. Without `--write`, it prints a JSON object with `dryRun` and `files`. With `--write`, it writes five workflows and two composite actions (four workflows when `commits.ci.enabled` is `false`):

- `.github/workflows/release-pr.yaml`
- `.github/workflows/release-pr-sync.yaml`
- `.github/workflows/release-tag.yaml`
- `.github/workflows/release.yaml`
- `.github/workflows/commits.yaml`
- `.github/actions/hatsu-setup/action.yaml`
- `.github/actions/hatsu-fetch/action.yaml`

`ci.workflows` can change the workflow paths. The composite action paths are fixed.

With `--dry-run`, it prints the files and writes nothing.

### `hatsu ci check`

This command reads the lock, regenerates the files in memory, and compares them with the committed files. It also checks the security invariants:

- top-level `permissions: {}` and an explicit permission set on every job
- approval environments on credentialed jobs
- full commit SHAs on every external action
- no GitHub expressions in `run:` blocks
- no `pull_request_target`
- no repository dependency install or package script in a credentialed job
- no persisted checkout credentials in a credentialed job
- a `workflow_run` trigger that rejects runs other than `push` or `merge_group`

It prints each problem and exits `1` when a file is missing, stale, or unsafe. It prints `generated workflows are current` when all checks pass.

### `hatsu ci setup`

```text
hatsu ci setup [--reviewer <spec>...] [--no-prevent-self-review]
```

| Option                     | Required | Meaning                                                                                                |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------ |
| `--reviewer <spec>`        | No       | Required reviewer for approval environments (`user:<login>`, `team:<slug>`, or `<login>`). Repeatable. |
| `--no-prevent-self-review` | No       | Allow workflow actors to approve their own runs.                                                       |

Creates or updates the three GitHub Actions environments (`release-pr`, `release-tag`, `release`, or custom names from `ci.environments`) via `gh api`, adds branch/tag deployment policies, and prints JSON listing each environment (`created`, `updated`, or `would-create`), its policies (`created` or `existing`), reviewers, and any missing secrets (such as `NPM_TOKEN`).

Re-running is idempotent: existing environments and policies are preserved, and existing reviewers are kept when `--reviewer` is omitted. With `--dry-run`, it prints the plan without calling GitHub.

### `hatsu ci update-pins`

```text
hatsu ci update-pins
```

Queries GitHub (`gh api`) for the latest release tag and commit SHA of every pinned GitHub Action used by the generated workflows, and prints the resolved `ci.actions` map plus a per-action diff as JSON. Paste updated entries into `ci.actions` in `hatsu.config.ts`, then run `hatsu config resolve` and `hatsu ci generate --write`.

## `hatsu plan`

```text
hatsu plan --channel <name> [--line <name>] [--mode auto|explicit] [--base <version>]
```

| Option             | Required        | Meaning                                                                           |
| ------------------ | --------------- | --------------------------------------------------------------------------------- |
| `--channel <name>` | Yes             | Channel to plan.                                                                  |
| `--line <name>`    | No              | Plan only the given driver line instead of every driver line.                     |
| `--mode <mode>`    | No              | `auto` reads the conventional commits. `explicit` uses `--base`. Default: `auto`. |
| `--base <version>` | With `explicit` | Explicit base version.                                                            |

This command reads the lock, git tags, the configured manifests, and the engine. It runs `git-cliff --bumped-version` with the line's tag pattern and path scope in `auto` mode and writes nothing.

It prints a JSON object:

```json
{
    "plans": [
        {
            "line": "default",
            "version": "0.2.0",
            "base": "0.2.0",
            "kind": "minor",
            "channel": "stable",
            "counter": null
        }
    ],
    "problems": []
}
```

`plans` may be empty when no driver triggers, when the channel does not apply, or when a `manual` trigger skips. The command exits `1` when `problems` is non-empty.

## `hatsu prepare`

```text
hatsu prepare --version <version> [--line <line>] [--channel <name>] [--out-dir <dir>]
```

| Option                | Required | Meaning                                                                         |
| --------------------- | -------- | ------------------------------------------------------------------------------- |
| `--version <version>` | Yes      | Version to prepare.                                                             |
| `--line <line>`       | No       | Driver line. Required when the config has more than one driver with no default. |
| `--channel <name>`    | No       | Channel. Derived from the version by default.                                   |
| `--out-dir <dir>`     | No       | Artifact directory. Default: `.hatsu`.                                          |

This command reads the lock, git tags, the configured manifests, and the engine. It writes the new versions and changelog, creates one commit, and writes:

- `<out-dir>/release.bundle`
- `<out-dir>/hatsu.bundle.json`
- `<out-dir>/pr-body.md`

`CHANGELOG.md` is rendered with the forge-neutral template in `cliff.toml`. For GitHub repositories, `pr-body.md` includes a summary table (line, channel, version, tag, base commit, and targets), a GitHub-enriched changelog (with release-branch compare links, commit links, and hyperlinked `@username` authors), and a collapsible changed-files list.

The commit message defaults to `chore(version): v{{version}}` and comes from `releasePr.commitMessage`.

With `--dry-run`, it prints the line, version, channel, changed files, and problems. It does not write, commit, or bundle.

The command fails when it produces no changed files, when a channel does not accept the version, or when the engine cannot render the changelog.

## `hatsu validate-bundle`

```text
hatsu validate-bundle --bundle <file> --envelope <file> [--body <file>]
```

| Option              | Required | Meaning                |
| ------------------- | -------- | ---------------------- |
| `--bundle <file>`   | Yes      | Git bundle.            |
| `--envelope <file>` | Yes      | `hatsu.bundle.json`.   |
| `--body <file>`     | No       | PR body to hash-check. |

This command reads the lock and inspects the bundle without checking it out. It checks the envelope config hash, channel, bundle hash, body hash, head commit, file list, parent commit, message pattern, allowed paths, and version-only diffs.

It prints `bundle is valid` on success. On a problem, it prints each problem and exits `1`.

## `hatsu verify`

```text
hatsu verify --tag <tag> [--sha <sha>]
```

| Option        | Required | Meaning                             |
| ------------- | -------- | ----------------------------------- |
| `--tag <tag>` | Yes      | Release tag to verify.              |
| `--sha <sha>` | No       | Commit to verify. Defaults to HEAD. |

This command reads the lock and finds the driver line and version from the tag. It checks:

- the tag equals the driver tag template;
- the tag points at the checked-out commit;
- the commit is on the base branch;
- every manifest in the line carries the tag version;
- the required checks pass;
- no higher-ranked channel already has the same X.Y.Z;
- every `publish.verify` command succeeds.

With `--dry-run`, it still reads and checks, and prints the `publish.verify` commands instead of running them.

## `hatsu build`

```text
hatsu build --version <version> [--line <line>] [--tag <tag>] --out <dir>
```

| Option                | Required | Meaning                                          |
| --------------------- | -------- | ------------------------------------------------ |
| `--version <version>` | Yes      | Version to build.                                |
| `--line <line>`       | No       | Driver line. Required with more than one driver. |
| `--tag <tag>`         | No       | Release tag. Derived from the line by default.   |
| `--out <dir>`         | Yes      | Artifact output directory.                       |

This command reads the lock and runs each publisher's `build` argv with `{{outDir}}` rendered and `RELEASE_ARTIFACTS_DIR` set. It then writes `SHA256SUMS` and `hatsu.artifacts.json` into the output directory. `publish.artifacts.store` chooses `ci` or `dir`, and the manifest records the store id.

With `--dry-run`, it prints the commands and writes nothing. It fails when no build command produces a file.

## `hatsu guard`

```text
hatsu guard <tag>
```

This command is an alias for `hatsu verify --tag <tag>`. Use it in a publish job when the tag and ancestry guard should run as its own step.

## `hatsu push`

```text
hatsu push --bundle <file> --envelope <file>
```

| Option              | Required | Meaning              |
| ------------------- | -------- | -------------------- |
| `--bundle <file>`   | Yes      | Git bundle.          |
| `--envelope <file>` | Yes      | `hatsu.bundle.json`. |

This command reads the lock and the envelope. It unbundles into a temporary repository and pushes the release commit to `refs/heads/release/<version>` or `refs/heads/release/<line>/<version>`.

It uses `GITHUB_TOKEN` or `GH_TOKEN`. With `--dry-run`, it prints `{ branch, head, dryRun: true }` and does not push.

## `hatsu pr`

```text
hatsu pr <open|sync|check>
```

### `hatsu pr open`

| Option              | Required | Meaning              |
| ------------------- | -------- | -------------------- |
| `--envelope <file>` | Yes      | `hatsu.bundle.json`. |
| `--body <file>`     | Yes      | PR body.             |

This command reads the lock and the envelope. It opens a pull request from the release branch into the configured base branch. The title comes from `releasePr.prTitle`. If an open pull request already exists for the branch, it reuses it.

It uses `GITHUB_TOKEN` or `GH_TOKEN`. With `--dry-run`, the forge returns a synthetic pull request and makes no API call.

### `hatsu pr sync`

This command reads the lock, open pull requests, comment markers, tags, and the current base commit. It computes a sync plan and applies it:

- `dispatch` the release PR workflow with auto mode when no release PR is open
- `close` and `delete` a stale release PR and its branch
- `redispatch` the release PR workflow with the line, version, mode, and base
- `skip` a current PR
- `drop-marker` a retry marker for a tagged version

A stale PR stops after `releasePr.sync.maxAttempts` closed attempts for its branch; the command exits `1` and leaves the decision to an operator.

It prints the actions as JSON. With `--dry-run`, it prints the plan and makes no changes.

### `hatsu pr check`

| Option            | Required | Meaning                                                                  |
| ----------------- | -------- | ------------------------------------------------------------------------ |
| `--branch <name>` | Yes      | Pull request head branch name (matched against `releasePr.branchName`).  |
| `--inspect`       | No       | Also inspect dependency lines' publishers to confirm they are published. |
| `--no-publish`    | No       | Skip read-only publisher preflight checks.                               |

This command checks release PR preconditions before merge and tagging. Non-release branches exit `0` immediately. For release branches, it verifies:

- **`dependsOn` lines** (when declared): each dependency driver's current manifest version is tagged and an ancestor of `HEAD`, and with `--inspect`, each dependency's publishers report that version as complete.
- **Publisher preflight** (when `publish.enabled` is true and `--no-publish` is not set): runs `previousRelease` completeness checks, read-only `snapshot` + `planPublish` validation, and checks that npm packages with `provenance: true` already exist on npm. Publishers that require credentials absent from the PR environment (such as Cloudflare Pages) are skipped and reported in `skipped`.

## `hatsu tag`

```text
hatsu tag <wait|create|reconcile>
```

### `hatsu tag wait`

| Option                | Required | Meaning                                                      |
| --------------------- | -------- | ------------------------------------------------------------ |
| `--sha <sha>`         | Yes      | Commit to wait on.                                           |
| `--timeout <seconds>` | No       | Timeout override. Defaults to `tagging.wait.timeoutSeconds`. |

This command reads the lock and the forge checks. It polls until the required checks pass, fail, or time out. On success, it prints `checks passed on <sha>`.

With `--dry-run`, it checks once and exits `1` when the checks have not passed.

### `hatsu tag create`

| Option                | Required | Meaning                                                         |
| --------------------- | -------- | --------------------------------------------------------------- |
| `--version <version>` | Yes      | Version to tag.                                                 |
| `--sha <sha>`         | Yes      | Tag target.                                                     |
| `--line <line>`       | No       | Driver line. Required when the config has more than one driver. |

This command reads the lock, the required checks, and the tag template. It re-checks the required checks, creates the tag create-only, and dispatches the publish workflow when `ci.workflows.publish` is set. It reports an existing tag at the same commit as reused and fails when an existing tag points at another commit.

It prints `<tag>: created` or `<tag>: reused`. With `--dry-run`, it creates no tag and dispatches nothing.

### `hatsu tag reconcile`

| Option   | Required | Meaning                                                          |
| -------- | -------- | ---------------------------------------------------------------- |
| `--wait` | No       | Poll pending required checks until they pass, fail, or time out. |

This command reads the lock, merged pull requests, tags, and checks. It creates missing tags for merged release PRs whose checks pass, then dispatches the publish workflow. It prints one line per tag.

It exits `1` when a merged release PR's required checks fail, or when `--wait` times out before checks pass. Without `--wait`, pending checks are logged and do not fail the command. With `--dry-run`, it creates no tag, dispatches nothing, and reports pending or failed checks on stdout without exiting `1`.

## `hatsu stage`

```text
hatsu stage --version <version> [--line <line>] [--tag <tag>] --artifacts <dir>
```

This command pushes the images produced by `hatsu build` to their staging tags and records the
pushed digests in `hatsu.staged.json`. `publish` reads that file instead of rebuilding. With
`--dry-run`, it prints the publishers it would stage and writes nothing.

## `hatsu smoke`

```text
hatsu smoke --version <version> [--line <line>] [--tag <tag>] --artifacts <dir>
```

This command verifies the staged images still carry the release version label before any
target tag moves. It fails when a publisher has no staged reference.

## `hatsu publish`

```text
hatsu publish --version <version> [--line <line>] [--tag <tag>] --artifacts <dir> [--publisher <id>]
```

| Option                | Required | Meaning                                          |
| --------------------- | -------- | ------------------------------------------------ |
| `--version <version>` | Yes      | Version to publish.                              |
| `--line <line>`       | No       | Driver line. Required with more than one driver. |
| `--tag <tag>`         | No       | Release tag. Derived from the line by default.   |
| `--artifacts <dir>`   | Yes      | Artifact directory from `hatsu build`.           |
| `--publisher <id>`    | No       | Publish only this publisher.                     |

This command reads `hatsu.artifacts.json`, snapshots the registry, computes the core publish plan, and applies it in publisher order. It runs `postVerify` after the writes.

With `--dry-run`, it stops after the snapshot and plan, with no registry writes.

## `hatsu post-verify`

```text
hatsu post-verify --version <version> [--line <line>] [--tag <tag>]
```

This command inspects every publisher at the version and exits `1` when a publisher reports an incomplete release or cannot inspect.

## `hatsu publisher`

```text
hatsu publisher test --publisher <id> [--fixture <dir>]
```

This command prints the publisher's id, capabilities, and fixture path. It is a configuration diagnostic; the full custom-publisher conformance harness is still planned.

The generated publish workflow calls `verify`, `build`, `stage`, `smoke`, `publish`, and
`post-verify`. OCI publishers get a buildx setup and a GHCR login; npm publishers get
`NODE_AUTH_TOKEN`.

## Environment variables

| Variable           | Used by             | Meaning                                  |
| ------------------ | ------------------- | ---------------------------------------- |
| `GITHUB_TOKEN`     | `push`, `pr`, `tag` | GitHub token for git push and `gh`.      |
| `GH_TOKEN`         | `push`, `pr`, `tag` | Fallback GitHub token.                   |
| `RELEASE_CONFIG_*` | `config resolve`    | Allowlisted values recorded in the lock. |

## Files

| Path                                | Role                                                          |
| ----------------------------------- | ------------------------------------------------------------- |
| `hatsu.config.ts`, `.yaml`, `.json` | One config source.                                            |
| `hatsu.config.lock.json`            | Committed lock read by every command except `config resolve`. |
| `hatsu.config.local.ts`             | Optional development override, never committed.               |
| `.hatsu/`                           | Default `prepare` output directory.                           |
