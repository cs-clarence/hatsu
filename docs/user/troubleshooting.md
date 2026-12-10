# Troubleshooting

Each section starts with the message you see, then the cause and the fix.

## `lock is stale; run hatsu config resolve`

The source file changed after the lock was written. Resolve and commit the new lock:

```sh
hatsu config resolve
git add hatsu.config.lock.json
git commit -m "chore: lock Hatsu config"
```

If the source changed only because of an environment value, check the `env` map in the lock. `RELEASE_CONFIG_*` values are part of the hash.

## `managed block "<section>" was edited by hand` or `is out of date; run hatsu config sync`

A `# @@hatsu-managed` block in `cliff.toml` no longer matches `hatsu.config.lock.json` or was edited manually between the markers. Re-sync and commit:

```sh
hatsu config sync
git add cliff.toml
git commit -m "chore: sync cliff.toml"
```

Keep hand-written settings outside the `# @@hatsu-managed:begin` / `# @@hatsu-managed:end` markers.

## `hatsu.config.local.ts is present; CI must not depend on a local override`

A development override exists in the checkout. Remove it or move it outside the repository. `hatsu config check` fails while the file exists, because a local override must never reach CI.

To use an override locally, resolve a separate development lock:

```sh
hatsu config resolve --local --out hatsu.config.dev.lock.json
```

Do not commit that file.

## `no config found` or `found multiple configs`

Hatsu discovers exactly one of `hatsu.config.ts`, `hatsu.config.yaml`, and `hatsu.config.json`. Keep one file at the repository root. Delete the others instead of relying on precedence.

## `ci is not configured` or `ci.cli is required to generate workflows`

Add the `ci` block and the `cli` pin:

```ts
ci: {
    adapter: "github-actions",
    cli: { version: "0.1.0", integrity: "sha256-..." },
},
```

`integrity` is the SRI of the exact bundle at `cli.url`. If you rebuild the bundle, update the integrity.

## `GitHub Actions workflows pin every action by full SHA`

Set `ci.pin` to `"sha"`. The adapter rejects `"tag"` because the generated workflows must pin every external action by commit.

## `tagging.wait.mode is ci-event; set ci.options.tagWaitWorkflows`

Event mode needs the workflow names to watch:

```ts
ci: {
    adapter: "github-actions",
    options: { tagWaitWorkflows: ["CI"] },
},
```

Without the list, `hatsu ci generate` fails instead of emitting a trigger that watches nothing.

## `generated file is stale; run hatsu ci generate --write`

The committed workflows do not match the lock or the generator. Regenerate and commit:

```sh
hatsu ci generate --write
git add .github
git commit -m "chore: regenerate Hatsu workflows"
```

Run `hatsu ci check` before you commit. It also reports missing files and security regressions.

## `git-cliff failed` or `git-cliff: command not found`

The prepare job installs git-cliff with `cargo-binstall`. Locally, install it the same way:

```sh
cargo binstall git-cliff@2.14.2 --no-confirm
```

If git-cliff runs but fails, read its stderr. A tag pattern that does not match the line's tags is the usual cause.

## `There is nothing to bump`

git-cliff found no release-triggering commit after the line's last tag. Add a `feat`, `fix`, or other release-triggering commit, or use an explicit version.

## `0.1.0 is not newer than the current version 0.1.0`

No commit after the last tag triggers a release, or the tag pattern does not match the line's tags. Add a release-triggering commit, or use an explicit version:

```sh
hatsu plan --channel stable --mode explicit --base 0.2.0
```

Check the group `tag` template. Hatsu turns it into a git-cliff `--tag-pattern`. A `v{{version}}` template matches `v0.1.0`; a `{{groupBaseName}}-v{{version}}` template matches `tooling-v0.1.0`.

## `prepare produced no changed files`

The requested version already matches every configured file, or the file list points at the wrong paths. Check `versioning.groups[].files` and the current version in the manifest. A release still needs at least one changed file to make a commit.

## The changelog is empty or has the wrong commits

The changelog scope comes from `changelog.scope`, or from the group's file directories when no scope is set. If the scope is wrong, git-cliff finds no matching commits. Check `changelog.scope` and the group `files`. The tag pattern must also match the line's tags.

## `unknown or unregistered channel for <version>`

The version does not match a configured channel. Check `channels[].preRelease` and the version. A stable version needs a channel with `preRelease: null`. A pre-release version needs the matching pre-release channel.

## `required checks did not pass before timeout` or `required checks failed on <sha>`

The check names in `tagging.requiredChecks` do not match the checks on the commit, or a check failed. `hatsu tag create` may report `required checks are <verdict> on <sha>` for the same cause.

- Confirm the exact names on the merge commit, not on the pull request head.
- Confirm the checks post on the base branch or merge queue. A check that only runs on `pull_request` cannot satisfy the gate.
- Set `allowSkipped: true` only for a check that may skip.
- Increase `tagging.wait.timeoutSeconds` when the check takes longer than the default hour.

## A tag already exists at another commit

Tags are create-only. A tag with that name points at another commit. Do not move it. Prepare a new version and create a new tag.

## `gh ... failed` or `git push failed`

The forge command did not authenticate or the token lacks a scope.

- Set `GITHUB_TOKEN` or `GH_TOKEN` in the environment.
- The push job needs `contents: write`.
- The pull request job needs `pull-requests: write`.
- The tag job needs `contents: write`, `checks: read`, and `actions: write`.
- The sync job needs `contents: write`, `pull-requests: write`, and `actions: write`.

Run the command with `--dry-run` to confirm the decision before you change permissions.

## `Hatsu integrity mismatch` in a workflow

The downloaded bundle does not match `ci.cli.integrity`. Rebuild the bundle, compute its SRI, update `ci.cli.integrity`, resolve the lock, and regenerate the workflows.

## `bundle hash does not match the envelope` or `envelope config hash does not match the lock`

The bundle or the lock changed after `hatsu prepare`. Prepare the release again from the same base commit. Do not edit the bundle or the envelope by hand.

## A release PR is closed and a new one appears

The sync workflow closes a stale release PR, deletes its branch, and dispatches a new release PR from the current base. This is expected when the base branch moved. The new PR carries the same version and a fresh bump commit.
