import type { Channel } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { changelogRange, nextCounter, planVersion, versionOfTag } from "./planning.ts";

const rc: Channel = {
    name: "rc",
    rank: 1,
    preRelease: "-rc.N",
    supports: ["major", "minor", "patch"],
    targets: { npm: { exact: true } },
    trigger: "tag",
    versionScheme: "counter",
};

const stable: Channel = {
    name: "stable",
    rank: 2,
    preRelease: null,
    supports: ["major", "minor", "patch"],
    targets: { npm: { exact: true } },
    trigger: "tag",
    versionScheme: "counter",
};

const channels = [rc, stable];

describe("versionOfTag", () => {
    it("extracts the version from common tag shapes", () => {
        expect(versionOfTag("v1.2.3")).toBe("1.2.3");
        expect(versionOfTag("pkg-v1.2.3-rc.1")).toBe("1.2.3-rc.1");
    });
});

describe("nextCounter", () => {
    it("continues the highest counter for the base and channel", () => {
        expect(nextCounter("1.3.0", rc, ["pkg-v1.3.0-rc.9", "v1.3.0-rc.2"])).toBe(10n);
        expect(nextCounter("1.3.0", rc, [])).toBe(1n);
    });
});

describe("planVersion", () => {
    it("plans the detected stable base", () => {
        const result = planVersion({
            channel: stable,
            channels,
            tags: ["v1.2.3"],
            detected: "1.2.4",
            current: "1.2.3",
        });

        expect(result.problems).toEqual([]);
        expect(result.plan?.version).toBe("1.2.4");
        expect(result.plan?.kind).toBe("patch");
        expect(result.plan?.counter).toBeNull();
    });

    it("appends the next pre-release counter", () => {
        const result = planVersion({
            channel: rc,
            channels,
            tags: ["v1.3.0-rc.1"],
            detected: "1.3.0",
            current: "1.2.3",
        });

        expect(result.plan?.version).toBe("1.3.0-rc.2");
        expect(result.plan?.counter).toBe(2n);
    });

    it("returns no plan when nothing was detected", () => {
        const result = planVersion({
            channel: stable,
            channels,
            tags: [],
            detected: null,
            current: "1.2.3",
        });

        expect(result.plan).toBeNull();
        expect(result.problems).toEqual([]);
    });

    it("uses an explicit version", () => {
        const result = planVersion({
            channel: stable,
            channels,
            tags: ["v1.2.3"],
            detected: null,
            explicit: "2.0.0",
            current: "1.2.3",
        });

        expect(result.plan?.version).toBe("2.0.0");
        expect(result.plan?.kind).toBe("major");
    });

    it("refuses a pre-release after the stable exists", () => {
        const result = planVersion({
            channel: rc,
            channels,
            tags: ["v1.0.0"],
            detected: null,
            explicit: "1.0.0-rc.2",
            current: "0.9.0",
        });

        expect(result.plan).toBeNull();
        expect(result.problems.join(" ")).toContain("go backwards");
    });

    it("refuses a kind the channel does not support", () => {
        const patchesOnly: Channel = { ...stable, supports: ["patch"] };
        const result = planVersion({
            channel: patchesOnly,
            channels: [rc, patchesOnly],
            tags: [],
            detected: "1.3.0",
            current: "1.2.3",
        });

        expect(result.plan).toBeNull();
        expect(result.problems.join(" ")).toContain("does not support a minor release");
    });

    it("refuses a version that is not newer than current", () => {
        const result = planVersion({
            channel: stable,
            channels,
            tags: ["v1.2.3"],
            detected: null,
            explicit: "1.2.3",
            current: "1.2.3",
        });

        expect(result.plan).toBeNull();
        expect(result.problems.join(" ")).toContain("not newer");
    });
});

describe("changelogRange", () => {
    it("uses the previous stable for a stable release", () => {
        const range = changelogRange("1.2.0", ["v1.1.0", "v1.1.1-rc.1"]);
        expect(range.from).toBe("1.1.0");
        expect(range.to).toBe("1.2.0");
    });

    it("uses the previous tag of any kind for a pre-release", () => {
        const range = changelogRange("1.1.0-rc.2", ["v1.1.0-rc.1", "v1.0.0"]);
        expect(range.from).toBe("1.1.0-rc.1");
    });

    it("returns null from when there is no earlier tag", () => {
        expect(changelogRange("1.0.0", [])).toEqual({ from: null, to: "1.0.0" });
    });
});
