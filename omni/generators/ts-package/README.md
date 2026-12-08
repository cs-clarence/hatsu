# TypeScript package scaffold

Copied from [`launchpad-kit/launchpad`](https://github.com/launchpad-kit/launchpad)
at commit `e520332e49bd4e39f2b8422994755b57182649ff`
(`omni/generators/ts-package`). Launchpad's copy in turn derives from
[Pureform](https://github.com/pureform-design/pureform) commit
`70232808fa9190da9733510d4efc0d272fa2abe6`; the upstream MIT notice is in
[`LICENSE`](LICENSE) and remains as third-party attribution. Generated packages default to
`Apache-2.0` (`package_license`). This is a project-owned derivative, not an automatically
updated vendor snapshot.

## Hatsu changes

- Default scope `hatsu-js`, default version `0.0.0`, Node 26 runtime.
- Scripts always use the `node` shebang; the Bun/Deno executor choice is removed.
- No UI-library, browser, or component-test scaffold; Hatsu is a Node release orchestrator.
- Release groups: `core` adds the package glob to `[monorepo.packages.core]` in `cog.toml`;
  `tooling` registers an independent `[monorepo.packages."…"]` entry; `none` leaves
  `cog.toml` unchanged.
- The published-metadata URL points at `https://github.com/hatsu-js/hatsu`.
- Shared config packages are `@hatsu-js/tsconfig`, `@hatsu-js/vite-config`, and
  `@hatsu-js/vitest-config`; the presets in `omni/presets/` are adapted to the same scope.

## Usage

```sh
omni gen run --name ts-package --output packages/my-package \
  --use-defaults --value package_name=my-package \
  --value release_group=core --value integration_test=false --save-session=false
bun install
bun run check:versions
omni -i run check test build -p @hatsu-js/my-package
```

Omit `--use-defaults` to choose library, application, script, service tests, end-to-end tests,
and the release group. `core` adds the package to `cog.toml`'s core include list; `tooling`
registers an independent package; `none` leaves release config unchanged. The generator
formats its output; the generated `check:types`, test, and build scripts pass as generated.
`omni -i run check` additionally uses repository-wide lint/format tasks and needs a git
worktree.

Generated files are committed as editable scaffolding. There is no regeneration step for an
existing package; keep `package.json`, `project.omni.yaml`, and the templates in step when
the shared config packages change.
