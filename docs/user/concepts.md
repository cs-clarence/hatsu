# Concepts

This page explains why Hatsu works the way it does. Read it when you need to reason about a release, not when you need a command.

## One config, one lock

Hatsu treats the config as code and the release policy as data. You write `hatsu.config.ts` and resolve it once to `hatsu.config.lock.json`. The lock holds the resolved config, the allowlisted environment values, the source filename, and a SHA-256 hash of the canonical JSON.

Every command except `config resolve` reads the lock. The credentialed jobs never evaluate the TypeScript source. A config change produces a visible lock diff, and an execution phase reads the reviewed policy.

The trade-off is an extra generated file. A stale lock fails `hatsu config check`, so CI catches drift.

The lock exists because release jobs hold write tokens and OIDC credentials. Running repository code in those jobs would let a compromised dependency or hook change the release. Resolving the config in the untrusted phase keeps repository code away from the credentials.

See [configuration reference](../config-schema.md#the-lock) for the lock fields and [config-as-code](../decisions/config-as-code.md) for the decision.

## The release lifecycle

A release moves through five phases:

1. Plan the next version from the tags, the manifests, and the conventional commits.
2. Prepare one commit that carries the version bump and the changelog, then bundle it.
3. Validate the bundle without checking it out.
4. Push the release branch and open the release PR.
5. Merge the PR, wait for checks on the merge commit, create the tag, and publish.

Each phase is a separate command. The commands share the lock and the artifacts, not a long-lived process. That lets a CI job split the phases across jobs with different permissions and lets a person run a phase locally.

The version plan is a pure decision. The core reads tags and a detected version, applies the channel rules, and returns a version and a release kind. The engine supplies the detected version. The adapter supplies tags and the changelog.

## The privilege split

The release path crosses a trust boundary. Preparing a release runs repository code: engine commands, manifest refreshes, and build scripts. Pushing, tagging, and publishing hold write tokens and OIDC credentials.

Hatsu splits the path at that boundary. The prepare job has read-only permissions and produces data: a git bundle of one commit, an envelope, and a PR body. The push job has `contents: write` and runs only the pinned Hatsu bundle and workflow commands. It validates the data again and pushes only the release branch. The open-pr job has `pull-requests: write` and validates the data again. The tag job has `contents: write` and `actions: write`, re-reads the required checks, and creates the tag create-only. The publish job has the registry and OIDC permissions and an approval environment.

The setup action installs the tools the untrusted jobs need. Credentialed jobs pass `install-dependencies: "false"` and fetch only the pinned Hatsu bundle. A credentialed job never installs or runs repository code.

The generated workflows enforce these rules in YAML. `hatsu ci check` fails when a rule regresses.

See [architecture](../architecture.md) and [abstraction boundaries](../decisions/abstraction-boundaries.md) for the ports behind the split.

## Channels and version groups

A channel is a release line with a rank, accepted release kinds, and publisher targets. A stable channel has `preRelease: null`. A pre-release channel names a template such as `-rc.N`. The core computes the version and counter from the tags and the channel; the adapter does not decide the version.

A version group is a set of files that share a version. A driver owns the version and has a trigger, a tag template, and a version source. A follower copies a driver's version. This release keeps followers flat. A follower names one driver in `follows`.

The driver decides whether a release happens. A `paths` trigger releases when a changed path matches its include and exclude patterns. A `manual` trigger waits for an explicit version. The schema reserves `deps` and `changesets` triggers, but v0 does not implement their logic.

The tag template and the file list define what a release commit may change. The core derives which paths and lines a legal bump may touch from the config, and the bundle validator uses that shape. The manifest writer does not decide the shape.

See [design/versioning.md](../design/versioning.md) and [bump shape ownership](../decisions/bump-shape-ownership.md).

## Checks as facts

Hatsu does not run your CI and does not parse your workflows. It reads check runs and commit statuses from the forge and matches them by exact name.

A check is a fact with a name, an app, a status, a conclusion, and a completion time. An absent check stays pending until the wait timeout, then fails. A pending run for a required name keeps the check pending. The latest completed run decides. Only `success` passes. `skipped` and `neutral` fail unless the requirement sets `allowSkipped: true`.

The check must post on the SHA that Hatsu tags. A check that only runs on a pull request cannot satisfy the tag gate. A dynamic matrix needs a stable gatekeeper check.

See [CI check gates](../decisions/ci-check-gates.md).

## The bundle envelope

`hatsu prepare` writes a git bundle and a sidecar envelope. The bundle holds one commit on top of the base. The envelope records the version, line, channel, head, parent, body hash, bundle hash, config hash, and file list.

The envelope lets a credentialed job validate the data without checking out the repository or running the prepare code. `hatsu validate-bundle` checks the hashes, the parent, the message, the allowed paths, and the version-only diffs. The push and open-pr jobs run it again before they write to the forge.

See [release data](../decisions/release-data.md).

## Tags are create-only

A tag identifies one released version. Hatsu never moves or deletes a tag. `hatsu tag create` re-reads the required checks before it writes, and the forge API call is create-only. It reuses an existing tag at the same commit and fails when an existing tag points at another commit.

Hatsu tags a merge commit only after the required checks pass. A scheduled or event-driven reconcile creates a tag after a missed tag event. Duplicate events are harmless because tagging is create-only and publishing is idempotent.

See [tag wait triggers](../decisions/tag-wait-trigger.md).

## Publishing is append-only

A publish plan is forward-only. An exact version tag is immutable. A floating tag moves forward only when the new version is later than the current one. A publish that finds an existing version with matching integrity skips it; a version with different content fails instead of overwriting.

Hatsu handles a partial release with a completeness check and an abandonment ledger. The default retry window is 48 hours. After that window, an incomplete release needs a reviewed `{ version, reason }` entry instead of blocking the pipeline forever.

The npm and OCI publishers work with the full publish phase: build, stage, smoke, publish, and
post-verify. The previous-release check reads the abandonment ledger and uses the retry window
to tell you whether to retry or to record an abandoned version.

See [publish retry](../decisions/publish-retry.md) and [publisher contract](../design/publisher-contract.md).

## Status and limits

v0 is pre-release. v0 supports:

- GitHub as the forge
- git-cliff as the version and changelog engine
- Node and Bun repositories
- the local plan, prepare, validate, guard, verify, build, stage, smoke, publish, post-verify, push, PR, tag, commit verify, and hooks commands
- the npm (OIDC Trusted Publishing), OCI, and `github-release` publishers
- lossless manifest sync across JSON, JSONC, YAML, TOML, and XML (`.xml`, `.csproj`, `.props`, `.targets`, `.nuspec`) with dotted `field` paths
- generated GitHub Actions workflows (including `commits.yaml`), composite actions, environment setup (`ci setup`), and action SHA pin resolution (`ci update-pins`)
- the config lock, `cliff.toml` managed-block sync, and drift checks

Not implemented yet:

- plugin loading at runtime
- other forges and engines
- per-line required checks and follower chains
- scheduled channels, snapshots, and release trains
- Windows
- resource limits for files, PR bodies, tags, and artifacts

The release PR, tag, and publish pipeline is live and self-hosting on `cs-clarence/hatsu` with npm OIDC Trusted Publishing and GitHub Releases; live GHCR OCI rehearsals are still pending.
