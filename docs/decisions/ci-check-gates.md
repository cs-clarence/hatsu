# Pre-existing CI checks as release gates

Date: 2026-12-08
Status: accepted

## Context

Repositories already run CI — bespoke workflows, dynamic matrices, reusable workflows, and
third-party statuses. Hatsu must not generate, discover, or replace that CI. It needs to gate
tagging and publishing on the results, and it must do so without knowing how those results
were produced.

## Decision

- Checks are **facts**: `Forge.checks(sha)` returns check runs and legacy commit statuses,
  normalized to `CheckRun { name, app, status, conclusion, completedAt }`.
- Requirements are exact names in `tagging.requiredChecks`. Hatsu never parses workflow YAML,
  never requires "job X of workflow Y", and never generates the jobs it waits for.
- The release PR's merge gate remains the forge ruleset. `tag wait` and `guard` re-check the
  commit being tagged, because an admin merge or a bypassed ruleset is not evidence.
- Verdict rules: an absent check is pending until `wait.timeoutSeconds`, then a failure; any
  pending run for a required name keeps the check pending; otherwise the latest completed run
  decides. Only `success` passes. `skipped` and `neutral` fail unless the requirement sets
  `allowSkipped: true`.
- The check must post on the SHA Hatsu waits for: push-to-main or a merge queue. A check that
  only runs on `pull_request` cannot satisfy the tag gate.
- The list is global in v0. Per-line gates (`groups[].requiredChecks`) are additive later.
- `publish.verify` may re-run commands on the tag commit, but it is not a substitute for
  reading the check results.

## Consequences

- Dynamic matrices need a stable gatekeeper check, as omni's `CI Passed` already provides.
- External statuses work where the forge exposes them; a gate with no API representation
  (for example a human approval) is out of scope.
- Timeouts are the failure mode: a missing or skipped check never silently passes.
- Adding per-line gates later does not change the model or the fact shape.
