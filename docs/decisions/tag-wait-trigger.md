# Tag wait: polling and CI-completion triggers

Date: 2026-12-08
Status: accepted

## Context

`tag wait` polls the forge for the required checks. That is portable, but it holds a runner
and repeats API calls for the whole CI duration. A "callback" in a serverless CLI is not a
webhook to a daemon: it is an event that triggers the tag job. Both mechanisms must converge
on the same decision.

## Decision

- `tagging.wait.mode` is `poll` (default) or `ci-event`.
- `ci-event` is implemented by the CI adapter — GitHub `workflow_run` on the configured CI
  workflow, GitLab pipeline events, and so on. The watched workflow name is an adapter option
  (`ci.options`), not policy. The event only schedules the job; `tag create` re-verifies
  ancestry, required checks, and no-regression before writing anything.
- Event payloads are untrusted: pass only the SHA, never treat `conclusion` as a verdict, and
  never check out or execute the triggering run's code or artifacts.
- On GitHub, `workflow_run` is restricted to `push`/`merge_group` on the base branch. A
  `pull_request` run must not be able to trigger the credentialed job.
- A scheduled reconcile, `hatsu tag reconcile`, finds merged release commits without tags and
  re-runs the gate. It heals dropped, disabled, and duplicate events.
- Polling remains the mode for forges without an event source, non-Actions statuses, and
  local runs.
- Duplicate events are harmless: tagging is create-only and publishing is idempotent.

## Consequences

- Event mode saves runner minutes and latency, at the cost of a workflow-name coupling and a
  reconcile requirement.
- The mode is an adapter capability, not a core decision; the core verdict is unchanged.
- `ci-event` without a reconcile backstop is not considered safe.
- Non-GitHub forges get polling until their adapter can emit a completion trigger.
