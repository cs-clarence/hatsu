# @hatsu-js/adapters-git-cliff

git-cliff `VersionEngine` adapter.

- `detect` runs `git-cliff --bumped-version` with the line's tag pattern and trigger paths, then
  returns the base `X.Y.Z` (or null when there is nothing to bump).
- `changelog` runs `git-cliff` with the line's tag pattern and changelog scope, then returns the
  rendered changelog.
- `engine.options.config` selects a `cliff.toml` instead of the built-in template.
