# Core model

The core is the part of Hatsu that **decides**. It has no I/O, no clock, no network, and no
repository code. It may use trusted supporting libraries for pure computation. Every function
takes facts plus policy and returns a decision or a list of problems. Adapters gather the facts
and apply the decisions; the orchestration layer composes the two.

This model is what credentialed jobs execute, which is why it is small, pure, and fully
unit-tested.

## Rules the whole core obeys

1. **Facts in, decisions out.** No core function reads a file, runs a command, or calls a
   registry.
2. **Expected failures are values, not exceptions.** A decision returns `Problems` so the
   caller can print every reason at once. Throwing is reserved for programmer errors.
3. **Fail closed.** Missing or unreadable facts are a problem, never "absent" or "fine".
4. **Deterministic.** Same inputs, same output; ordering is defined everywhere.
5. **Trusted libraries, no effects.** A dependency may help compute a decision; it may not
   perform I/O or bring in repository code.

## Values

Plain data with no policy beyond their own invariants.

| Concept       | Responsibility                                                                           | Not its job                 |
| ------------- | ---------------------------------------------------------------------------------------- | --------------------------- |
| `Version`     | Parse, validate, and order SemVer 2.0.0; expose `major`, `minor`, `patch`, `preRelease`. | Channel rules, tag syntax   |
| `ReleaseKind` | Classify a base version as `major`, `minor`, or `patch`.                                 | Whether a channel allows it |
| `Tag`         | A `Version` plus a prefix, parsed from and rendered to a ref (`v1.2.3`, `pkg-v1.2.3`).   | Which tag a line owns       |
| `Target`      | A publish destination name with mode `exact` or `floating`.                              | Whether it moves            |
| `Strategy`    | Reported classification `lockstep` / `independent` / `hybrid`, derived from roles.       | Being configured            |

## Policy entities

The repository's declarations, resolved from config. They carry no behavior; decisions
read them.

| Concept             | Responsibility                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `Channel`           | One row of release policy: rank, pre-release form, supported kinds, per-publisher targets, trigger and version scheme.                       |
| `ChannelRegistry`   | The ordered set of channels. Owns its invariants: one stable, unique names/ranks, rank order matching SemVer, only stable on `latest`/`X.Y`. |
| `VersionGroup`      | A set of files that share one version: role (`driver`/`follower`), version source, trigger, tag template, changelog, file specs, `after`.    |
| `ReleaseLine`       | A driver plus its followers, derived from `follows`. Scopes one version, one tag, one PR, one publish run.                                   |
| `Trigger`           | What makes a driver bump: `paths` (include/exclude), `manual`, later `deps`/`changesets`.                                                    |
| `FileSpec`          | Where a version lives: `manifest`, `pattern`, or `lockfile`, with its rewrite rule.                                                          |
| `PublishTarget`     | A channel's target spec for one publisher: `exact`, `tag`, `tags`, templated.                                                                |
| `AbandonmentLedger` | The reviewed list of releases that cannot be completed: version plus reason.                                                                 |

## Decisions

Pure functions. Each maps to one question the release flow asks.

| Concept              | Responsibility                                                                                                                                                                                          | Signature (shape)                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `VersionPlan`        | Choose the next version for a line: base from engine or explicit, channel validity, counter, no-regression, no-op refusal.                                                                              | `planVersion(line, channel, tags, detected \| explicit, current) → VersionPlan \| Problems` |
| `Counter`            | Next pre-release number for a line and base, compared as `BigInt`.                                                                                                                                      | `nextCounter(base, channel, tags) → bigint`                                                 |
| `ChangelogRange`     | The commit range a release covers: since the line's last stable, or last tag for a pre-release.                                                                                                         | `changelogRange(version, lineTags) → Range`                                                 |
| `BumpShape`          | The files, lines, and modes a legal bump commit may touch, derived from a group's file specs.                                                                                                           | `bumpShape(group) → BumpShape`                                                              |
| `BundleReport`       | Validate a prepare bundle: one ref, one commit, exact parent, headers, message, allowlisted paths, modes, version-only diffs.                                                                           | `checkBundle(bundle, shape, expected) → Problems`                                           |
| `VersionAgreement`   | The tag equals every manifest in the line, and the line's groups agree with each other.                                                                                                                 | `agreement(tag, versions) → Problems`                                                       |
| `CiVerdict`          | Any pending run for a required name is pending; otherwise the latest completed run decides. Failed is final, absent is pending; only `success` passes unless `allowSkipped` admits `skipped`/`neutral`. | `ciVerdict(runs, required) → passed \| pending \| failed`                                   |
| `PublishPlan`        | Turn target facts into `create` / `move` / `skip` / `retry`, forward-only and immutable-exact.                                                                                                          | `planPublish(channel, targets, states) → PublishPlan \| Problems`                           |
| `PublishOrder`       | Check declared publisher and package order is a topological order of internal dependencies.                                                                                                             | `publishOrder(groups, publishers) → Problems`                                               |
| `CompletenessReport` | Whether the previous stable release of a line is complete on content, walking past abandoned versions.                                                                                                  | `completeness(previous, facts, ledger) → Problems`                                          |
| `SyncPlan`           | For each stale release PR: close, delete, re-dispatch, reopen, restore, skip, or drop the marker — with the reason.                                                                                     | `syncPlan(openPrs, tags, markers) → Action[]`                                               |

## Facts

Data the adapters supply. Core never invents these.

| Concept            | Source                                                                    |
| ------------------ | ------------------------------------------------------------------------- |
| `TagListing`       | `git tag` (must include the tag under test, or fail)                      |
| `TargetState`      | `Publisher.snapshot`: `exists`, `version`, `digest`, optional `resources` |
| `CheckRun`         | `Forge.checks`: name, app, status, conclusion, completed time             |
| `ChangedFile`      | `Git.changes`: mode, status, path                                         |
| `ArtifactManifest` | Build output: file names and SHA-256, plus the set checks                 |
| `Marker`           | `Forge.markers`: sync-retry markers and their commit                      |

## Diagnostics

`Problems` is an ordered list of human-readable strings. Every decision that can refuse
returns one; the orchestration layer prints them all and exits non-zero. A single
diagnostic type keeps "why did this release stop" answerable from the log alone.

## How they compose

```
config ─► ChannelRegistry, VersionGroup ─► ReleaseLine
                                              │
   TagListing + engine detection ─────────────┤
                                              ▼
                                        VersionPlan
                                              │
                     FileSpec ─► BumpShape ───┤
                                              ▼
                                     Bundle ─► BundleReport
                                              │
                                       (credentialed push/tag)
                                              ▼
Tag + Channel ─► PublishTarget + TargetState ─► PublishPlan
                                              │
                                              ▼
                          results ─► CompletenessReport + AbandonmentLedger
```

## What is not core

- **Ports** are interfaces, not decisions.
- **Adapters** implement ports: files, processes, forges, registries.
- **Adapter plugins** are packages declared in `plugins`; orchestration namespaces their local
  adapter ids and loads them from the installed package. The core never loads package code,
  and a plugin cannot change a decision.
- **The config resolver** evaluates `hatsu.config.ts`; the resolved data is core, the
  evaluation is not.
- **CI workflow generation** is an adapter; the security invariants it must satisfy are
  checked by a core-provided list of problems.
- **The four phases** are orchestration: they only sequence `gather → decide → apply`.
