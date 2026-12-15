import { describe, expect, it } from "vitest";
import { formatPlanReport, formatPlanSkipMessage, skipLinePlan } from "./plan-report.ts";

describe("formatPlanSkipMessage", () => {
    it("formats no-matching-changes with tag, base version, commit count, and last commit", () => {
        const message = formatPlanSkipMessage({
            line: "@pureform/icons-iconify",
            channel: "rc",
            reason: "no-matching-changes",
            current: "0.1.0-rc.1",
            latestTag: "icons-iconify-v0.1.0-rc.1",
            latestVersion: "0.1.0-rc.1",
            baseRef: "icons-iconify-v0.1.0-rc.1",
            commitsSinceBase: 3,
            lastCommit: {
                sha: "92a214856950ec5cddac667c353e5350fd4f4384",
                subject: "feat(solid-demo): adopt updated @pureform/solid components (#38)\n\nbody",
            },
        });

        expect(message).toBe(
            "@pureform/icons-iconify: no changes matching trigger paths on channel rc (latest tag icons-iconify-v0.1.0-rc.1; base version 0.1.0-rc.1; 3 commits since tag; latest commit 92a21485 feat(solid-demo): adopt updated @pureform/solid components (#38))",
        );
    });

    it("formats no-releasable-commits when untagged with current manifest version", () => {
        const message = formatPlanSkipMessage({
            line: "@pureform/core",
            channel: "stable",
            reason: "no-releasable-commits",
            current: "0.1.0",
            latestTag: null,
            latestVersion: null,
            baseRef: null,
            commitsSinceBase: 1,
            lastCommit: {
                sha: "abcdef1234567890",
                subject: "chore(core): tidy docs",
            },
        });

        expect(message).toBe(
            "@pureform/core: no release-triggering commits on channel stable (no prior tag; base version 0.1.0; 1 commit since history start; latest commit abcdef12 chore(core): tidy docs)",
        );
    });

    it("includes current version when manifest differs from latest tag version", () => {
        const message = formatPlanSkipMessage({
            line: "core",
            channel: "rc",
            reason: "no-releasable-commits",
            current: "0.2.0-rc.1",
            latestTag: "v0.1.0",
            latestVersion: "0.1.0",
            baseRef: "v0.1.0",
            commitsSinceBase: 2,
            lastCommit: null,
        });

        expect(message).toContain("latest tag v0.1.0");
        expect(message).toContain("base version 0.1.0");
        expect(message).toContain("current version 0.2.0-rc.1");
        expect(message).toContain("2 commits since tag");
    });

    it("formats no-commits-since-baseline with baseline sha", () => {
        const message = formatPlanSkipMessage({
            line: "core",
            channel: "nightly",
            reason: "no-commits-since-baseline",
            current: "0.4.1",
            latestTag: "v0.4.1",
            latestVersion: "0.4.1",
            baseRef: "deadbeef12345678",
            commitsSinceBase: 0,
            lastCommit: {
                sha: "deadbeef12345678",
                subject: "chore(release): v0.4.1",
            },
        });

        expect(message).toContain("no new commits on channel nightly");
        expect(message).toContain("baseline deadbeef");
        expect(message).toContain("0 commits since baseline");
    });

    it("labels commit count with baseline when baseRef differs from latestTag", () => {
        const message = formatPlanSkipMessage({
            line: "core",
            channel: "nightly",
            reason: "no-matching-changes",
            current: "0.4.1",
            latestTag: "v0.4.1",
            latestVersion: "0.4.1",
            baseRef: "feedface12345678",
            commitsSinceBase: 2,
            lastCommit: {
                sha: "1122334455667788",
                subject: "docs: update readme",
            },
        });

        expect(message).toContain("latest tag v0.4.1");
        expect(message).toContain("baseline feedface");
        expect(message).toContain("2 commits since baseline");
    });
});

describe("formatPlanReport", () => {
    it("renders planned releases, skipped lines, and problems as Markdown tables", () => {
        const skipped = skipLinePlan({
            line: "@pureform/icons-iconify",
            channel: "rc",
            reason: "no-matching-changes",
            current: "0.1.0-rc.1",
            latestTag: "icons-iconify-v0.1.0-rc.1",
            latestVersion: "0.1.0-rc.1",
            baseRef: "icons-iconify-v0.1.0-rc.1",
            commitsSinceBase: 2,
            lastCommit: {
                sha: "92a214856950ec5cddac667c353e5350fd4f4384",
                subject: "chore: pipes | should escape",
            },
        });

        const report = formatPlanReport({
            plans: [
                {
                    line: "core",
                    channel: "rc",
                    version: "0.5.0-rc.1",
                    base: "0.5.0",
                    previousTag: "v0.4.1",
                    kind: "minor",
                },
            ],
            skipped: [skipped],
            problems: ["broken: missing version source"],
        });

        expect(report).toContain("### Planned Releases");
        expect(report).toContain(
            "| Line | Channel | Version | Target Base | Previous Release Tag | Kind |",
        );
        expect(report).toContain("| `core` | `rc` | `0.5.0-rc.1` | `0.5.0` | `v0.4.1` | minor |");
        expect(report).toContain("### Skipped Lines (No Release PR)");
        expect(report).toContain("No matching path changes");
        expect(report).toContain("`0.1.0-rc.1` · tag `icons-iconify-v0.1.0-rc.1`");
        expect(report).toContain("2 commits · `92a21485` chore: pipes \\| should escape");
        expect(report).toContain("### Plan Problems");
        expect(report).toContain("- broken: missing version source");
        expect(report).toContain("<summary>Column legend</summary>");
        expect(report).toContain("**Target Base**");
        expect(report).toContain("**Previous Release Tag**");
        expect(report).toContain("target version's components");
    });

    it("uses a longer backtick delimiter when previousTag contains backticks", () => {
        const report = formatPlanReport({
            plans: [
                {
                    line: "core",
                    channel: "stable",
                    version: "1.2.4",
                    base: "1.2.4",
                    previousTag: "core`tag-v1.2.3",
                    kind: "patch",
                },
            ],
            skipped: [],
            problems: [],
        });

        expect(report).toContain("| ``core`tag-v1.2.3`` |");
    });
});
