import type { Publisher, PublisherInitContext, PublisherInitResult } from "@hatsu-js/plugin-api";
import { configSchema, type ReleaseConfig } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { executePublisherInit } from "./publisher-init.ts";

function makeConfig(extraDrivers = false): ReleaseConfig {
    return configSchema.parse({
        repository: { forge: "github", owner: "acme", name: "widget" },
        engine: { adapter: "git-cliff" },
        channels: [
            {
                name: "stable",
                rank: 1,
                preRelease: null,
                supports: ["major", "minor", "patch"],
                targets: { npm: { tag: "latest" }, pages: { tag: "production" } },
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
                ...(extraDrivers
                    ? {
                          docs: {
                              role: "driver",
                              tag: "docs-v{{version}}",
                              versionSource: "apps/docs/package.json",
                              files: [{ path: "apps/docs/package.json", kind: "manifest" }],
                          },
                      }
                    : {}),
            },
        },
    });
}

function fakePublisher(
    id: string,
    initFn?: (ctx: PublisherInitContext) => Promise<PublisherInitResult>,
): Publisher {
    return {
        id,
        capabilities: {
            build: false,
            stage: false,
            attest: false,
            smoke: false,
            inspect: false,
            postVerify: false,
            init: Boolean(initFn),
        },
        snapshot: async () => ({}),
        publish: async () => [],
        inspect: async () => ({ complete: true, problems: [] }),
        ...(initFn ? { init: initFn } : {}),
    };
}

describe("executePublisherInit", () => {
    it("initializes supported publishers, skips unsupported ones, and collects problems", async () => {
        const seen: PublisherInitContext[] = [];
        const publishers: Publisher[] = [
            fakePublisher("pages", async (ctx) => {
                seen.push(ctx);
                return {
                    resources: [{ resource: "my-docs", status: "created" }],
                    hints: [],
                    problems: [],
                };
            }),
            fakePublisher("gh"),
            fakePublisher("npm", async () => ({
                resources: [{ resource: "@acme/a", status: "existing" }],
                hints: ["Configure OIDC"],
                problems: ["unmanaged baseline"],
            })),
        ];

        const summary = await executePublisherInit(
            makeConfig(),
            { dryRun: true, adoptBaseline: true, seedVersion: "0.0.1-init.0" },
            () => publishers,
        );

        expect(summary.line).toBe("core");
        expect(summary.seedVersion).toBe("0.0.1-init.0");
        expect(summary.adoptBaseline).toBe(true);
        expect(summary.dryRun).toBe(true);
        expect(seen).toHaveLength(1);
        expect(seen[0]?.seedVersion).toBe("0.0.1-init.0");

        expect(summary.publishers.map((p) => [p.publisher, p.supported])).toEqual([
            ["pages", true],
            ["gh", false],
            ["npm", true],
        ]);
        expect(summary.publishers[1]?.result.resources[0]?.status).toBe("skipped");
        expect(summary.problems).toEqual(["npm: unmanaged baseline"]);
    });

    it("filters by --publisher and rejects unknown publisher IDs", async () => {
        const publishers = [
            fakePublisher("pages", async () => ({ resources: [], hints: [], problems: [] })),
            fakePublisher("npm", async () => ({ resources: [], hints: [], problems: [] })),
        ];

        const filtered = await executePublisherInit(
            makeConfig(),
            { publisher: "pages", dryRun: false },
            () => publishers,
        );
        expect(filtered.publishers.map((p) => p.publisher)).toEqual(["pages"]);

        await expect(
            executePublisherInit(
                makeConfig(),
                { publisher: "missing", dryRun: false },
                () => publishers,
            ),
        ).rejects.toThrow(/unknown publisher/);
    });

    it("requires --line when multiple driver groups exist and rejects invalid --seed-version", async () => {
        await expect(
            executePublisherInit(makeConfig(true), { dryRun: false }, () => []),
        ).rejects.toThrow(/specify --line/);

        await expect(
            executePublisherInit(
                makeConfig(),
                { dryRun: false, seedVersion: "not-a-semver" },
                () => [],
            ),
        ).rejects.toThrow(/invalid --seed-version/);
    });
});
