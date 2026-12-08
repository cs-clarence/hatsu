import { describe, expect, it } from "vitest";
import { compareSemver } from "./semver-compare.ts";

describe("compareSemver", () => {
    it("orders the numeric core", () => {
        expect(compareSemver("1.0.0", "1.0.1")).toBe(-1);
        expect(compareSemver("1.10.0", "1.9.9")).toBe(1);
        expect(compareSemver("2.0.0", "2.0.0")).toBe(0);
    });

    it("sorts a pre-release before its release", () => {
        expect(compareSemver("1.0.0-alpha", "1.0.0")).toBe(-1);
        expect(compareSemver("1.0.0", "1.0.0-rc.1")).toBe(1);
    });

    it("compares pre-release identifiers by the SemVer rules", () => {
        expect(compareSemver("1.0.0-alpha.1", "1.0.0-alpha.beta")).toBe(-1);
        expect(compareSemver("1.0.0-beta.2", "1.0.0-beta.11")).toBe(-1);
        expect(compareSemver("1.0.0-rc.1", "1.0.0-rc.1.1")).toBe(-1);
    });

    it("ignores build metadata", () => {
        expect(compareSemver("1.0.0+build.5", "1.0.0")).toBe(0);
    });
});
