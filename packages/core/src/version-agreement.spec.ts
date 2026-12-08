import { describe, expect, it } from "vitest";
import { versionAgreement } from "./version-agreement.ts";

describe("versionAgreement", () => {
    it("passes when every manifest matches the tag", () => {
        expect(
            versionAgreement("1.2.3", [
                { path: "package.json", version: "1.2.3" },
                { path: "apps/cli/package.json", version: "1.2.3" },
            ]),
        ).toEqual([]);
    });

    it("reports every mismatch", () => {
        const problems = versionAgreement("1.2.3", [
            { path: "package.json", version: "1.2.2" },
            { path: "apps/cli/package.json", version: "1.2.3" },
        ]);

        expect(problems).toEqual(["package.json is 1.2.2, expected 1.2.3"]);
    });

    it("fails closed without any source", () => {
        expect(versionAgreement("1.2.3", [])).toHaveLength(1);
    });
});
