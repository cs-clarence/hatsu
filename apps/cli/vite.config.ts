import { createConfig } from "@hatsu-js/vite-config/script";

import packageJson from "./package.json" with { type: "json" };

// Unbundled npm build (`dist/cli.mjs`): externalizes `@hatsu-js/*` and third-party dependencies so
// packages are published independently and resolved from `node_modules`.
export default createConfig({
    package: packageJson,
    generateTypes: false,
    externalizeDeps: true,
    overrides: {
        build: {
            outDir: "dist",
            lib: {
                entry: {
                    cli: "src/cli/index.ts",
                },
                formats: ["es"],
                fileName: () => "cli.mjs",
                name: "Hatsu",
            },
        },
    },
});
