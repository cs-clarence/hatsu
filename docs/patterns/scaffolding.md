# Scaffolding with the Omni generator

> **Keeping this up to date:** Update this file, the generator README, and the templates in the same PR when the scaffold changes.

- **Problem:** A new package needs a manifest, TypeScript configs, Vite/Vitest wiring, an Omni project, and the right scripts. Copying an existing package by hand drifts from the shared config packages and quietly duplicates conventions.
- **Approach:** Generate the package with the project-owned Omni generator at [`omni/generators/ts-package`](../../omni/generators/ts-package). `workspace.omni.yaml` registers `omni/generators/**` as a local source, so `omni gen list` discovers it. Generated projects use the presets in [`omni/presets`](../../omni/presets).

    ```sh
    omni gen run --name ts-package --output packages/my-package \
      --use-defaults --value package_name=my-package \
      --value release_group=core --value integration_test=false --save-session=false
    bun install
    bun run check:versions
    omni -i run check test build -p @hatsu-js/my-package
    ```

    Omit `--use-defaults` to choose library, application, script, service tests, end-to-end tests, and the release group. `core` adds the package to `cliff.toml`'s core include list; `tooling` registers an independent package; `none` leaves release config unchanged. The generator formats its output, and the generated package's `check:types`, test, and build scripts pass as generated. `omni -i run check` additionally uses repository-wide lint/format tasks and needs a git worktree.

- **Ownership:** Generated files are committed and then edited like hand-written code. There is no regeneration step for an existing package. Change the templates for future packages; change the generated files for this package.
- **Boundaries:** Scaffolding creates code, manifests, Omni tasks, and registers the package in `cliff.toml` when a release group is chosen (`core` or `tooling`). It does **not** write `hatsu.config.ts` channels or publishers; add the package to Hatsu policy when it is ready to release. UI/browser scaffolds are out of scope for now.
- **Provenance:** Copied from `launchpad-kit/launchpad` commit `e520332e49bd4e39f2b8422994755b57182649ff`, which derived it from Pureform (MIT). The upstream notice is kept at [`omni/generators/ts-package/LICENSE`](../../omni/generators/ts-package/LICENSE); the adaptations are listed in its [README](../../omni/generators/ts-package/README.md).
- **Examples:** [`generator.omni.yaml`](../../omni/generators/ts-package/generator.omni.yaml), [`templates/`](../../omni/generators/ts-package/templates), [`omni/presets/ts.omni.yaml`](../../omni/presets/ts.omni.yaml).
- **Avoid:** hand-copying an existing package, adding per-package logic to the root scripts, or expecting `omni gen` to update an already-generated package.
