# @hatsu-js/adapters-cocogitto

Cocogitto `VersionEngine` adapter.

- `detect` runs `cog bump --dry-run --auto` and returns the base `X.Y.Z` (or null when nothing
  warrants a bump).
- `changelog` renders a range through `cog changelog`.
- `verifyMessage` runs `cog verify`.

Per-line `cog bump` scoping is the remaining multi-line follow-up; single-line planning works
today.
