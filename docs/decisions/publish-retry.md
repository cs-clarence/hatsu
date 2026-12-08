# Publish retry window and abandonment ledger

Date: 2026-12-09
Status: accepted

## Context

Hatsu refuses a new stable release when the previous stable is incomplete. Without a bounded
retry window and a reviewed way to abandon a release, a permanently incomplete version would
deadlock every later release.

## Decision

- `publish.checks.retryWindowHours` defaults to **48**. The `Runtime` port supplies time so tests
  can advance it.
- The existing `publish.checks.abandonmentFile` holds reviewed entries of `{ version, reason }`.
  Versions are stable SemVer, unique, and have a non-empty reason.
- Completeness walks newest-first past abandoned versions and requires the first remaining release
  to be complete. An incomplete, non-abandoned previous stable is a hard refusal with the file
  and reason to record.
- A dry run performs the same completeness check but writes nothing and publishes nothing.

## Consequences

- A failed publish does not block the line forever after the window, but abandoning it is an
  explicit, reviewed act.
- The ledger is human-readable and version-controlled.
- The retry window is policy, not an adapter detail; the clock stays injectable.
