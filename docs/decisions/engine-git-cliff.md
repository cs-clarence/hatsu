# Engine: git-cliff

Date: 2026-12-09
Status: accepted

## Context

The first `VersionEngine` adapter used a repository-level release CLI. It worked for a single
release line, but two gaps blocked multi-line repositories and scoped changelogs.

The CLI returned a repository or package version on stdout. Per-line detection needed a package
flag, but a Hatsu line name is a config group name and does not always match the CLI's package
name. A commit outside the line could inflate the base version.

The CLI's changelog command rendered a commit range or a package tag. It had no path filter, so
`changelog.scope` failed closed. The default scope was not applied, so a follower changelog
included commits from other groups.

## Decision

- Use git-cliff as the built-in `VersionEngine`.
- `detect` runs `git-cliff --bumped-version` with a tag pattern derived from the group tag
  template and `--include-path`/`--exclude-path` from the line trigger.
- `changelog` runs `git-cliff --tag <version>` with the line tag pattern and scope. When the
  group has no `changelog.scope`, the adapter derives it from the group file directories.
- `engine.options.config` selects a `cliff.toml`; without it, git-cliff uses its built-in
  template.
- The generated setup action installs git-cliff with `cargo-binstall`, pinned to 2.14.2.
- The repository's own release config moves to `cliff.toml`; the previous engine is removed.

## Consequences

- Per-line detection and path-scoped changelogs work for multi-line repositories.
- git-cliff's default template uses emoji section headings. A repository can supply a
  `cliff.toml` to change the template.
- The generated workflow needs Rust and cargo-binstall. The Ubuntu runner includes Rust; the
  setup action installs cargo-binstall and git-cliff.
- The adapter does not verify commit messages; `verifyMessage` stays unimplemented.
- `engine.adapter` is `git-cliff`. Configs using another engine id must update it.
