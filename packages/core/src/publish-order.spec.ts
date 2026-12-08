import { describe, expect, it } from "vitest";
import { publishOrder } from "./publish-order.ts";

const packages = [
    { name: "@acme/contracts" },
    { name: "@acme/sdk", after: ["@acme/contracts"] },
    { name: "@acme/cli", after: ["@acme/sdk", "@acme/contracts"] },
];

describe("publishOrder", () => {
    it("accepts a topological order", () => {
        expect(publishOrder(["@acme/contracts", "@acme/sdk", "@acme/cli"], packages)).toEqual([]);
    });

    it("rejects a dependency that comes later", () => {
        expect(
            publishOrder(["@acme/sdk", "@acme/contracts", "@acme/cli"], packages).join(" "),
        ).toContain("must be published after @acme/contracts");
    });

    it("rejects a missing package and a missing dependency", () => {
        const problems = publishOrder(
            ["@acme/sdk", "@acme/cli"],
            [{ name: "@acme/cli", after: ["@acme/missing"] }, { name: "@acme/other" }],
        ).join(" ");

        expect(problems).toContain("missing from the publish order");
        expect(problems).toContain("not in the order");
    });

    it("rejects duplicates in the order", () => {
        expect(publishOrder(["@acme/sdk", "@acme/sdk"], []).join(" ")).toContain("duplicate");
    });
});
