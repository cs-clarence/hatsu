import { createConfig } from "@hatsu-js/vite-config/script";

import packageJson from "./package.json" with { type: "json" };

// The CLI is published as one self-contained `hatsu.mjs` for the CI bootstrap. Bundle every
// dependency and inline the system-interface platform chunks; only Node builtins stay external.
// The output name and the missing library entry are deliberate: the scaffold's default
// `src/index.ts` and `dist/cli.mjs` would split the CLI or externalize its dependencies.
export default createConfig({
    package: packageJson,
    generateTypes: false,
    externalizeDeps: false,
    overrides: {
        build: {
            lib: {
                entry: {
                    cli: "src/cli/index.ts",
                },
                formats: ["es"],
                fileName: () => "hatsu.mjs",
                name: "Hatsu",
            },
            rolldownOptions: {
                output: {
                    codeSplitting: false,
                    banner: "import { createRequire as __hatsuCreateRequire } from 'node:module';\nconst require = __hatsuCreateRequire(import.meta.url);",
                },
            },
        },
    },
});
