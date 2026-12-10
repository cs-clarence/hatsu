import type { CommandResult, CommandRunner } from "@hatsu-js/plugin-api";
import { describe, expect, it } from "vitest";
import { ACTION_PINS, fetchLatestActionPins, resolveActionPins } from "./actions.ts";

class FakeRunner implements CommandRunner {
    private readonly handler: (command: readonly string[]) => CommandResult;
    constructor(handler: (command: readonly string[]) => CommandResult) {
        this.handler = handler;
    }
    async run(command: readonly string[]) {
        return this.handler(command);
    }
}

const ok = (body: unknown): CommandResult => ({
    code: 0,
    stdout: JSON.stringify(body),
    stderr: "",
});

describe("resolveActionPins", () => {
    it("merges full-SHA overrides onto defaults", () => {
        const custom = "actions/checkout@1111111111111111111111111111111111111111";
        const pins = resolveActionPins({ checkout: custom });
        expect(pins.checkout).toBe(custom);
        expect(pins.setupNode).toBe(ACTION_PINS.setupNode);
    });

    it("rejects unknown keys and non-SHA pins", () => {
        expect(() =>
            resolveActionPins({ unknown: "a/b@1111111111111111111111111111111111111111" }),
        ).toThrow(/unknown ci\.actions key/);
        expect(() => resolveActionPins({ checkout: "actions/checkout@v4" })).toThrow(
            /full 40-character SHA/,
        );
    });
});

describe("fetchLatestActionPins", () => {
    it("resolves latest release tags and dereferences annotated tags", async () => {
        const commitSha = "2222222222222222222222222222222222222222";
        const tagSha = "3333333333333333333333333333333333333333";
        const runner = new FakeRunner((command) => {
            const endpoint = command[4] ?? "";
            if (endpoint.endsWith("/releases/latest")) return ok({ tag_name: "v5.0.0" });
            if (endpoint.includes("actions/checkout/git/ref/tags/v5.0.0")) {
                return ok({ object: { type: "tag", sha: tagSha } });
            }
            if (endpoint.endsWith(`/git/tags/${tagSha}`)) {
                return ok({ object: { type: "commit", sha: commitSha } });
            }
            return ok({ object: { type: "commit", sha: commitSha } });
        });

        const result = await fetchLatestActionPins(runner);
        expect(result.pins.checkout).toBe(`actions/checkout@${commitSha}`);
        expect(result.updates.every((entry) => entry.changed)).toBe(true);
        expect(result.updates[0]?.tag).toBe("v5.0.0");
    });
});
