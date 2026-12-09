import type { CommandRunner, EngineContext } from "@hatsu-js/plugin-api";
import type { Channel } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { CocogittoEngine } from "./index.ts";

class FakeRunner implements CommandRunner {
    readonly calls: string[][] = [];
    constructor(
        private readonly handler: (command: readonly string[]) => {
            code: number;
            stdout: string;
            stderr: string;
        },
    ) {}
    async run(command: readonly string[]) {
        this.calls.push([...command]);
        return this.handler(command);
    }
}

const channel: Channel = {
    name: "stable",
    rank: 1,
    preRelease: null,
    supports: ["major", "minor", "patch"],
    targets: { npm: { exact: true, tag: "latest" } },
    trigger: "tag",
    versionScheme: "counter",
};

const ctx = {
    config: {
        repository: { tagPrefix: "v" },
        versioning: { groups: { core: { tag: "v{{version}}" } } },
    } as unknown as EngineContext["config"],
    line: "core",
};

describe("CocogittoEngine", () => {
    it("returns the base version from cog bump output", async () => {
        const runner = new FakeRunner(() => ({
            code: 0,
            stdout: "core-v0.1.0\nv0.1.0\n",
            stderr: "",
        }));
        const engine = new CocogittoEngine(runner);

        expect(await engine.detect(ctx, channel)).toBe("0.1.0");
        expect(runner.calls[0]).toEqual(["cog", "bump", "--dry-run", "--auto"]);
    });

    it("returns null when nothing warrants a bump", async () => {
        const runner = new FakeRunner(() => ({
            code: 1,
            stdout: "",
            stderr: "No conventional commits",
        }));

        expect(await new CocogittoEngine(runner).detect(ctx, channel)).toBeNull();
    });

    it("fails closed on an unexpected cog error", async () => {
        const runner = new FakeRunner(() => ({ code: 1, stdout: "", stderr: "boom" }));
        await expect(new CocogittoEngine(runner).detect(ctx, channel)).rejects.toThrow("boom");
    });

    it("renders the changelog from the last tag to HEAD", async () => {
        const runner = new FakeRunner(() => ({ code: 0, stdout: "changes", stderr: "" }));

        expect(
            await new CocogittoEngine(runner).changelog(ctx, { from: "0.1.0", to: "0.2.0" }),
        ).toBe("changes");
        expect(runner.calls[0]).toEqual(["cog", "changelog", "v0.1.0..HEAD"]);
    });

    it("uses the group tag template when it has no prefix", async () => {
        const runner = new FakeRunner(() => ({ code: 0, stdout: "changes", stderr: "" }));
        const bare = {
            config: {
                repository: { tagPrefix: "v" },
                versioning: { groups: { core: { tag: "{{version}}" } } },
            } as unknown as EngineContext["config"],
            line: "core",
        };

        await new CocogittoEngine(runner).changelog(bare, { from: "0.1.0", to: "0.2.0" });
        expect(runner.calls[0]).toEqual(["cog", "changelog", "0.1.0..HEAD"]);
    });

    it("reports an invalid message", async () => {
        const runner = new FakeRunner(() => ({ code: 1, stdout: "", stderr: "bad message" }));
        expect(await new CocogittoEngine(runner).verifyMessage(ctx, "nope")).toEqual([
            "bad message",
        ]);
    });
});
