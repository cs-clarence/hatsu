## [v0.2.0-rc.1](https://github.com/cs-clarence/hatsu/compare/v0.1.0..v0.2.0-rc.1) - 2026-12-10

#### Bug Fixes
- (**ci**) filter release-pr matrix in a select job instead of job-level if - ([fa82268](https://github.com/cs-clarence/hatsu/commit/fa822685843c9b86b0d1c986763101e2512108b3)) - Clarence Manuel
- (**ci**) run hatsu config and workflow checks after build - ([05424a2](https://github.com/cs-clarence/hatsu/commit/05424a2cdc7ada2d6f12143bd507b16dc89702f8)) - Clarence Manuel
- (**prepare**) pass formatted tag to git-cliff and link PR compare to base SHA - ([0364858](https://github.com/cs-clarence/hatsu/commit/03648585f25796c9178defd7e6132aeeb710a5c8)) - Clarence Manuel
- (**prepare**) link PR compare URL to the release branch - ([6e61ed0](https://github.com/cs-clarence/hatsu/commit/6e61ed027c8af762eb375db1ca45b57430d57e24)) - Clarence Manuel
- (**pr-sync**) scope maxAttempts to retries for the same base commit - ([0e2a958](https://github.com/cs-clarence/hatsu/commit/0e2a9583d259d5ed74908327d08d2381197320fc)) - Clarence Manuel

#### Features
- (**cli**) add commit verification, config sync, and hook install - ([e061d1d](https://github.com/cs-clarence/hatsu/commit/e061d1dbdf34c7e593e90801aa3bf6a2204d4d2d)) - Clarence Manuel
- (**ci**) add hatsu ci setup for GitHub Actions environments - ([087325c](https://github.com/cs-clarence/hatsu/commit/087325c318ae909ad783977dba6e14ae3b5ebbb3)) - Clarence Manuel
- (**ci**) generate PR title and commit verification workflow - ([e00af3b](https://github.com/cs-clarence/hatsu/commit/e00af3b0056f114ca2a7e9b0f343c840b25e8fe0)) - Clarence Manuel
- (**ci**) deduplicate fetch action, add pin/tool overrides, and update pins - ([677b20d](https://github.com/cs-clarence/hatsu/commit/677b20d468558b223e0bb669ca305cf79d97c30c)) - Clarence Manuel
- (**ci**) add releasePr.defaultChannel and channel choice dropdown - ([da9d4f2](https://github.com/cs-clarence/hatsu/commit/da9d4f2080bd09022ea42ae31b7fb14bd589b24d)) - Clarence Manuel
- (**publish**) configure npm trusted publishing and bun workspace packing - ([768c0cc](https://github.com/cs-clarence/hatsu/commit/768c0cc77618161490ad8cfc1bc998ad4873c731)) - Clarence Manuel
- (**prepare**) render Launchpad-style release PR body with git-cliff changelog - ([1f3611b](https://github.com/cs-clarence/hatsu/commit/1f3611b1112dc47f6c5b5753cd37dcfb6e695190)) - Clarence Manuel
- (**prepare**) include summary table and collapsible changed files in release PR body - ([b34d8fc](https://github.com/cs-clarence/hatsu/commit/b34d8fc8017e1320606a4cd3efd1756ced614c5e)) - Clarence Manuel
