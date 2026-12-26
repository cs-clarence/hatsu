import type { Channel } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { planPublish, renderTarget } from "./publish-policy.ts";

const channel: Channel = {
    name: "stable",
    rank: 1,
    preRelease: null,
    supports: ["major", "minor", "patch"],
    targets: {
        npm: { exact: true, tag: "latest" },
        ghcr: { exact: true, tags: ["{{X.Y}}", "latest"] },
    },
    trigger: "tag",
    versionScheme: "counter",
};

describe("renderTarget", () => {
    it("renders the template variables", () => {
        expect(renderTarget("{{X}}-{{X.Y}}-{{version}}-{{channel}}", "1.2.3", channel)).toBe(
            "1-1.2-1.2.3-stable",
        );
    });
});

describe("planPublish", () => {
    it("creates an exact target and moves a floating one", () => {
        const result = planPublish({
            version: "1.2.3",
            channel,
            publisherId: "npm",
            states: {
                "1.2.3": { exists: false },
                latest: { exists: true, version: "1.2.2" },
            },
        });

        expect(result.problems).toEqual([]);
        expect(result.plan).toEqual([
            { target: "1.2.3", action: "create" },
            { target: "latest", action: "move" },
        ]);
    });

    it("skips targets already at the version", () => {
        const result = planPublish({
            version: "1.2.3",
            channel,
            publisherId: "npm",
            states: {
                "1.2.3": { exists: true, version: "1.2.3" },
                latest: { exists: true, version: "1.2.3" },
            },
        });

        expect(result.plan).toEqual([
            { target: "1.2.3", action: "skip" },
            { target: "latest", action: "skip" },
        ]);
    });

    it("refuses a backward floating move", () => {
        const result = planPublish({
            version: "1.2.3",
            channel,
            publisherId: "npm",
            states: {
                "1.2.3": { exists: false },
                latest: { exists: true, version: "2.0.0" },
            },
        });

        expect(result.plan).toEqual([]);
        expect(result.problems.join(" ")).toContain("go backwards");
    });

    it("moves a floating target when all resources are at or behind the version", () => {
        const result = planPublish({
            version: "1.2.3",
            channel,
            publisherId: "npm",
            states: {
                "1.2.3": { exists: false },
                latest: {
                    exists: true,
                    resources: {
                        "@acme/a": { version: "1.2.2" },
                        "@acme/b": { version: "0.0.0" },
                    },
                },
            },
        });

        expect(result.problems).toEqual([]);
        expect(result.plan).toEqual([
            { target: "1.2.3", action: "create" },
            { target: "latest", action: "move" },
        ]);
    });

    it("refuses a floating move when any resource is ahead of the version", () => {
        const result = planPublish({
            version: "1.2.3",
            channel,
            publisherId: "npm",
            states: {
                "1.2.3": { exists: false },
                latest: {
                    exists: true,
                    resources: {
                        "@acme/a": { version: "2.0.0" },
                        "@acme/b": { version: "0.0.0" },
                    },
                },
            },
        });

        expect(result.plan).toEqual([]);
        expect(result.problems.join(" ")).toContain("@acme/a");
        expect(result.problems.join(" ")).toContain("go backwards");
    });

    it("refuses to overwrite a different exact version", () => {
        const result = planPublish({
            version: "1.2.3",
            channel,
            publisherId: "npm",
            states: {
                "1.2.3": { exists: true, version: "1.2.2" },
                latest: { exists: true, version: "1.2.2" },
            },
        });

        expect(result.problems.join(" ")).toContain("already exists");
    });

    it("fails closed when a target state is missing", () => {
        const result = planPublish({
            version: "1.2.3",
            channel,
            publisherId: "npm",
            states: { "1.2.3": { exists: false } },
        });

        expect(result.problems.join(" ")).toContain("no snapshot for target latest");
    });

    it("refuses a channel without targets for the publisher", () => {
        const result = planPublish({
            version: "1.2.3",
            channel,
            publisherId: "crates",
            states: {},
        });

        expect(result.problems.join(" ")).toContain("no targets");
    });
});
