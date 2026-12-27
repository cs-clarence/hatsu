import { configSchema } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { validateAdapterOptions } from "./validate-options.ts";

function baseConfig(overrides: Record<string, unknown> = {}) {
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
            },
        },
        ...overrides,
    });
}

describe("validateAdapterOptions", () => {
    it("accepts valid nested options for engine, ci, and publishers", () => {
        const config = baseConfig({
            engine: { adapter: "git-cliff", options: { config: "cliff.toml" } },
            ci: { adapter: "github-actions", options: { tagWaitWorkflows: ["CI"] } },
            publish: {
                enabled: true,
                publishers: [
                    {
                        id: "npm",
                        adapter: "npm",
                        options: {
                            provenance: true,
                            packages: [{ name: "@acme/widget", dir: "." }],
                        },
                    },
                ],
            },
        });
        expect(validateAdapterOptions(config)).toEqual([]);
    });

    it("rejects unknown and invalid adapter options with scoped diagnostics", () => {
        const config = baseConfig({
            engine: { adapter: "git-cliff", options: { typo: true } },
            ci: { adapter: "github-actions", options: { tagWaitWorkflows: [123] } },
            publish: {
                enabled: true,
                publishers: [
                    {
                        id: "npm",
                        adapter: "npm",
                        options: { provinance: true, packages: [] },
                    },
                ],
            },
        });

        const problems = validateAdapterOptions(config);
        expect(problems).toContain('engine.options: unknown git-cliff option "typo"');
        expect(problems).toContain(
            "ci.options: tagWaitWorkflows must be an array of non-empty strings",
        );
        expect(problems).toContain(
            'publish.publishers[npm].options: unknown npm publisher option "provinance"',
        );
        expect(problems).toContain(
            "publish.publishers[npm].options: npm publisher needs a non-empty packages list",
        );
    });

    it("validates cloudflare-pages publisher options", () => {
        const valid = baseConfig({
            publish: {
                enabled: true,
                publishers: [
                    {
                        id: "pages",
                        adapter: "cloudflare-pages",
                        options: {
                            projects: [{ name: "my-docs", dir: "apps/docs/dist" }],
                            postVerify: true,
                        },
                    },
                ],
            },
        });
        expect(validateAdapterOptions(valid)).toEqual([]);

        const invalid = baseConfig({
            publish: {
                enabled: true,
                publishers: [
                    {
                        id: "pages",
                        adapter: "builtin/cloudflare-pages",
                        options: {
                            projects: [{ name: "Invalid_Name", dir: "../escape" }],
                            unknownKey: true,
                        },
                    },
                ],
            },
        });
        const problems = validateAdapterOptions(invalid);
        expect(problems.some((p) => p.includes("publish.publishers[pages].options:"))).toBe(true);
        expect(problems.some((p) => p.includes("unknownKey"))).toBe(true);
    });
});
