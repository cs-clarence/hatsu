import { configSchema, type ReleaseConfig } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { branchName, commitMessage, followerTagNames, prTitle, releaseInfo } from "./github.ts";

function makeConfig(
    options: {
        branchName?: string;
        prTitle?: string;
        commitMessage?: string;
        multiDriver?: boolean;
    } = {},
): ReleaseConfig {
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
        ...(options.branchName || options.prTitle || options.commitMessage
            ? {
                  releasePr: {
                      ...(options.branchName ? { branchName: options.branchName } : {}),
                      ...(options.prTitle ? { prTitle: options.prTitle } : {}),
                      ...(options.commitMessage ? { commitMessage: options.commitMessage } : {}),
                  },
              }
            : {}),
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

describe("prTitle and commitMessage", () => {
    it("uses single- and multi-driver defaults for prTitle", () => {
        const single = makeConfig();
        expect(prTitle(single, "core", "0.2.0-rc.1")).toBe("chore(release): v0.2.0-rc.1");

        const multi = makeConfig({ multiDriver: true });
        expect(prTitle(multi, "core", "0.1.0-rc.1")).toBe("chore(release): core v0.1.0-rc.1");
        expect(prTitle(multi, "@acme/tsconfig", "0.1.0-rc.1")).toBe(
            "chore(release): @acme/tsconfig v0.1.0-rc.1",
        );
    });

    it("substitutes group, groupBaseName, tag, and version in prTitle and commitMessage", () => {
        const config = makeConfig({
            multiDriver: true,
            prTitle: "chore(release): {{tag}} ({{groupBaseName}})",
            commitMessage: "chore(version): {{group}} {{tag}}",
        });

        expect(prTitle(config, "@acme/tsconfig", "1.2.3")).toBe(
            "chore(release): tsconfig-v1.2.3 (tsconfig)",
        );
        expect(commitMessage(config, "@acme/tsconfig", "1.2.3")).toBe(
            "chore(version): @acme/tsconfig tsconfig-v1.2.3",
        );
    });

    it("renders templates in a single literal pass without rescanning replacement values", () => {
        const config = configSchema.parse({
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
                    "@acme/{{tag}}": {
                        role: "driver",
                        tag: "$&-v{{version}}",
                        versionSource: "package.json",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                },
            },
            releasePr: {
                prTitle: "release {{group}} {{tag}}",
            },
        });

        expect(prTitle(config, "@acme/{{tag}}", "1.2.3")).toBe("release @acme/{{tag}} $&-v1.2.3");
    });
});

describe("followerTagNames", () => {
    it("renders tags only for followers of the given driver that declare a tag template", () => {
        const config = configSchema.parse({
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
                    "@acme/sdk": {
                        role: "follower",
                        follows: "core",
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/sdk/package.json", kind: "manifest" }],
                    },
                    "@acme/internal": {
                        role: "follower",
                        follows: "core",
                        files: [{ path: "packages/internal/package.json", kind: "manifest" }],
                    },
                    other: {
                        role: "driver",
                        tag: "other-v{{version}}",
                        versionSource: "packages/other/package.json",
                        files: [{ path: "packages/other/package.json", kind: "manifest" }],
                    },
                    "@acme/other-follower": {
                        role: "follower",
                        follows: "other",
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/other-follower/package.json", kind: "manifest" }],
                    },
                },
            },
        });

        expect(followerTagNames(config, "core", "1.2.3")).toEqual([
            { group: "@acme/sdk", tag: "sdk-v1.2.3" },
        ]);
        expect(followerTagNames(config, "other", "2.0.0")).toEqual([
            { group: "@acme/other-follower", tag: "other-follower-v2.0.0" },
        ]);
    });
});
