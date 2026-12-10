# @hatsu-js/cli

The Hatsu command line interface.

## Layout

At the package's root:

- `package.json`: the name, the version, and the dependencies.
- `project.omni.yaml`: the omni project: the preset it extends, and which tasks are enabled.
- `vite.config.ts`: the unbundled npm `dist/cli.mjs` build (dependencies stay external).
- `vite.config.bundle.ts`: the standalone tree-shaken `dist/bundle/hatsu.mjs` build for CI bootstrap.
- `tsconfig*.json`: the TypeScript configs of the sources, the Node config files, and the declarations.
- `vitest.config.unit.ts`: the unit tests' Vitest config.

In `src/`:

- `cli/index.ts`: the command line entry and the `bin`.
- `ci.ts`, `config.ts`, `forge-commands.ts`, `plan.ts`, `prepare.ts`, `verify.ts`, `build.ts`,
  `publish.ts`, `post-verify.ts`, `publisher-test.ts`, `validate-bundle.ts`: the command modules.
- `engine.ts`, `publishers.ts`, `github.ts`, `envelope.ts`, `lines.ts`: the adapter wiring and helpers.
- `cli/index.spec.ts`: the CLI unit tests. Unit tests sit next to the code they test.

The build produces two outputs:

- `dist/cli.mjs` (`build:npm`): unbundled npm binary (`bin.hatsu`) with `@hatsu-js/*` and third-party
  dependencies kept external so packages publish independently to npm.
- `dist/bundle/hatsu.mjs` (`build:bundle`): single self-contained, tree-shaken bundle with all
  dependencies inlined so generated workflows can download one asset and verify its SRI.

## Tasks

Run them with omni, for example `omni run test -p @hatsu-js/cli`.

| Task           | What it does                                                |
| -------------- | ----------------------------------------------------------- |
| `build`        | Runs both `build:npm` and `build:bundle`.                   |
| `build:npm`    | Unbundled Vite build into `dist/cli.mjs`.                   |
| `build:bundle` | Standalone tree-shaken bundle into `dist/bundle/hatsu.mjs`. |
| `check`        | Format, lint, and type checks.                              |
| `test:unit`    | Unit tests: `src/**/*.spec.*`.                              |

## Release

Versioned with the core: one version, registered in `cliff.toml`'s core include list.
