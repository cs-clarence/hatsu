import { configSchema } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { renderReleasePrBody } from "./pr-body.ts";

describe("renderReleasePrBody", () => {
    it("renders the Launchpad-style release summary, table, changelog, and changed files", () => {
        const config = configSchema.parse({
            repository: { forge: "github", owner: "acme", name: "widget" },
            engine: { adapter: "git-cliff" },
            channels: [
                {
                    name: "rc",
                    rank: 1,
                    preRelease: "-rc.N",
                    supports: ["major", "minor", "patch"],
                    targets: { npm: { tag: "next" } },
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
            tagging: { requiredChecks: [{ name: "CI Passed" }] },
        });

        const body = renderReleasePrBody({
            config,
            line: "core",
            version: "0.2.0-rc.1",
            previousVersion: "0.1.0",
            tag: "v0.2.0-rc.1",
            branch: "release/0.2.0-rc.1",
            channel: config.channels[0]!,
            baseSha: "1f3611b1112dc47f6c5b5753cd37dcfb6e695190",
            changedFiles: ["package.json", "CHANGELOG.md"],
            notes: [
                {
                    content:
                        "## [v0.2.0-rc.1](https://github.com/acme/widget/compare/v0.1.0..v0.2.0-rc.1) - 2026-12-11\n#### Features\n- add foo",
                },
            ],
        });

        expect(body).toContain(
            "Release **v0.2.0-rc.1** (rc channel), opened by the release PR workflow.",
        );
        expect(body).toContain("https://github.com/acme/widget/compare/v0.1.0..release/0.2.0-rc.1");
        expect(body).toContain("| Version | `0.1.0` → `0.2.0-rc.1` |");
        expect(body).toContain("| Targets | `npm`: `0.2.0-rc.1`, `next` |");
        expect(body).toContain("| Base | `1f3611b` |");
        expect(body).toContain("## Changelog");
        expect(body).toContain("#### Features");
        expect(body).toContain("<summary>Changed files (2)</summary>");
        expect(body).toContain("- `package.json`");
    });

    it("truncates oversized changelogs to stay under GitHub's PR body limit while keeping summary and changed files", () => {
        const config = configSchema.parse({
            repository: { forge: "github", owner: "acme", name: "widget" },
            engine: { adapter: "git-cliff" },
            channels: [
                {
                    name: "rc",
                    rank: 1,
                    preRelease: "-rc.N",
                    supports: ["major", "minor", "patch"],
                    targets: { npm: { tag: "next" } },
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
        });

        const hugeNotes = Array.from(
            { length: 2000 },
            (_, i) => `- feat(pkg): change number ${i} with extra details`,
        ).join("\n");

        const body = renderReleasePrBody({
            config,
            line: "core",
            version: "0.1.0-rc.1",
            tag: "v0.1.0-rc.1",
            branch: "release/core/0.1.0-rc.1",
            channel: config.channels[0]!,
            baseSha: "1f3611b1112dc47f6c5b5753cd37dcfb6e695190",
            changedFiles: ["package.json", "CHANGELOG.md"],
            notes: [{ content: hugeNotes }],
        });

        expect(body.length).toBeLessThanOrEqual(65_000);
        expect(body).toContain("Release **v0.1.0-rc.1** (rc channel)");
        expect(body).toContain("Changelog truncated to fit the pull request body size limit");
        expect(body).toContain("<summary>Changed files (2)</summary>");
        expect(body).toContain("- `CHANGELOG.md`");
    });

    it("lists tagged followers in the PR body without changing the triggering tag", () => {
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
                },
            },
        });

        const body = renderReleasePrBody({
            config,
            line: "core",
            version: "1.2.3",
            tag: "v1.2.3",
            branch: "release/1.2.3",
            channel: config.channels[0]!,
            baseSha: "1f3611b1112dc47f6c5b5753cd37dcfb6e695190",
            changedFiles: ["package.json", "packages/sdk/package.json"],
        });

        expect(body).toContain("| Tag | `v1.2.3` |");
        expect(body).toContain("| Follower tags | `sdk-v1.2.3` |");
        expect(body).toContain(
            "creates `v1.2.3` (and follower tag `sdk-v1.2.3`) on that commit after the `release-tag` approval, and starts the release workflow at `v1.2.3`",
        );
    });
});
