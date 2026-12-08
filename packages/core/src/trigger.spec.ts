import { describe, expect, it } from "vitest";
import { triggerMatches } from "./trigger.ts";

describe("triggerMatches", () => {
    it("matches an include glob", () => {
        expect(
            triggerMatches({ from: "paths", include: ["packages/core/**"] }, [
                "packages/core/src/index.ts",
                "docs/readme.md",
            ]),
        ).toBe(true);
    });

    it("does not match outside the include globs", () => {
        expect(
            triggerMatches({ from: "paths", include: ["packages/core/**"] }, [
                "packages/other/src/index.ts",
            ]),
        ).toBe(false);
    });

    it("lets exclude win", () => {
        expect(
            triggerMatches(
                {
                    from: "paths",
                    include: ["packages/core/**"],
                    exclude: ["**/*.md"],
                },
                ["packages/core/README.md"],
            ),
        ).toBe(false);
    });

    it("treats an empty include as all paths", () => {
        expect(triggerMatches({ from: "paths" }, [".github/workflows/ci.yaml"])).toBe(true);
        expect(triggerMatches({ from: "paths", include: [] }, ["src/index.ts"])).toBe(true);
    });

    it("does not evaluate non-path triggers", () => {
        expect(triggerMatches({ from: "manual" }, ["src/index.ts"])).toBe(false);
        expect(triggerMatches({ from: "deps" }, ["src/index.ts"])).toBe(false);
    });
});
