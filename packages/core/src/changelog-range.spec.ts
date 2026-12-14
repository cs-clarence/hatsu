import type { Channel } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { planChangelogRange } from "./changelog-range.ts";

const makeChannel = (name: string, rank: number, preRelease: string | null): Channel => ({
    name,
    rank,
    preRelease,
    supports: ["major", "minor", "patch"],
    targets: { npm: { exact: true, tag: name } },
    trigger: "tag",
    versionScheme: "counter",
});

const alpha = makeChannel("alpha", 1, "-alpha.N");
const beta = makeChannel("beta", 2, "-beta.N");
const rc = makeChannel("rc", 3, "-rc.N");
const stable = makeChannel("stable", 4, null);
const channels = [alpha, beta, rc, stable];

describe("planChangelogRange", () => {
    it("rolls up lower-ranked channels into one section across 4 channels", () => {
        expect(
            planChangelogRange({
                version: "0.2.0-beta.1",
                channel: beta,
                channels,
                tags: ["0.1.0", "0.2.0-alpha.1", "0.2.0-alpha.2"],
            }),
        ).toEqual({
            from: "0.1.0",
            to: "0.2.0-beta.1",
            skipVersions: ["0.2.0-alpha.1", "0.2.0-alpha.2"],
        });

        expect(
            planChangelogRange({
                version: "0.2.0-rc.1",
                channel: rc,
                channels,
                tags: ["0.1.0", "0.2.0-alpha.1", "0.2.0-beta.1", "0.2.0-beta.2"],
            }),
        ).toEqual({
            from: "0.1.0",
            to: "0.2.0-rc.1",
            skipVersions: ["0.2.0-alpha.1", "0.2.0-beta.1", "0.2.0-beta.2"],
        });

        expect(
            planChangelogRange({
                version: "0.2.0",
                channel: stable,
                channels,
                tags: ["0.1.0", "0.2.0-alpha.1", "0.2.0-beta.1", "0.2.0-rc.1", "0.2.0-rc.2"],
            }),
        ).toEqual({
            from: "0.1.0",
            to: "0.2.0",
            skipVersions: ["0.2.0-alpha.1", "0.2.0-beta.1", "0.2.0-rc.1", "0.2.0-rc.2"],
        });
    });

    it("uses the newest same-channel or higher-channel tag as the base", () => {
        expect(
            planChangelogRange({
                version: "0.2.0-rc.2",
                channel: rc,
                channels,
                tags: ["0.1.0", "0.2.0-alpha.1", "0.2.0-rc.1"],
            }),
        ).toEqual({
            from: "0.2.0-rc.1",
            to: "0.2.0-rc.2",
            skipVersions: [],
        });

        expect(
            planChangelogRange({
                version: "0.3.0-rc.1",
                channel: rc,
                channels,
                tags: ["0.1.0", "0.2.0-rc.1", "0.2.0", "0.3.0-alpha.1"],
            }),
        ).toEqual({
            from: "0.2.0",
            to: "0.3.0-rc.1",
            skipVersions: ["0.3.0-alpha.1"],
        });
    });

    it("uses the immediately preceding tag without skipping when rollup is false", () => {
        expect(
            planChangelogRange({
                version: "0.2.0",
                channel: stable,
                channels,
                tags: ["0.1.0", "0.2.0-rc.1", "0.2.0-rc.2"],
                rollup: false,
            }),
        ).toEqual({
            from: "0.2.0-rc.2",
            to: "0.2.0",
            skipVersions: [],
        });
    });

    it("ignores snapshot channel tags when computing changelog ranges", () => {
        const nightly: Channel = {
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"],
            targets: { npm: { exact: true, tag: "nightly" } },
            trigger: "schedule",
            versionScheme: "snapshot",
        };
        const withNightly = [nightly, rc, stable];

        expect(
            planChangelogRange({
                version: "0.2.0",
                channel: stable,
                channels: withNightly,
                tags: ["0.1.0", "0.2.0-nightly.20261214020000", "0.2.0-rc.1"],
            }),
        ).toEqual({
            from: "0.1.0",
            to: "0.2.0",
            skipVersions: ["0.2.0-rc.1"],
        });
    });
});
