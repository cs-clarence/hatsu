import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandResult, CommandRunner, PublishContext } from "@hatsu-js/plugin-api";
import { describe, expect, it } from "vitest";
import { NpmPublisher, parseNpmOptions, validateNpmOptions } from "./index.ts";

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

    it("reports per-package resources when packages point at different non-current versions", async () => {
        const runner = new FakeRunner((command) =>
            command[2]?.includes("@acme/a") ? ok('"1.2.1"') : ok('"0.0.0"'),
        );
        const publisher = new NpmPublisher(
            "npm",
            { packages: [{ name: "@acme/a" }, { name: "@acme/b" }] },
            runner,
        );

        expect(await publisher.snapshot(context(), ["latest"])).toEqual({
            latest: {
                exists: true,
                resources: {
                    "@acme/a": { version: "1.2.1" },
                    "@acme/b": { version: "0.0.0" },
                },
            },
        });
    });

    it("allows resuming a partial multi-package publish", async () => {
        const runner = new FakeRunner((command) => {
            if (command[2] === "@acme/a@1.2.3") return ok('"1.2.3"');
            if (command[2] === "@acme/b@1.2.3") return missing;
            if (command[2] === "@acme/a@latest") return ok('"1.2.3"');
            if (command[2] === "@acme/b@latest") return ok('"1.2.2"');
            return missing;
        });
        const publisher = new NpmPublisher(
            "npm",
            { packages: [{ name: "@acme/a" }, { name: "@acme/b" }] },
            runner,
        );

        const states = await publisher.snapshot(context(), ["1.2.3", "latest"]);
        expect(states["1.2.3"]?.exists).toBe(false);
        expect(states["latest"]?.exists).toBe(true);
        expect(states["latest"]?.version).toBe("1.2.2");
    });

    it("allows newly added packages missing a floating dist-tag when existing packages agree", async () => {
        const runner = new FakeRunner((command) => {
            if (command[2] === "@acme/a@next") return ok('"0.1.0-rc.8"');
            return missing;
        });
        const publisher = new NpmPublisher(
            "npm",
            { packages: [{ name: "@acme/a" }, { name: "@acme/b" }] },
            runner,
        );
        const ctx: PublishContext = { ...context(), tag: "v0.1.0-rc.9", version: "0.1.0-rc.9" };

        expect(await publisher.snapshot(ctx, ["0.1.0-rc.9", "next"])).toEqual({
            "0.1.0-rc.9": { exists: false },
            next: {
                exists: true,
                version: "0.1.0-rc.8",
                resources: { "@acme/a": { version: "0.1.0-rc.8" } },
            },
        });
    });

    it("allows resuming a partial move when a newly added package is also missing the tag", async () => {
        const runner = new FakeRunner((command) => {
            if (command[2] === "@acme/a@next") return ok('"0.1.0-rc.9"');
            if (command[2] === "@acme/b@next") return ok('"0.1.0-rc.8"');
            return missing;
        });
        const publisher = new NpmPublisher(
            "npm",
            { packages: [{ name: "@acme/a" }, { name: "@acme/b" }, { name: "@acme/c" }] },
            runner,
        );
        const ctx: PublishContext = { ...context(), tag: "v0.1.0-rc.9", version: "0.1.0-rc.9" };

        expect(await publisher.snapshot(ctx, ["next"])).toEqual({
            next: {
                exists: true,
                version: "0.1.0-rc.8",
                resources: {
                    "@acme/a": { version: "0.1.0-rc.9" },
                    "@acme/b": { version: "0.1.0-rc.8" },
                },
            },
        });
    });

    it("reports per-package resources when existing tagged packages differ and another is missing the tag", async () => {
        const runner = new FakeRunner((command) => {
            if (command[2] === "@acme/a@next") return ok('"0.1.0-rc.7"');
            if (command[2] === "@acme/b@next") return ok('"0.1.0-rc.8"');
            return missing;
        });
        const publisher = new NpmPublisher(
            "npm",
            { packages: [{ name: "@acme/a" }, { name: "@acme/b" }, { name: "@acme/c" }] },
            runner,
        );
        const ctx: PublishContext = { ...context(), tag: "v0.1.0-rc.9", version: "0.1.0-rc.9" };

        expect(await publisher.snapshot(ctx, ["next"])).toEqual({
            next: {
                exists: true,
                resources: {
                    "@acme/a": { version: "0.1.0-rc.7" },
                    "@acme/b": { version: "0.1.0-rc.8" },
                },
            },
        });
    });

    it("publishes missing tarballs directly with the primary dist-tag", async () => {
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
            const publishes = runner.calls.filter((call) => call[1] === "publish");
            expect(publishes).toHaveLength(2);
            expect(publishes[0]).toContain("--tag");
            expect(publishes[0]).toContain("latest");
            expect(runner.calls.filter((call) => call[1] === "dist-tag")).toHaveLength(0);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    it("adds secondary dist-tags when a channel moves more than one floating tag", async () => {
        const root = await mkdtemp(path.join(os.tmpdir(), "hatsu-npm-"));
        try {
            await writeFile(path.join(root, "a.tgz"), "a");
            const runner = new FakeRunner((command) => {
                if (command[0] === "tar") {
                    return ok(JSON.stringify({ name: "@acme/a", version: "1.2.3" }));
                }
                if (command[1] === "view") return missing;
                return ok();
            });
            const publisher = new NpmPublisher("npm", { packages: [{ name: "@acme/a" }] }, runner);

            await publisher.publish(context(root), [
                { target: "1.2.3", action: "create" },
                { target: "latest", action: "move" },
                { target: "v1", action: "move" },
            ]);
            expect(runner.calls.filter((call) => call[1] === "publish")[0]).toContain("latest");
            expect(
                runner.calls.filter((call) => call[1] === "dist-tag" && call[4] === "v1"),
            ).toHaveLength(1);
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

    it("retries postVerify while npm CDN propagation catches up", async () => {
        let attempts = 0;
        const runner = new FakeRunner(() => {
            attempts += 1;
            return attempts < 3 ? missing : ok('"1.2.3"');
        });
        const publisher = new NpmPublisher("npm", { packages: [{ name: "@acme/a" }] }, runner, {
            verifyTimeoutMs: 500,
            verifyIntervalMs: 5,
        });

        await expect(
            publisher.postVerify(context(), [{ target: "1.2.3", action: "create" }]),
        ).resolves.toBeUndefined();
        expect(attempts).toBe(3);
    });

    it("init seeds missing packages and skips existing ones idempotently", async () => {
        const runner = new FakeRunner((command) => {
            if (command[1] === "view" && command[2] === "@acme/a") return ok('"1.0.0"');
            if (command[1] === "view" && command[2] === "@acme/b") return missing;
            if (command[1] === "view" && command[2] === "plain-pkg") return missing;
            return ok();
        });
        const publisher = new NpmPublisher(
            "npm",
            {
                packages: [{ name: "@acme/a" }, { name: "@acme/b" }, { name: "plain-pkg" }],
                registry: "https://registry.example.test",
            },
            runner,
        );

        const result = await publisher.init({
            config: {} as PublishContext["config"],
            line: "core",
            seedVersion: "0.0.0",
            dryRun: false,
            adoptBaseline: false,
        });

        expect(result.problems).toEqual([]);
        expect(result.resources.map((r) => [r.resource, r.status])).toEqual([
            ["@acme/a", "existing"],
            ["@acme/b", "seeded"],
            ["plain-pkg", "seeded"],
        ]);
        expect(result.hints).toHaveLength(2);
        expect(result.hints[0]).toMatch(/Trusted Publishing/i);

        const publishes = runner.calls.filter((call) => call[1] === "publish");
        expect(publishes).toHaveLength(2);
        expect(publishes[0]?.[0]).toBe("npm");
        expect(publishes[0]?.[1]).toBe("publish");
        expect(publishes[0]?.[2]).toContain("hatsu-npm-init-");
        expect(publishes[0]?.slice(3)).toEqual([
            "--ignore-scripts",
            "--access",
            "public",
            "--registry",
            "https://registry.example.test",
        ]);
        expect(publishes[1]?.[2]).toContain("hatsu-npm-init-");
        expect(publishes[1]?.slice(3)).toEqual([
            "--ignore-scripts",
            "--registry",
            "https://registry.example.test",
        ]);
    });

    it("init passes explicit --tag when publishing a prerelease seedVersion", async () => {
        const runner = new FakeRunner((command) => {
            if (command[1] === "view") return missing;
            return ok();
        });
        const publisher = new NpmPublisher("npm", { packages: [{ name: "@acme/pre" }] }, runner);

        const result = await publisher.init({
            config: {} as PublishContext["config"],
            line: "core",
            seedVersion: "0.0.1-seed.0",
            dryRun: false,
            adoptBaseline: false,
        });

        expect(result.resources[0]?.status).toBe("seeded");
        const publishes = runner.calls.filter((call) => call[1] === "publish");
        expect(publishes).toHaveLength(1);
        expect(publishes[0]?.slice(3)).toEqual([
            "--ignore-scripts",
            "--tag",
            "hatsu-init",
            "--access",
            "public",
        ]);
    });

    it("init dryRun reports would-create without publishing and fails closed on non-404 errors", async () => {
        const dryRunner = new FakeRunner((command) => {
            if (command[1] === "view") return missing;
            return ok();
        });
        const publisher = new NpmPublisher("npm", { packages: [{ name: "@acme/new" }] }, dryRunner);

        const dry = await publisher.init({
            config: {} as PublishContext["config"],
            line: "core",
            dryRun: true,
            adoptBaseline: false,
            seedVersion: "0.0.1-seed.0",
        });
        expect(dry.resources[0]?.status).toBe("would-create");
        expect(dry.resources[0]?.detail).toContain("0.0.1-seed.0");
        expect(dryRunner.calls.filter((call) => call[1] === "publish")).toHaveLength(0);

        const errRunner = new FakeRunner(() => ({
            code: 1,
            stdout: "",
            stderr: "npm ERR! code E500 Internal Server Error",
        }));
        const failing = new NpmPublisher("npm", { packages: [{ name: "@acme/new" }] }, errRunner);
        await expect(
            failing.init({
                config: {} as PublishContext["config"],
                line: "core",
                seedVersion: "0.0.0",
                dryRun: false,
                adoptBaseline: false,
            }),
        ).rejects.toThrow(/failed during init/);
    });

    it("validates custom npm credentials options", () => {
        expect(
            validateNpmOptions({
                packages: [{ name: "@acme/a" }],
                credentials: { token: { secret: "ORG_NPM_TOKEN", env: "NODE_AUTH_TOKEN" } },
            }).ok,
        ).toBe(true);
        expect(
            validateNpmOptions({
                packages: [{ name: "@acme/a" }],
                credentials: { token: { secret: "A", var: "B" } },
            }).problems,
        ).toContain("credentials.token cannot set both secret and var");
    });

    it("exposes jobEnv token requirement via ciRequirements()", () => {
        const runner = new FakeRunner(() => ok());
        const defaultPub = new NpmPublisher("npm", { packages: [{ name: "@acme/a" }] }, runner);
        expect(defaultPub.ciRequirements()).toEqual({
            env: [
                {
                    env: "NODE_AUTH_TOKEN",
                    source: { kind: "secret", name: "NPM_TOKEN" },
                    scope: "job",
                },
            ],
        });

        const customPub = new NpmPublisher(
            "npm",
            {
                packages: [{ name: "@acme/a" }],
                credentials: { token: { secret: "ORG_NPM_TOKEN" } },
            },
            runner,
        );
        expect(customPub.ciRequirements()).toEqual({
            env: [
                {
                    env: "NODE_AUTH_TOKEN",
                    source: { kind: "secret", name: "ORG_NPM_TOKEN" },
                    scope: "job",
                },
            ],
        });
    });
});
