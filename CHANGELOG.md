## [v0.2.0-rc.1](https://github.com/cs-clarence/hatsu/compare/v0.1.0..v0.2.0-rc.1) - 2026-12-10

#### Bug Fixes
- (**ci**) filter release-pr matrix in a select job instead of job-level if - ([fa82268](https://github.com/cs-clarence/hatsu/commit/fa822685843c9b86b0d1c986763101e2512108b3)) - [@cs-clarence](https://github.com/cs-clarence)
- (**ci**) run hatsu config and workflow checks after build - ([05424a2](https://github.com/cs-clarence/hatsu/commit/05424a2cdc7ada2d6f12143bd507b16dc89702f8)) - [@cs-clarence](https://github.com/cs-clarence)
- (**prepare**) pass formatted tag to git-cliff and link PR compare to base SHA - ([0364858](https://github.com/cs-clarence/hatsu/commit/03648585f25796c9178defd7e6132aeeb710a5c8)) - [@cs-clarence](https://github.com/cs-clarence)
- (**prepare**) link PR compare URL to the release branch - ([6e61ed0](https://github.com/cs-clarence/hatsu/commit/6e61ed027c8af762eb375db1ca45b57430d57e24)) - [@cs-clarence](https://github.com/cs-clarence)
- (**pr-sync**) scope maxAttempts to retries for the same base commit - ([0e2a958](https://github.com/cs-clarence/hatsu/commit/0e2a9583d259d5ed74908327d08d2381197320fc)) - [@cs-clarence](https://github.com/cs-clarence)

#### Features
- (**cli**) add commit verification, config sync, and hook install - ([e061d1d](https://github.com/cs-clarence/hatsu/commit/e061d1dbdf34c7e593e90801aa3bf6a2204d4d2d)) - [@cs-clarence](https://github.com/cs-clarence)
- (**ci**) add hatsu ci setup for GitHub Actions environments - ([087325c](https://github.com/cs-clarence/hatsu/commit/087325c318ae909ad783977dba6e14ae3b5ebbb3)) - [@cs-clarence](https://github.com/cs-clarence)
- (**ci**) generate PR title and commit verification workflow - ([e00af3b](https://github.com/cs-clarence/hatsu/commit/e00af3b0056f114ca2a7e9b0f343c840b25e8fe0)) - [@cs-clarence](https://github.com/cs-clarence)
- (**ci**) deduplicate fetch action, add pin/tool overrides, and update pins - ([677b20d](https://github.com/cs-clarence/hatsu/commit/677b20d468558b223e0bb669ca305cf79d97c30c)) - [@cs-clarence](https://github.com/cs-clarence)
- (**ci**) add releasePr.defaultChannel and channel choice dropdown - ([da9d4f2](https://github.com/cs-clarence/hatsu/commit/da9d4f2080bd09022ea42ae31b7fb14bd589b24d)) - [@cs-clarence](https://github.com/cs-clarence)
- (**publish**) configure npm trusted publishing and bun workspace packing - ([768c0cc](https://github.com/cs-clarence/hatsu/commit/768c0cc77618161490ad8cfc1bc998ad4873c731)) - [@cs-clarence](https://github.com/cs-clarence)
- (**prepare**) render Launchpad-style release PR body with git-cliff changelog - ([1f3611b](https://github.com/cs-clarence/hatsu/commit/1f3611b1112dc47f6c5b5753cd37dcfb6e695190)) - [@cs-clarence](https://github.com/cs-clarence)
- (**prepare**) include summary table and collapsible changed files in release PR body - ([b34d8fc](https://github.com/cs-clarence/hatsu/commit/b34d8fc8017e1320606a4cd3efd1756ced614c5e)) - [@cs-clarence](https://github.com/cs-clarence)
- (**changelog**) resolve GitHub usernames via git-cliff remote.github - ([00904eb](https://github.com/cs-clarence/hatsu/commit/00904eb722c07c1f3fcba8fbbf03a30a21d43992)) - [@cs-clarence](https://github.com/cs-clarence)
