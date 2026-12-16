import { configSchema } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { configProblems } from "./config-semantics.ts";

function base(overrides: Record<string, unknown> = {}) {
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
                    versionSource: "package.json",
                    trigger: { from: "paths", include: ["**"] },
                    tag: "v{{version}}",
                    files: [{ path: "package.json", kind: "manifest" }],
                },
            },
        },
        publish: {
            enabled: true,
            publishers: [{ id: "npm", adapter: "npm" }],
        },
        ...overrides,
    });
}

describe("configProblems", () => {
    it("accepts a minimal valid config", () => {
        expect(configProblems(base())).toEqual([]);
    });

    it("requires a driver and a driver version source", () => {
        const config = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                },
            },
        });

        expect(configProblems(config).join(" ")).toContain("needs a version source");
    });

    it("accepts a flat follower", () => {
        const config = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    tsconfig: {
                        role: "follower",
                        follows: "core",
                        files: [{ path: "packages/tsconfig/package.json", kind: "manifest" }],
                    },
                },
            },
        });

        expect(configProblems(config)).toEqual([]);
    });

    it("accepts a follower with a distinct tag template and rejects collisions or missing {{version}}", () => {
        const valid = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    "@acme/sdk": {
                        role: "follower",
                        follows: "core",
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/sdk/package.json", kind: "manifest" }],
                    },
                },
            },
        });
        expect(configProblems(valid)).toEqual([]);

        const missingVersion = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    sdk: {
                        role: "follower",
                        follows: "core",
                        tag: "sdk-latest",
                        files: [{ path: "packages/sdk/package.json", kind: "manifest" }],
                    },
                },
            },
        });
        expect(configProblems(missingVersion).join(" ")).toContain(
            "the tag template must contain {{version}}",
        );

        const colliding = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "sdk-v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    "@acme/sdk": {
                        role: "follower",
                        follows: "core",
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/sdk/package.json", kind: "manifest" }],
                    },
                },
            },
        });
        expect(configProblems(colliding).join(" ")).toContain("is also owned by core");

        const trailingSlashCollision = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "sdk-v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    "@acme/sdk/": {
                        role: "follower",
                        follows: "core",
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/sdk/package.json", kind: "manifest" }],
                    },
                },
            },
        });
        expect(configProblems(trailingSlashCollision).join(" ")).toContain("is also owned by core");

        const channelCollision = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    sdk: {
                        role: "follower",
                        follows: "core",
                        tag: "{{channel}}v{{version}}",
                        files: [{ path: "packages/sdk/package.json", kind: "manifest" }],
                    },
                },
            },
        });
        expect(configProblems(channelCollision).join(" ")).toContain("is also owned by core");

        const prereleaseOverlap = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    sdk: {
                        role: "follower",
                        follows: "core",
                        tag: "v{{version}}-rc.1",
                        files: [{ path: "packages/sdk/package.json", kind: "manifest" }],
                    },
                },
            },
        });
        expect(configProblems(prereleaseOverlap).join(" ")).toContain("is also owned by core");
    });

    it("allows a package tag template on several drivers", () => {
        const config = base({
            versioning: {
                groups: {
                    "@acme/a": {
                        role: "driver",
                        versionSource: "packages/a/package.json",
                        trigger: { from: "paths", include: ["packages/a/**"] },
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/a/package.json", kind: "manifest" }],
                    },
                    "@acme/b": {
                        role: "driver",
                        versionSource: "packages/b/package.json",
                        trigger: { from: "paths", include: ["packages/b/**"] },
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/b/package.json", kind: "manifest" }],
                    },
                },
            },
        });

        expect(configProblems(config)).toEqual([]);
    });

    it("refuses a follower that follows another follower", () => {
        const config = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    a: {
                        role: "follower",
                        follows: "core",
                        files: [{ path: "a/package.json", kind: "manifest" }],
                    },
                    b: {
                        role: "follower",
                        follows: "a",
                        files: [{ path: "b/package.json", kind: "manifest" }],
                    },
                },
            },
        });

        expect(configProblems(config).join(" ")).toContain("follows must name a driver");
    });

    it("validates dependsOn references and detects cycles", () => {
        const valid = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["packages/core/**"] },
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    binding: {
                        role: "driver",
                        dependsOn: ["core"],
                        versionSource: "packages/binding/package.json",
                        trigger: { from: "paths", include: ["packages/binding/**"] },
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/binding/package.json", kind: "manifest" }],
                    },
                },
            },
        });
        expect(configProblems(valid)).toEqual([]);

        const cyclic = base({
            versioning: {
                groups: {
                    a: {
                        role: "driver",
                        dependsOn: ["b", "a", "missing"],
                        versionSource: "packages/a/package.json",
                        trigger: { from: "paths", include: ["packages/a/**"] },
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/a/package.json", kind: "manifest" }],
                    },
                    b: {
                        role: "driver",
                        dependsOn: ["a"],
                        versionSource: "packages/b/package.json",
                        trigger: { from: "paths", include: ["packages/b/**"] },
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/b/package.json", kind: "manifest" }],
                    },
                },
            },
        });
        const issues = configProblems(cyclic).join(" | ");
        expect(issues).toContain("dependsOn must not name itself");
        expect(issues).toContain("dependsOn must name a driver (missing)");
        expect(issues).toContain("dependsOn cycles through");
    });

    it("refuses duplicate file ownership and tags", () => {
        const config = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    other: {
                        role: "driver",
                        versionSource: "other/package.json",
                        trigger: { from: "paths", include: ["other/**"] },
                        tag: "v{{version}}",
                        files: [
                            { path: "package.json", kind: "manifest" },
                            { path: "other/package.json", kind: "manifest" },
                        ],
                    },
                },
            },
        });

        const problems = configProblems(config).join(" ");
        expect(problems).toContain("owned by both");
        expect(problems).toContain("is also owned by");
    });

    it("detects an after cycle", () => {
        const config = base({
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["**"] },
                        tag: "v{{version}}",
                        after: ["other"],
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    other: {
                        role: "driver",
                        versionSource: "other/package.json",
                        trigger: { from: "paths", include: ["other/**"] },
                        tag: "other-v{{version}}",
                        after: ["core"],
                        files: [{ path: "other/package.json", kind: "manifest" }],
                    },
                },
            },
        });

        expect(configProblems(config).join(" ")).toContain("after cycles");
    });

    it("requires channel targets to name a configured publisher", () => {
        const config = base({
            publish: { enabled: false, publishers: [] },
        });

        expect(configProblems(config).join(" ")).toContain("has no configured publisher");
    });

    it("requires unique plugin package ids", () => {
        const config = base({ plugins: ["@acme/a", "@acme/a"] });
        expect(configProblems(config).join(" ")).toContain("plugin package ids must be unique");
    });

    it("validates scheduled channel cron entries and defaultChannel restrictions", () => {
        const nightlyChannel = {
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"] as ("major" | "minor" | "patch")[],
            targets: { npm: { exact: true, tag: "nightly" } },
            trigger: "schedule" as const,
            versionScheme: "snapshot" as const,
        };
        const stableChannel = {
            name: "stable",
            rank: 2,
            preRelease: null,
            supports: ["major", "minor", "patch"] as ("major" | "minor" | "patch")[],
            targets: { npm: { exact: true, tag: "latest" } },
            trigger: "tag" as const,
            versionScheme: "counter" as const,
        };

        const missingCron = base({
            channels: [nightlyChannel, stableChannel],
            releasePr: { defaultChannel: "nightly" },
            ci: { adapter: "github-actions", pin: "sha" },
        });
        const problems = configProblems(missingCron).join(" ");
        expect(problems).toContain("cannot be a scheduled channel");
        expect(problems).toContain("requires ci.schedules.channels.nightly");

        const valid = base({
            channels: [nightlyChannel, stableChannel],
            ci: {
                adapter: "github-actions",
                pin: "sha",
                schedules: { channels: { nightly: "0 2 * * *" } },
                environments: {
                    releasePr: "release-pr",
                    tag: "release-tag",
                    publish: "release",
                    publishByChannel: { nightly: "release-nightly" },
                },
            },
        });
        expect(configProblems(valid)).toEqual([]);

        const invalidScheduled = base({
            channels: [
                {
                    ...nightlyChannel,
                    targets: {
                        npm: { exact: true, tag: "nightly" },
                        gh: { exact: true },
                    },
                },
                stableChannel,
            ],
            publish: {
                enabled: true,
                publishers: [
                    { id: "npm", adapter: "npm" },
                    { id: "gh", adapter: "github-release" },
                ],
            },
            ci: {
                adapter: "github-actions",
                pin: "sha",
                schedules: { channels: { nightly: "0 2 * * *" } },
                workflows: {
                    releasePr: ".github/workflows/release-pr.yaml",
                    sync: ".github/workflows/release-pr-sync.yaml",
                    tag: ".github/workflows/release-tag.yaml",
                    publish: ".github/workflows/release.yaml",
                    scheduled: { nightly: "workflows/nightly.yaml" },
                },
                environments: {
                    releasePr: "release-pr",
                    tag: "release-tag",
                    publish: "release",
                    publishByChannel: { nightly: "release" },
                },
            },
        });
        const badProblems = configProblems(invalidScheduled).join(" ");
        expect(badProblems).toContain("tagless scheduled channel cannot target GitHub Release");
        expect(badProblems).toContain("must be a .yml or .yaml path under .github/workflows/");
        expect(badProblems).toContain("collides with a standard release environment");
    });
});
