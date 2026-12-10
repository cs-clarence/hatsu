import { configSchema, type ReleaseConfig } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { branchName, releaseInfo } from "./github.ts";

function makeConfig(options: { branchName?: string; multiDriver?: boolean } = {}): ReleaseConfig {
    return configSchema.parse({
        repository: { forge: "github", owner: "acme", name: "widget" },
        engine: { adapter: "git-cliff" },
        channels: [
            {
                name: "stable",
                rank: 1,
                preRelease: null,
                supports: ["major", "minor", "patch"],
                targets: { npm: { tag: "latest" } },
            },
        ],
        versioning: {
            groups: {
                core: {
                    role: "driver",
                    tag: "v{{version}}",
                    versionSource: "package.json",
                    files: [{ path: "package.json", kind: "manifest" }],
                },
                ...(options.multiDriver
                    ? {
                          "@acme/tsconfig": {
                              role: "driver",
                              tag: "{{groupBaseName}}-v{{version}}",
                              versionSource: "packages/tsconfig/package.json",
                              files: [{ path: "packages/tsconfig/package.json", kind: "manifest" }],
                          },
                      }
                    : {}),
            },
        },
        ...(options.branchName ? { releasePr: { branchName: options.branchName } } : {}),
    });
}

describe("branchName and releaseInfo", () => {
    it("uses default templates for single and multi-driver repos", () => {
        const single = makeConfig();
        expect(branchName(single, "core", "0.2.0-rc.1")).toBe("release/0.2.0-rc.1");
        expect(releaseInfo(single, "release/0.2.0-rc.1")).toEqual({
            line: "core",
            version: "0.2.0-rc.1",
        });

        const multi = makeConfig({ multiDriver: true });
        expect(branchName(multi, "@acme/tsconfig", "1.0.0")).toBe("release/tsconfig/1.0.0");
        expect(releaseInfo(multi, "release/tsconfig/1.0.0")).toEqual({
            line: "@acme/tsconfig",
            version: "1.0.0",
        });
    });

    it("supports custom releasePr.branchName templates", () => {
        const config = makeConfig({
            multiDriver: true,
            branchName: "chore/release-{{groupBaseName}}-v{{version}}",
        });

        expect(branchName(config, "core", "0.2.0-rc.1")).toBe("chore/release-core-v0.2.0-rc.1");
        expect(releaseInfo(config, "chore/release-core-v0.2.0-rc.1")).toEqual({
            line: "core",
            version: "0.2.0-rc.1",
        });
        expect(releaseInfo(config, "chore/release-tsconfig-v1.0.0")).toEqual({
            line: "@acme/tsconfig",
            version: "1.0.0",
        });
        expect(releaseInfo(config, "feat/something")).toBeNull();
    });
});
