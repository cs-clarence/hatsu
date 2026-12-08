import { describe, expect, it } from "vitest";
import { githubActions, nodeLibrary, nodeMonorepo } from "./index.ts";

describe("nodeLibrary", () => {
    it("creates a single driver with an npm publisher", () => {
        const config = nodeLibrary({ name: "@acme/widget" });
        expect(config.versioning?.groups?.default?.role).toBe("driver");
        expect(config.versioning?.groups?.default?.tag).toBe("v{{version}}");
        expect(config.publish?.publishers?.[0]?.adapter).toBe("npm");
    });

    it("uses the package manager's lockfile", () => {
        const config = nodeLibrary({ name: "@acme/widget", packageManager: "npm" });
        const files = config.versioning?.groups?.default?.files ?? [];
        expect(files.some((file) => file?.path === "package-lock.json")).toBe(true);
    });
});

describe("nodeMonorepo", () => {
    it("creates a driver and flat followers", () => {
        const config = nodeMonorepo({
            driver: "@acme/core",
            packages: [
                { name: "@acme/core", dir: "packages/core" },
                { name: "@acme/tsconfig", dir: "packages/tsconfig" },
            ],
        });

        expect(config.versioning?.groups?.["@acme/core"]?.role).toBe("driver");
        expect(config.versioning?.groups?.["@acme/tsconfig"]?.role).toBe("follower");
        expect(config.versioning?.groups?.["@acme/tsconfig"]?.follows).toBe("@acme/core");
    });
});

describe("githubActions", () => {
    it("sets the four workflow paths and environments", () => {
        const config = githubActions({ node: "24" });
        expect(config.ci?.adapter).toBe("github-actions");
        expect(Object.keys(config.ci?.workflows ?? {})).toHaveLength(4);
        expect(config.ci?.environments?.publish).toBe("release");
    });
});
