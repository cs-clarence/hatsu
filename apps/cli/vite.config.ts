import { createConfig } from "@hatsu-js/vite-config/script";

export default createConfig({
    package: {
        dependencies: {
            "@commander-js/extra-typings": "*",
            commander: "*",
        },
    },
    generateTypes: false,
    overrides: {
        build: {
            lib: {
                entry: "src/index.ts",
                formats: ["es"],
                fileName: () => "cli.mjs",
            },
        },
    },
});
