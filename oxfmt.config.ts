import { defineConfig } from "oxfmt";

export default defineConfig({
    tabWidth: 4,
    ignorePatterns: [
        ".omni/**",
        ".agents/**",
        "docs/guidelines/**",
        "**/node_modules/**",
        "**/dist/**",
        "**/.output/**",
        "package-lock.json",
        "CHANGELOG.md",
        "**/CHANGELOG.md",
    ],
    overrides: [{ files: ["*.yaml", "*.yml"], options: { tabWidth: 2 } }],
});
