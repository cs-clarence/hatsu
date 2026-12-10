# @hatsu-js/cli

The Hatsu command line interface.

## Layout

At the package's root:

- `package.json`: the name, the version, and the dependencies.
- `project.omni.yaml`: the omni project: the preset it extends, and which tasks are enabled.
- `vite.config.ts`: the single-file `hatsu.mjs` build.
- `tsconfig*.json`: the TypeScript configs of the sources, the Node config files, and the declarations.
- `vitest.config.unit.ts`: the unit tests' Vitest config.

In `src/`:

- `cli/index.ts`: the command line entry and the `bin`.
- `ci.ts`, `config.ts`, `forge-commands.ts`, `plan.ts`, `prepare.ts`, `verify.ts`, `build.ts`,
  `publish.ts`, `post-verify.ts`, `publisher-test.ts`, `validate-bundle.ts`: the command modules.
- `engine.ts`, `publishers.ts`, `github.ts`, `envelope.ts`, `lines.ts`: the adapter wiring and helpers.
- `cli/index.spec.ts`: the CLI unit tests. Unit tests sit next to the code they test.

The build emits `dist/hatsu.mjs` instead of the scaffold's `dist/cli.mjs`. Generated workflows
download that one asset and verify its SRI, so the CLI bundles its dependencies and inlines the
platform chunks. This is the only deliberate departure from the script scaffold.

## Tasks

Run them with omni, for example `omni run test -p @hatsu-js/cli`.

| Task        | What it does                      |
| ----------- | --------------------------------- |
| `build`     | Vite build into `dist/hatsu.mjs`. |
| `check`     | Format, lint, and type checks.    |
| `test:unit` | Unit tests: `src/**/*.spec.*`.    |

## Release

Versioned with the core: one version, registered in `cliff.toml`'s core include list.
