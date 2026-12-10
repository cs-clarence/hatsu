import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandResult, CommandRunner, PublishContext } from "@hatsu-js/plugin-api";
import { describe, expect, it } from "vitest";
import { NpmPublisher, parseNpmOptions } from "./index.ts";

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
const missing: CommandResult = { code: 1, stdout: "", stderr: "npm ERR! 404 Not Found" };

function context(artifactsDir?: string): PublishContext {
    return {
        config: {} as PublishContext["config"],
        line: "core",
        tag: "v1.2.3",
        version: "1.2.3",
        channel: {
            name: "stable",
            rank: 1,
            preRelease: null,
            supports: ["major", "minor", "patch"],
            targets: { npm: { exact: true, tag: "latest" } },
            trigger: "tag",
            versionScheme: "counter",
        },
        artifactsDir,
        dryRun: false,
    };
}

describe("parseNpmOptions", () => {
    it("parses packages and options", () => {
        expect(
            parseNpmOptions({
                packages: [{ name: "@acme/a", dir: "packages/a" }],
                provenance: true,
                fallbackTag: "retry",
            }),
        ).toEqual({
            packages: [{ name: "@acme/a", dir: "packages/a" }],
            provenance: true,
            fallbackTag: "retry",
        });
    });

    it("rejects an empty package list", () => {
        expect(() => parseNpmOptions({ packages: [] })).toThrow(/packages/);
    });
});

describe("NpmPublisher", () => {
    it("reads a shared target version across packages", async () => {
        const runner = new FakeRunner((command) => {
            if (command[1] === "view") return ok('"1.2.3"');
            return ok();
        });
        const publisher = new NpmPublisher(
            "npm",
            { packages: [{ name: "@acme/a" }, { name: "@acme/b" }] },
            runner,
        );

        expect(await publisher.snapshot(context(), ["latest"])).toEqual({
            latest: { exists: true, version: "1.2.3" },
        });
    });

    it("fails when packages disagree on a target", async () => {
        const runner = new FakeRunner((command) =>
            command[2]?.includes("@acme/a") ? ok('"1.2.3"') : ok('"1.2.2"'),
        );
        const publisher = new NpmPublisher(
            "npm",
            { packages: [{ name: "@acme/a" }, { name: "@acme/b" }] },
            runner,
        );

        await expect(publisher.snapshot(context(), ["latest"])).rejects.toThrow(/different/);
    });

    it("publishes missing tarballs and adds dist-tags", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "hatsu-npm-"));
        try {
            await writeFile(path.join(root, "a.tgz"), "a");
            await writeFile(path.join(root, "b.tgz"), "b");
            const runner = new FakeRunner((command) => {
                if (command[0] === "tar") {
                    const name = command[2]?.endsWith("a.tgz") ? "@acme/a" : "@acme/b";
                    return ok(JSON.stringify({ name, version: "1.2.3" }));
                }
                if (command[1] === "view") return missing;
                return ok();
            });
            const publisher = new NpmPublisher(
                "npm",
                { packages: [{ name: "@acme/a" }, { name: "@acme/b" }] },
                runner,
            );

            expect(
                await publisher.publish(context(root), [
                    { target: "1.2.3", action: "create" },
                    { target: "latest", action: "create" },
                ]),
            ).toEqual([
                { target: "1.2.3", action: "create" },
                { target: "latest", action: "create" },
            ]);
            expect(runner.calls.filter((call) => call[1] === "publish")).toHaveLength(2);
            expect(
                runner.calls.filter((call) => call[1] === "dist-tag" && call[4] === "latest"),
            ).toHaveLength(2);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    it("inspects every package at the version", async () => {
        const runner = new FakeRunner((command) =>
            command[2]?.includes("@acme/b") ? missing : ok('"1.2.3"'),
        );
        const publisher = new NpmPublisher(
            "npm",
            { packages: [{ name: "@acme/a" }, { name: "@acme/b" }] },
            runner,
        );

        expect(await publisher.inspect(context(), "1.2.3")).toEqual({
            complete: false,
            problems: ["@acme/b is missing 1.2.3"],
        });
    });
});
