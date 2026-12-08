import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        projects: ["packages/*/vitest.config.unit.ts", "apps/*/vitest.config.unit.ts"],
    },
});
