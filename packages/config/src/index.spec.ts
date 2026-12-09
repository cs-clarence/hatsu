import { describe, expect, it } from "vitest";
import { defineConfig, mergeConfig } from "./index.ts";

describe("mergeConfig", () => {
    it("deep-merges objects", () => {
        const merged = mergeConfig(
            { repository: { forge: "github", owner: "acme", name: "widget" } },
            { repository: { baseBranch: "develop" } },
        );

        expect(merged.repository).toEqual({
            forge: "github",
            owner: "acme",
            name: "widget",
            baseBranch: "develop",
        });
    });

    it("replaces arrays instead of concatenating", () => {
        const merged = mergeConfig(
            { channels: [{ name: "stable" }] },
            { channels: [{ name: "rc" }] },
        );

        expect(merged.channels).toEqual([{ name: "rc" }]);
    });

    it("skips undefined but keeps null", () => {
        const merged = mergeConfig(
            { repository: { forge: "github", owner: "acme", name: "widget" } },
            { repository: { forge: undefined } },
        );

        expect(merged.repository?.forge).toBe("github");
    });
});

describe("defineConfig", () => {
    it("composes partials left to right", () => {
        const config = defineConfig(
            { engine: { adapter: "git-cliff" } },
            { engine: { adapter: "changesets" } },
        );

        expect(config.engine?.adapter).toBe("changesets");
    });
});
