import { createConfig } from "@hatsu-js/vite-config/script";

// The CLI is published as one self-contained `hatsu.mjs` for the CI bootstrap. Bundle every
// dependency and inline the system-interface platform chunks; only Node builtins stay external.
export default createConfig({
    generateTypes: false,
    overrides: {
        build: {
            lib: {
                entry: "src/index.ts",
                formats: ["es"],
                fileName: () => "hatsu.mjs",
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
