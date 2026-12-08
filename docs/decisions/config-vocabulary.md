# Configuration vocabulary

Date: 2026-12-08
Status: accepted

## Context

Hatsu is runner- and forge-agnostic, but the first config draft leaked GitHub into policy
blocks: `releasePr.privilegeSplit.enabled`, `releasePr.sync.schedule`,
`releasePr.sync.markerPrefix`, `tagging.requiredChecks[].app`, and `approvalEnvironment`
duplicated between `tagging`/`publish` and `ci.environments`. A field that only makes sense
on one platform freezes that platform into the published config contract.

## Decision

- Policy blocks — `repository` identity, `engine` policy, `channels`, `versioning`,
  `releasePr`, `tagging`, `publish` — use platform-neutral vocabulary.
- Only `ci` and each adapter's `options` bag may name a runner or forge mechanism: cron
  syntax, check app filters, approval environments, marker storage.
- `releasePr` is a lifecycle role: the reviewable change that carries the bump (GitHub PR,
  GitLab MR, Gerrit CL), not a GitHub artifact.
- The privilege split and create-only tagging are invariants; they are not configurable.
- `releasePr` keeps `sync.maxAttempts`. The sync cadence lives in
  `ci.schedules.releasePrSync`; marker prefixes are adapter-internal.
- Required checks are names; `app` filtering belongs to the adapter.
- Approval environments live only in `ci.environments`.

## Consequences

- Adding a forge or runner adds `options`, not policy fields.
- The vocabulary is part of the published contract; renaming a policy key later is a
  breaking config change.
- `ci` is the one block where platform-specific syntax is expected and reviewed.
- Security invariants cannot be disabled per repository, so a compromised or careless config
  cannot turn off the privilege split.
