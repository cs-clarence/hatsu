import { describe, expect, it } from "vitest";
import {
    channelSchema,
    ciSchema,
    configSchema,
    publishSchema,
    taggingSchema,
    triggerSchema,
    versionGroupSchema,
} from "./config.ts";

describe("config schema", () => {
    it("accepts a minimal config and applies defaults", () => {
        const parsed = configSchema.parse({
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
                    default: {
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                },
            },
        });

        expect(parsed.schemaVersion).toBe(1);
        expect(parsed.repository.baseBranch).toBe("main");
        expect(parsed.channels[0]?.targets.npm?.exact).toBe(true);
    });

    it("rejects a channel name that is not lowercase letters", () => {
        const result = channelSchema.safeParse({
            name: "RC",
            rank: 1,
            preRelease: null,
            supports: ["patch"],
            targets: { npm: {} },
        });

        expect(result.success).toBe(false);
    });

    it("requires a refresh command for a lockfile", () => {
        const result = configSchema.safeParse({
            repository: { forge: "github", owner: "acme", name: "widget" },
            engine: { adapter: "git-cliff" },
            channels: [
                {
                    name: "stable",
                    rank: 1,
                    preRelease: null,
                    supports: ["patch"],
                    targets: { npm: {} },
                },
            ],
            versioning: {
                groups: { default: { files: [{ path: "package-lock.json", kind: "lockfile" }] } },
            },
        });

        expect(result.success).toBe(false);
    });

    it("defaults checks to fail-closed and wait to polling", () => {
        const parsed = taggingSchema.parse({
            requiredChecks: [{ name: "CI Passed" }],
            wait: {},
        });

        expect(parsed.requiredChecks[0]?.allowSkipped).toBe(false);
        expect(parsed.wait?.mode).toBe("poll");
        expect(parsed.wait?.timeoutSeconds).toBe(3600);
    });

    it("accepts the ci-event wait mode", () => {
        const parsed = taggingSchema.parse({
            wait: { mode: "ci-event", timeoutSeconds: 7200, intervalSeconds: 60 },
        });

        expect(parsed.wait?.mode).toBe("ci-event");
        expect(parsed.wait?.timeoutSeconds).toBe(7200);
    });

    it("accepts plugin packages as strings, maps, and canonical entries", () => {
        const parsed = configSchema.parse({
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
                groups: { default: { files: [{ path: "package.json", kind: "manifest" }] } },
            },
            plugins: [
                "@acme/hatsu-registries",
                { "@acme/hatsu-cloud": { region: "eu" } },
                { id: "@acme/hatsu-extra", options: { flag: true } },
            ],
        });

        expect(parsed.plugins).toHaveLength(3);
    });

    it("accepts a plugin object map as the whole plugins value", () => {
        const parsed = configSchema.parse({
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
                groups: { default: { files: [{ path: "package.json", kind: "manifest" }] } },
            },
            plugins: {
                "@acme/hatsu-cloud": { region: "eu" },
                "@acme/hatsu-registries": {},
            },
        });

        expect(parsed.plugins).toEqual({
            "@acme/hatsu-cloud": { region: "eu" },
            "@acme/hatsu-registries": {},
        });
    });

    it("infers the group role when it is omitted", () => {
        const driver = versionGroupSchema.parse({
            files: [{ path: "package.json", kind: "manifest" }],
        });
        const follower = versionGroupSchema.parse({
            follows: "core",
            files: [{ path: "packages/tsconfig/package.json", kind: "manifest" }],
        });

        expect(driver.role).toBe("driver");
        expect(follower.role).toBe("follower");
    });

    it("rejects role-specific fields on the wrong group branch", () => {
        const files = [{ path: "package.json", kind: "manifest" as const }];

        expect(
            versionGroupSchema.safeParse({
                role: "follower",
                follows: "core",
                trigger: { from: "manual" },
                files,
            }).success,
        ).toBe(false);
        expect(
            versionGroupSchema.safeParse({
                role: "follower",
                follows: "core",
                tag: "{{groupBaseName}}-v{{version}}",
                files,
            }).success,
        ).toBe(true);
        expect(
            versionGroupSchema.safeParse({
                role: "follower",
                follows: "core",
                tag: "",
                files,
            }).success,
        ).toBe(false);
        expect(
            versionGroupSchema.parse({
                role: "follower",
                follows: "core",
                tag: false,
                files,
            }).tag,
        ).toBeNull();
        expect(
            versionGroupSchema.safeParse({ role: "driver", follows: "core", files }).success,
        ).toBe(false);
        expect(
            versionGroupSchema.safeParse({
                role: "follower",
                follows: "core",
                dependsOn: ["core"],
                files,
            }).success,
        ).toBe(false);
        expect(
            versionGroupSchema.safeParse({
                role: "driver",
                dependsOn: ["core"],
                files,
            }).success,
        ).toBe(true);
    });

    it("rejects trigger fields that do not belong to the chosen kind", () => {
        expect(triggerSchema.safeParse({ from: "manual", include: ["**"] }).success).toBe(false);
        expect(triggerSchema.safeParse({ from: "paths", depth: "self" }).success).toBe(false);
        expect(triggerSchema.safeParse({ from: "paths", include: ["**"] }).success).toBe(true);
    });

    it("accepts a changelog scope", () => {
        const group = versionGroupSchema.parse({
            files: [{ path: "package.json", kind: "manifest" }],
            changelog: { path: "CHANGELOG.md", scope: ["src/**"] },
        });

        expect(group.changelog?.scope).toEqual(["src/**"]);
    });

    it("accepts the CLI bootstrap pin and publish hooks", () => {
        const ci = ciSchema.parse({
            adapter: "github-actions",
            cli: {
                version: "0.1.0",
                integrity: "sha512-abc123",
                url: "https://example.com/hatsu.mjs",
            },
        });
        const publish = publishSchema.parse({
            checks: {},
            after: [["gh", "workflow", "run", "release-assets.yaml"]],
        });

        expect(ci.cli?.version).toBe("0.1.0");
        expect(publish.checks?.retryWindowHours).toBe(48);
        expect(publish.after?.[0]).toEqual(["gh", "workflow", "run", "release-assets.yaml"]);
    });

    it("treats omitted, false, and null preRelease as stable (null)", () => {
        const base = {
            name: "stable",
            rank: 1,
            supports: ["major", "minor", "patch"] as const,
            targets: { npm: { tag: "latest" } },
        };
        expect(channelSchema.parse(base).preRelease).toBeNull();
        expect(channelSchema.parse({ ...base, preRelease: false }).preRelease).toBeNull();
        expect(channelSchema.parse({ ...base, preRelease: null }).preRelease).toBeNull();
        expect(channelSchema.parse({ ...base, name: "rc", preRelease: "-rc.N" }).preRelease).toBe(
            "-rc.N",
        );
        expect(
            channelSchema.parse({ ...base, targets: { npm: { tag: false } } }).targets.npm?.tag,
        ).toBeNull();
    });

    it("validates ci.setup action refs, with inputs, and job scoping", () => {
        const valid = ciSchema.parse({
            adapter: "github-actions",
            setup: [
                {
                    name: "Install Omni",
                    uses: "./.github/actions/setup-omni",
                    with: { version: "1.x", cache: true, retries: 3 },
                },
                {
                    uses: "dtolnay/rust-toolchain@631a55b12751854ce901e0a3918898b02348242e",
                    jobs: ["build"],
                },
            ],
        });
        expect(valid.setup).toHaveLength(2);

        expect(
            ciSchema.safeParse({
                adapter: "github-actions",
                setup: [{ uses: "dtolnay/rust-toolchain@stable" }],
            }).success,
        ).toBe(false);

        expect(
            ciSchema.safeParse({
                adapter: "github-actions",
                setup: [{ uses: "./.github/actions/../escape" }],
            }).success,
        ).toBe(false);

        expect(
            ciSchema.safeParse({
                adapter: "github-actions",
                setup: [
                    {
                        uses: "./.github/actions/setup-omni",
                        with: { token: "${{ secrets.NPM_TOKEN }}" },
                    },
                ],
            }).success,
        ).toBe(false);

        expect(
            ciSchema.safeParse({
                adapter: "github-actions",
                setup: [{ uses: "./.github/actions/setup-omni", jobs: [] }],
            }).success,
        ).toBe(false);
    });
});
