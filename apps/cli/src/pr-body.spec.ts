import { configSchema } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { renderReleasePrBody } from "./pr-body.ts";

describe("renderReleasePrBody", () => {
    it("renders the Launchpad-style release summary and changelog", () => {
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
            channel: config.channels[0]!,
            notes: [{ content: "## [v0.2.0-rc.1] - 2026-12-11\n#### Features\n- add foo" }],
        });

        expect(body).toContain(
            "Release **v0.2.0-rc.1** (rc channel), opened by the release PR workflow.",
        );
        expect(body).toContain("(base `0.1.0`)");
        expect(body).toContain("Merging this pull request does **not** publish anything.");
        expect(body).toContain("`CI Passed`");
        expect(body).toContain("`release-tag.yaml`");
        expect(body).toContain("## Changelog");
        expect(body).toContain("#### Features");
    });
});
