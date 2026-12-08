# @hatsu-js/adapters-git

Local `Git` port implementation over the `CommandRunner`. It owns HEAD/rev-parse, ancestry,
tags, name-status changes, commit bundling, commit creation, and commit object reads. Remote
refs and PRs are the `Forge` adapter's job.

Dry-run commit/bundle calls fail closed; they are not used by `plan`.
