import { defineConfig } from "oxlint";

export default defineConfig({
    ignorePatterns: ["**/dist/**", "**/.output/**", ".omni/**", ".agents/**", "docs/guidelines/**"],
});
