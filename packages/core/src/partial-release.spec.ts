import { describe, expect, it } from "vitest";
import { ledgerProblems } from "./abandonment.ts";
import { completeness } from "./partial-release.ts";

describe("ledgerProblems", () => {
    it("accepts unique stable versions with reasons", () => {
        expect(
            ledgerProblems([
                { version: "1.2.3", reason: "registry incident" },
                { version: "1.2.4", reason: "misconfigured package" },
            ]),
        ).toEqual([]);
    });

    it("rejects pre-releases, duplicates, and empty reasons", () => {
        const problems = ledgerProblems([
            { version: "1.2.3-rc.1", reason: "x" },
            { version: "1.2.4", reason: " " },
            { version: "1.2.4", reason: "again" },
        ]);

        expect(problems.join(" ")).toContain("stable SemVer");
        expect(problems.join(" ")).toContain("needs a reason");
        expect(problems.join(" ")).toContain("listed more than once");
    });
});

describe("completeness", () => {
    const previous = { version: "1.2.3", complete: false, problems: ["missing image"] };

    it("passes when the previous release is complete", () => {
        expect(completeness([{ version: "1.2.3", complete: true, problems: [] }], [])).toEqual([]);
    });

    it("refuses when the previous release is incomplete", () => {
        expect(completeness([previous], []).join(" ")).toContain("1.2.3 is incomplete");
    });

    it("walks past abandoned versions", () => {
        expect(
            completeness(
                [previous, { version: "1.2.2", complete: true, problems: [] }],
                [{ version: "1.2.3", reason: "abandoned" }],
            ),
        ).toEqual([]);
    });

    it("passes when there is no prior release", () => {
        expect(completeness([], [])).toEqual([]);
    });
});
