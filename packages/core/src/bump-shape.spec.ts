import type { VersionGroup } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { bumpShape } from "./bump-shape.ts";

const group: VersionGroup = {
    role: "driver",
    files: [
        { path: "package.json", kind: "manifest" },
        { path: "bun.lock", kind: "lockfile", refresh: ["bun", "install", "--lockfile-only"] },
        {
            path: "src/version.ts",
            kind: "pattern",
            pattern: 'export const VERSION = "(?<version>[^"]+)"',
            replace: 'export const VERSION = "{{version}}"',
        },
    ],
};

describe("bumpShape", () => {
    it("allows every declared file path", () => {
        const shape = bumpShape(group);
        expect(shape.allowedPaths).toHaveLength(3);
        expect(shape.allowedPaths[0]?.test("package.json")).toBe(true);
        expect(shape.allowedPaths[0]?.test("package.json.bak")).toBe(false);
    });

    it("restricts manifests and patterns to their version lines", () => {
        const shape = bumpShape(group);
        expect(shape.versionOnly).toHaveLength(2);
        expect(shape.versionOnly[0]?.line.test('    "version": "1.2.3",')).toBe(true);
        expect(shape.versionOnly[0]?.line.test('    "name": "widget",')).toBe(false);
        expect(shape.versionOnly[1]?.line.test('export const VERSION = "1.2.3"')).toBe(true);
    });

    it("does not line-restrict a lockfile", () => {
        const shape = bumpShape(group);
        expect(shape.versionOnly.some((entry) => entry.path.test("bun.lock"))).toBe(false);
    });
});
