import { describe, expect, it } from "vitest";
import { formatVersion, isStable, parseVersion, versionProblems } from "./version.ts";

describe("parseVersion", () => {
    it("parses a stable version", () => {
        const parsed = parseVersion("1.2.3");
        expect(parsed?.major).toBe(1n);
        expect(parsed?.minor).toBe(2n);
        expect(parsed?.patch).toBe(3n);
        expect(parsed?.preRelease).toBeNull();
    });

    it("keeps pre-release identifiers and drops build metadata from ordering", () => {
        const parsed = parseVersion("1.2.3-rc.1+build.5");
        expect(parsed?.preRelease).toEqual(["rc", "1"]);
        expect(parsed?.build).toEqual(["build", "5"]);
        expect(formatVersion(parsed!)).toBe("1.2.3-rc.1+build.5");
    });

    it("rejects leading zeros in numeric identifiers", () => {
        expect(parseVersion("01.2.3")).toBeNull();
        expect(parseVersion("1.2.3-rc.01")).toBeNull();
    });

    it("rejects malformed versions", () => {
        expect(parseVersion("1.2")).toBeNull();
        expect(parseVersion("1.2.3-")).toBeNull();
        expect(parseVersion("1.2.3+")).toBeNull();
        expect(parseVersion("1.2.3-rc..1")).toBeNull();
    });

    it("reports a problem only for invalid input", () => {
        expect(versionProblems("1.2.3")).toEqual([]);
        expect(versionProblems("nope")).toHaveLength(1);
    });

    it("classifies stable and pre-release versions", () => {
        expect(isStable("1.2.3")).toBe(true);
        expect(isStable("1.2.3-rc.1")).toBe(false);
    });
});
