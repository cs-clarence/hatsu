# Hatsu user docs

Hatsu runs a release from one repository config. It computes the next version, prepares one reviewable release commit, opens the release PR, waits for the checks you already run, creates the tag, and starts the publish workflow. It does not run your tests or replace your CI. It gates the release on checks that already exist.

These docs are for maintainers of a GitHub repository that uses git-cliff and Node or Bun. You need write access to the repository and permission to create environments and tags.

v0 is pre-release. v0 implements local planning, preparation, release PRs, tags, npm (OIDC Trusted Publishing), OCI, and GitHub Release publishing, lossless JSONC/YAML/TOML/XML manifest sync, commit verification, git hook management, `cliff.toml` sync, and GitHub Actions workflow/environment setup. Other forges and engines are not implemented yet. See [status and limits](concepts.md#status-and-limits) before you depend on it.

Examples use `hatsu`. You can run the published pre-release with `npx @hatsu-js/cli@next`, or build the single-file bundle from source (`apps/cli/dist/bundle/hatsu.mjs`). The [quickstart](quickstart.md) shows how.

## Start here

| If you want to                       | Read                                    |
| ------------------------------------ | --------------------------------------- |
| Prepare a release locally            | [Quickstart](quickstart.md)             |
| Write or change the configuration    | [Configure Hatsu](configuration.md)     |
| Run the release in GitHub Actions    | [Use GitHub Actions](github-actions.md) |
| Look up a command or option          | [CLI reference](cli.md)                 |
| Understand the lifecycle or the lock | [Concepts](concepts.md)                 |
| Fix a failure                        | [Troubleshooting](troubleshooting.md)   |

## Reference and design docs

- Full config field list, defaults, and lock format: [configuration reference](../config-schema.md)
- Architecture and phase boundaries: [architecture](../architecture.md)
- Versioning and publisher contracts: [design](../design/)
- Accepted decisions: [decisions](../decisions/)

## Help and contributing

Open an issue at <https://github.com/cs-clarence/hatsu/issues> for bugs and questions. Read [CONTRIBUTING.md](../../CONTRIBUTING.md) to change Hatsu. The project uses the Apache-2.0 license; see [LICENSE](../../LICENSE).
