import { versionGroupSchema } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { lineTags } from "./lines.ts";

describe("lineTags", () => {
    it("matches only tags belonging to the requested group when using {{groupBaseName}}", () => {
        const solid = versionGroupSchema.parse({
            role: "driver",
            tag: "{{groupBaseName}}-v{{version}}",
            versionSource: "packages/solid/package.json",
            files: [{ path: "packages/solid/package.json", kind: "manifest" }],
        });

        const tags = [
            "v0.1.0-rc.1",
            "react-v0.1.0-rc.1",
            "react-native-v0.1.0-rc.1",
            "solid-v0.1.0-rc.1",
        ];

        expect(lineTags(solid, tags, "@pureform/solid")).toEqual([
            { tag: "solid-v0.1.0-rc.1", version: "0.1.0-rc.1" },
        ]);
        expect(lineTags(solid, ["v0.1.0-rc.1", "react-v0.1.0-rc.1"], "@pureform/solid")).toEqual(
            [],
        );
    });

    it("uses path.posix.basename and literal callback replacement for special group names", () => {
        const group = versionGroupSchema.parse({
            role: "driver",
            tag: "{{groupBaseName}}-v{{version}}",
            versionSource: "packages/solid/package.json",
            files: [{ path: "packages/solid/package.json", kind: "manifest" }],
        });

        expect(lineTags(group, ["solid-v1.0.0"], "solid/")).toEqual([
            { tag: "solid-v1.0.0", version: "1.0.0" },
        ]);
        expect(lineTags(group, ["price$&-v1.0.0"], "@acme/price$&")).toEqual([
            { tag: "price$&-v1.0.0", version: "1.0.0" },
        ]);
    });
});
