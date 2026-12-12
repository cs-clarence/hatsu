## [v0.2.0-rc.8] - 2026-12-12

#### Bug Fixes
- (**git**) include stdout in GitError when stderr is empty - (262b1b2) - Clarence Manuel
- (**pr-sync**) drop sync marker when version is already merged and awaiting tag - (46db31c) - Clarence Manuel
## [v0.2.0-rc.7] - 2026-12-12

#### Bug Fixes
- (**pr-sync**) reconcile existing release PRs only by default (opt-in sync.autoOpen) - (7c4c661) - Clarence Manuel

#### Features
- (**ci**) support github-release and npm ci.cli sources plus github-release publisher - (1f96971) - Clarence Manuel
## [v0.2.0-rc.6] - 2026-12-11

#### Bug Fixes
- (**publish**) skip npm postVerify by default and guard pr-sync on untagged merged PRs - (1e5085e) - Clarence Manuel
## [v0.2.0-rc.5] - 2026-12-11

#### Bug Fixes
- (**publisher-npm**) increase postVerify propagation timeout to 300s - (ebf4cd4) - Clarence Manuel
## [v0.2.0-rc.4] - 2026-12-10

#### Bug Fixes
- (**publisher-npm**) poll postVerify to handle npm CDN propagation lag - (f398912) - Clarence Manuel
## [v0.2.0-rc.3] - 2026-12-10

#### Bug Fixes
- (**publisher-npm**) apply primary dist-tag atomically and resume partial multi-package publishes - (43cc89d) - Clarence Manuel
- (**git-cliff**) run detect and neutral changelog offline to avoid GitHub API rate limits - (2dc1418) - Clarence Manuel
- (**git-cliff**) return base X.Y.Z from detect when bumping from a pre-release tag - (9a2d084) - Clarence Manuel
## [v0.2.0-rc.2] - 2026-12-10

#### Bug Fixes
- (**publish**) skip previous-stable check for pre-releases and abandon bootstrap 0.1.0 - (22a7231) - Clarence Manuel
- (**ci**) gate release-tag approval behind read-only detect job - (f380fc9) - Clarence Manuel
- (**git-cliff**) allow initial_tag v-prefix when retrying untagged prefixed groups - (9dda769) - Clarence Manuel

#### Features
- (**publish**) add publish.checks.since baseline floor for existing repos - (3b7ac5e) - Clarence Manuel
## [v0.2.0-rc.1] - 2026-12-10

#### Bug Fixes
- (**ci**) filter release-pr matrix in a select job instead of job-level if - (fa82268) - Clarence Manuel
- (**ci**) run hatsu config and workflow checks after build - (05424a2) - Clarence Manuel
- (**prepare**) pass formatted tag to git-cliff and link PR compare to base SHA - (0364858) - Clarence Manuel
- (**prepare**) link PR compare URL to the release branch - (6e61ed0) - Clarence Manuel
- (**pr-sync**) scope maxAttempts to retries for the same base commit - (0e2a958) - Clarence Manuel
- (**ci**) run release-tag on base branch push and add tag reconcile --wait - (8ae1905) - Clarence Manuel

#### Features
- (**cli**) add commit verification, config sync, and hook install - (e061d1d) - Clarence Manuel
- (**ci**) add hatsu ci setup for GitHub Actions environments - (087325c) - Clarence Manuel
- (**ci**) generate PR title and commit verification workflow - (e00af3b) - Clarence Manuel
- (**ci**) deduplicate fetch action, add pin/tool overrides, and update pins - (677b20d) - Clarence Manuel
- (**ci**) add releasePr.defaultChannel and channel choice dropdown - (da9d4f2) - Clarence Manuel
- (**publish**) configure npm trusted publishing and bun workspace packing - (768c0cc) - Clarence Manuel
- (**prepare**) render Launchpad-style release PR body with git-cliff changelog - (1f3611b) - Clarence Manuel
- (**prepare**) include summary table and collapsible changed files in release PR body - (b34d8fc) - Clarence Manuel
- (**changelog**) resolve GitHub usernames via git-cliff remote.github - (00904eb) - Clarence Manuel
- (**config**) sync full cliff.toml from hatsu config and wire ts-package generator - (7aefef8) - Clarence Manuel
- (**changelog**) keep CHANGELOG.md forge-neutral and enrich GitHub PR descriptions - (d4b38b0) - Clarence Manuel
- (**config**) add releasePr.branchName template with {{lineBaseName}} - (0c08cd4) - Clarence Manuel
- (**config**) standardize nested adapter options and validateOptions contract - (605e0e0) - Clarence Manuel
