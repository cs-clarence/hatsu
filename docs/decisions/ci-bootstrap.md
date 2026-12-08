# CI bootstrap and post-publish hooks

Date: 2026-12-09
Status: accepted

## Context

A generated credentialed job must run Hatsu without installing the repository, and some
repositories need to trigger an existing workflow after publish. A tag created with
`GITHUB_TOKEN` does not trigger tag workflows, so the publish side needs an explicit hook.

## Decision

- **Hatsu bootstrap pin.** `ci.hatsu: { version, integrity }` records the CLI version and SRI.
  Generated workflows download the pinned single-file CLI bundle, verify the integrity, and run
  it with Node. The lock records the pin; `ci check` proves the workflow uses it. No repository
  install and no package-manager install are needed for Hatsu itself.
- **Post-publish dispatch.** `publish.after` is an array of argv command arrays, run after
  `post-verify` in the credentialed publish job. It reuses the command-hook pattern and can run
  `gh workflow run …` for a repository-specific workflow. A dry run prints the commands without
  running them.

## Consequences

- Credentialed jobs have a reproducible, hash-pinned Hatsu runtime.
- Repositories can hand off binary assets, schemas, or perf runs without a workflow-name DSL in
  policy.
- `publish.after` is trusted repository configuration; changes are reviewed like publisher hooks.
