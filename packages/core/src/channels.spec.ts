import type { Channel } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import {
    channelOf,
    channelProblems,
    regressionProblems,
    registryProblems,
    releaseKind,
} from "./channels.ts";

const channel = (overrides: Partial<Channel> & Pick<Channel, "name" | "rank">): Channel => ({
    preRelease: `-${overrides.name}.N`,
    supports: ["major", "minor", "patch"],
    targets: { npm: { exact: true } },
    trigger: "tag",
    versionScheme: "counter",
    ...overrides,
});

const stable = channel({ name: "stable", rank: 4, preRelease: null });
const rc = channel({ name: "rc", rank: 3 });
const beta = channel({ name: "beta", rank: 2 });
const channels = [stable, rc, beta];

describe("releaseKind", () => {
    it("classifies from the base version", () => {
        expect(releaseKind("1.2.3")).toBe("patch");
        expect(releaseKind("1.2.0")).toBe("minor");
        expect(releaseKind("1.0.0")).toBe("major");
        expect(releaseKind("0.2.0")).toBe("minor");
    });
});

describe("channelOf", () => {
    it("finds stable and registered pre-releases", () => {
        expect(channelOf("1.2.3", channels)).toBe(stable);
        expect(channelOf("1.2.3-rc.1", channels)).toBe(rc);
    });

    it("rejects an unregistered or malformed pre-release", () => {
        expect(channelOf("1.2.3-foo.1", channels)).toBeNull();
        expect(channelOf("1.2.3-rc.01", channels)).toBeNull();
        expect(channelOf("1.2.3-rc", channels)).toBeNull();
    });
});

describe("channelProblems", () => {
    it("refuses a kind the channel does not support", () => {
        const patchesOnly = channel({ name: "hotfix", rank: 5, supports: ["patch"] });
        expect(channelProblems("1.3.0-hotfix.1", [stable, patchesOnly])).toEqual([
            "the hotfix channel does not support a minor release (1.3.0-hotfix.1)",
        ]);
    });
});

describe("regressionProblems", () => {
    it("refuses a lower-ranked channel after a higher one for the same version", () => {
        expect(regressionProblems("1.2.3-beta.1", ["v1.2.3-rc.1"], channels)).toEqual([
            "v1.2.3-rc.1 (rc) exists, so 1.2.3-beta.1 (beta) would go backwards",
        ]);
    });

    it("refuses a pre-release once the stable version exists", () => {
        expect(regressionProblems("1.2.3-rc.2", ["v1.2.3"], channels)).toHaveLength(1);
    });
});

describe("registryProblems", () => {
    it("accepts a valid registry", () => {
        expect(registryProblems(channels)).toEqual([]);
    });

    it("rejects duplicate ranks and a misplaced stable", () => {
        const problems = registryProblems([
            channel({ name: "stable", rank: 3, preRelease: null }),
            channel({ name: "rc", rank: 3 }),
        ]);
        expect(problems).toContain("ranks must be unique");
        expect(problems).toContain("stable must have the highest rank");
    });

    it("accepts a snapshot channel alongside alpha, beta, rc, and stable", () => {
        const nightly = channel({
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            trigger: "schedule",
            versionScheme: "snapshot",
            targets: { npm: { exact: true, tag: "nightly" } },
        });
        const registry = [
            nightly,
            channel({ name: "alpha", rank: 2 }),
            channel({ name: "beta", rank: 3 }),
            channel({ name: "rc", rank: 4 }),
            channel({ name: "stable", rank: 5, preRelease: null }),
        ];

        expect(registryProblems(registry)).toEqual([]);
        expect(channelOf("0.3.0-nightly.20261214020000", registry)?.name).toBe("nightly");
        expect(channelOf("0.3.0-nightly.1", registry)).toBeNull();
    });

    it("rejects snapshot channels with reserved stable targets or wrong preRelease form", () => {
        const bad = [
            channel({
                name: "nightly",
                rank: 1,
                preRelease: "-nightly.N",
                trigger: "schedule",
                versionScheme: "snapshot",
                targets: { npm: { exact: true, tag: "latest" } },
            }),
            channel({ name: "stable", rank: 2, preRelease: null }),
        ];

        const problems = registryProblems(bad).join(" ");
        expect(problems).toContain("snapshot channel pre-release form");
        expect(problems).toContain("reserved for stable");

        const renderedReserved = [
            channel({
                name: "latest",
                rank: 1,
                preRelease: "-latest.{{timestamp}}",
                trigger: "schedule",
                versionScheme: "snapshot",
                targets: { npm: { exact: true, tag: "{{channel}}" } },
            }),
            channel({ name: "stable", rank: 2, preRelease: null }),
        ];
        expect(registryProblems(renderedReserved).join(" ")).toContain("reserved for stable");
    });

    it("isolates snapshot regression from rc while still blocking after stable", () => {
        const nightly = channel({
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            trigger: "schedule",
            versionScheme: "snapshot",
            targets: { npm: { exact: true, tag: "nightly" } },
        });
        const registry = [
            nightly,
            channel({ name: "rc", rank: 2 }),
            channel({ name: "stable", rank: 3, preRelease: null }),
        ];

        expect(
            regressionProblems("0.3.0-nightly.20261215020000", ["v0.3.0-rc.1"], registry),
        ).toEqual([]);
        expect(
            regressionProblems("0.3.0-rc.1", ["v0.3.0-nightly.20261214020000"], registry),
        ).toEqual([]);
        expect(
            regressionProblems("0.3.0-nightly.20261215020000", ["v0.3.0"], registry),
        ).toHaveLength(1);
        expect(
            regressionProblems(
                "0.3.0-nightly.20261214020000",
                ["v0.3.0-nightly.20261215020000"],
                registry,
            ),
        ).toHaveLength(1);
    });
});
