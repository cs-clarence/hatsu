# Flat followers in v0

Date: 2026-12-08
Status: accepted

## Context

A release line is a driver plus its followers. `follows` could name any group, allowing chains
(follower of a follower) with cycle detection, or only a driver. Every follower in a line
already receives the driver's version, so nesting groups adds no versioning behaviour; it only
expresses grouping, and it complicates validation and error messages.

## Decision

- v0 is **flat**: `follows` must name a `driver`. A follower cannot follow another follower.
- A release line is a driver plus its direct followers, derived from `follows`.
- Follower chains are deferred, not removed from the model; relaxing the rule later is a
  non-breaking config change.

## Consequences

- Validation is simpler: resolve `follows`, check the target's role, and reject chains with a
  specific message.
- A line is always one level deep, so version propagation and line membership are obvious.
- Repositories that want grouping above a driver can use `after` for publish order without
  changing version ownership.
- Enabling chains later requires an acyclic check and a graph walk, but no migration.
