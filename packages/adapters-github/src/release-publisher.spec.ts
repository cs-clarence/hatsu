import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandResult, CommandRunner, PublishContext } from "@hatsu-js/plugin-api";
import { afterEach, describe, expect, it } from "vitest";
import { GitHubReleasePublisher, validateGitHubReleaseOptions } from "./release-publisher.ts";

class FakeRunner implements CommandRunner {
    readonly calls: string[][] = [];
    private readonly handler: (command: readonly string[]) => CommandResult;
    constructor(handler: (command: readonly string[]) => CommandResult) {
        this.handler = handler;
    }
    async run(command: readonly string[]) {
        this.calls.push([...command]);
        return this.handler(command);
    }
}

const ok = (stdout = ""): CommandResult => ({ code: 0, stdout, stderr: "" });
const missing: CommandResult = { code: 1, stdout: "", stderr: "release not found (HTTP 404)" };

const dirs: string[] = [];
async function tempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "hatsu-gh-release-"));
    dirs.push(dir);
    return dir;
}

afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function ctx(artifactsDir?: string, preRelease: string | null = "-rc.N"): PublishContext {
    return {
        config: {
            repository: {
                forge: "github",
                owner: "acme",
                name: "widget",
                baseBranch: "main",
                tagPrefix: "v",
            },
        } as PublishContext["config"],
        line: "core",
        tag: "v0.2.0-rc.1",
        version: "0.2.0-rc.1",
        channel: {
            name: preRelease ? "rc" : "stable",
            rank: 1,
            preRelease,
            supports: ["major", "minor", "patch"],
            targets: { "github-release": { exact: true } },
            trigger: "tag",
            versionScheme: "counter",
        },
        artifactsDir,
        dryRun: false,
    };
}

describe("validateGitHubReleaseOptions", () => {
    it("accepts valid options and rejects unknown keys", () => {
        expect(validateGitHubReleaseOptions({ assets: ["dist/hatsu.mjs"], draft: false }).ok).toBe(
            true,
        );
        expect(validateGitHubReleaseOptions({ typo: true }).ok).toBe(false);
    });
});

describe("GitHubReleasePublisher", () => {
    it("creates a prerelease with assets when none exists", async () => {
        const dir = await tempDir();
        await writeFile(path.join(dir, "hatsu.mjs"), "console.log(1);");
        await writeFile(path.join(dir, "SHA256SUMS"), "abc  hatsu.mjs\n");

        const runner = new FakeRunner((command) => (command[2] === "view" ? missing : ok()));
        const publisher = new GitHubReleasePublisher(
            "github-release",
            { assets: ["apps/cli/dist/bundle/hatsu.mjs"] },
            runner,
        );

        await publisher.publish(ctx(dir), [{ target: "0.2.0-rc.1", action: "create" }]);

        const create = runner.calls.find((call) => call[2] === "create");
        expect(create).toBeDefined();
        expect(create).toContain("--prerelease");
        expect(create).toContain("--verify-tag");
        expect(create).toContain(path.join(dir, "hatsu.mjs"));
        expect(create).toContain(path.join(dir, "SHA256SUMS"));
    });

    it("inspects release presence and expected assets", async () => {
        const runner = new FakeRunner(() =>
            ok(JSON.stringify({ tagName: "v0.2.0-rc.1", assets: [{ name: "hatsu.mjs" }] })),
        );
        const publisher = new GitHubReleasePublisher(
            "github-release",
            { assets: ["apps/cli/dist/bundle/hatsu.mjs"] },
            runner,
        );

        expect(await publisher.inspect(ctx(), "0.2.0-rc.1")).toEqual({
            complete: true,
            problems: [],
        });
    });
});
