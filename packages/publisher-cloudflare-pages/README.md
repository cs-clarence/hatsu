# @hatsu-js/publisher-cloudflare-pages

A TypeScript Package

> Placeholder: say what the package is for, who uses it, and what it depends on, then keep the
> sections below in step with the package.

## Layout

At the package's root:

- `package.json`: the name, the version, the `exports`, and the dependencies.
- `project.omni.yaml`: the omni project: the preset it extends, and which tasks are enabled.
- `vite.config.ts`: the package's Vite config, built on the shared one from `vite-config`.
- `tsconfig*.json`: the TypeScript configs of the sources, the Node config files, and the declarations.
- `vitest.config.unit.ts`: the unit tests' Vitest config.

In `src/`:

- `index.ts`: the package's entry.
- `add.ts`: an example module. Replace it.
- `add.spec.ts`: an example unit test. Unit tests sit next to the code they test.

## Tasks

Run them with omni, for example `omni run test -p @hatsu-js/publisher-cloudflare-pages`.

| Task        | What it does                   |
| ----------- | ------------------------------ |
| `build`     | Vite build into `dist/`.       |
| `check`     | Format, lint, and type checks. |
| `test:unit` | Unit tests: `src/**/*.spec.*`. |

## Release

Versioned with the core: one version, registered in `cliff.toml`'s core include list.
