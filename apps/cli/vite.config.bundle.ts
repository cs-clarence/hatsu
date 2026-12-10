import { createConfig } from "@hatsu-js/vite-config/script";

import packageJson from "./package.json" with { type: "json" };

// Standalone CI bootstrap bundle (`dist/bundle/hatsu.mjs`): bundles all workspace and third-party
// dependencies with tree-shaking and minification; only Node builtins stay external.
export default createConfig({
    package: packageJson,
    generateTypes: false,
    externalizeDeps: false,
    overrides: {
        build: {
            outDir: "dist/bundle",
            minify: true,
            lib: {
                entry: {
                    cli: "src/cli/index.ts",
                },
                formats: ["es"],
                fileName: () => "hatsu.mjs",
                name: "Hatsu",
            },
            rolldownOptions: {
                treeshake: true,
                output: {
                    codeSplitting: false,
                    banner: "import { createRequire as __hatsuCreateRequire } from 'node:module';\nconst require = __hatsuCreateRequire(import.meta.url);",
                },
            },
        },
    },
});
