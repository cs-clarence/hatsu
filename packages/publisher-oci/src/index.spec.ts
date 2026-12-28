import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandResult, CommandRunner, PublishContext } from "@hatsu-js/plugin-api";
import { afterEach, describe, expect, it } from "vitest";
import { OciPublisher, parseOciOptions, validateOciOptions } from "./index.ts";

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
const missing: CommandResult = { code: 1, stdout: "", stderr: "manifest unknown" };

function imageJson(version = "1.2.3"): string {
    return JSON.stringify({
        config: {
            Labels: {
                "org.opencontainers.image.version": version,
                "org.opencontainers.image.revision": "abc",
            },
        },
    });
}

function inspectHandler(version = "1.2.3", digest = "sha256:aaa") {
    return (command: readonly string[]): CommandResult => {
        const field = command.at(-1);
        if (field === "{{json .Image}}") return ok(imageJson(version));
        if (field === "{{json .}}") return ok(JSON.stringify({ manifest: { digest } }));
        return ok();
    };
}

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
            targets: { images: { exact: true, tag: "latest" } },
            trigger: "tag",
            versionScheme: "counter",
        },
        artifactsDir,
        dryRun: false,
    };
}

const options = {
    registry: "ghcr.io/acme",
    images: [{ name: "widget", dockerfile: "Dockerfile", context: "." }],
};

const dirs: string[] = [];
async function tempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "hatsu-oci-"));
    dirs.push(dir);
    return dir;
}

afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
    delete process.env.GITHUB_SHA;
});

describe("parseOciOptions", () => {
    it("parses images and labels", () => {
        expect(
            parseOciOptions({
                registry: "ghcr.io/acme",
                images: [
                    {
                        name: "widget",
                        dockerfile: "Dockerfile",
                        context: ".",
                        target: "runtime",
                        platforms: ["linux/amd64", "linux/arm64"],
                        buildArgs: ["A=1"],
                    },
                ],
                attest: true,
            }),
        ).toEqual({
            registry: "ghcr.io/acme",
            images: [
                {
                    name: "widget",
                    dockerfile: "Dockerfile",
                    context: ".",
                    target: "runtime",
                    platforms: ["linux/amd64", "linux/arm64"],
                    buildArgs: ["A=1"],
                },
            ],
            attest: true,
        });
    });

    it("rejects a missing registry or empty images", () => {
        expect(() => parseOciOptions({ images: options.images })).toThrow(/registry/);
        expect(() => parseOciOptions({ registry: "ghcr.io/acme", images: [] })).toThrow(/images/);
    });
});

describe("OciPublisher", () => {
    it("records one resource per image in a snapshot", async () => {
        const runner = new FakeRunner(inspectHandler());
        const publisher = new OciPublisher("images", options, runner);

        expect(await publisher.snapshot(context(), ["latest", "1.2.3"])).toEqual({
            latest: {
                exists: true,
                version: "1.2.3",
                digest: "sha256:aaa",
                resources: { widget: { version: "1.2.3", digest: "sha256:aaa" } },
            },
            "1.2.3": {
                exists: true,
                version: "1.2.3",
                digest: "sha256:aaa",
                resources: { widget: { version: "1.2.3", digest: "sha256:aaa" } },
            },
        });
    });

    it("reports a missing target when every image is absent", async () => {
        const runner = new FakeRunner(() => missing);
        const publisher = new OciPublisher("images", options, runner);

        expect(await publisher.snapshot(context(), ["latest"])).toEqual({
            latest: { exists: false },
        });
    });

    it("allows newly added images missing a floating tag when existing images agree", async () => {
        const multiOptions = {
            registry: "ghcr.io/acme",
            images: [
                { name: "widget", dockerfile: "Dockerfile", context: "." },
                { name: "worker", dockerfile: "Dockerfile.worker", context: "." },
            ],
        };
        const inspect = inspectHandler("1.2.2", "sha256:prev");
        const runner = new FakeRunner((command) =>
            command.some((arg) => arg.includes("/worker:")) ? missing : inspect(command),
        );
        const publisher = new OciPublisher("images", multiOptions, runner);

        expect(await publisher.snapshot(context(), ["latest"])).toEqual({
            latest: {
                exists: true,
                version: "1.2.2",
                digest: "sha256:prev",
                resources: { widget: { version: "1.2.2", digest: "sha256:prev" } },
            },
        });
    });

    it("reports per-image resources when images point at different non-current versions", async () => {
        const multiOptions = {
            registry: "ghcr.io/acme",
            images: [
                { name: "widget", dockerfile: "Dockerfile", context: "." },
                { name: "worker", dockerfile: "Dockerfile.worker", context: "." },
            ],
        };
        const widgetInspect = inspectHandler("1.2.2", "sha256:aaa");
        const workerInspect = inspectHandler("0.0.0", "sha256:bbb");
        const runner = new FakeRunner((command) =>
            command.some((arg) => arg.includes("/worker:"))
                ? workerInspect(command)
                : widgetInspect(command),
        );
        const publisher = new OciPublisher("images", multiOptions, runner);

        expect(await publisher.snapshot(context(), ["latest"])).toEqual({
            latest: {
                exists: true,
                resources: {
                    widget: { version: "1.2.2", digest: "sha256:aaa" },
                    worker: { version: "0.0.0", digest: "sha256:bbb" },
                },
            },
        });
    });

    it("pairs the summary digest with the reported non-current version on partial move", async () => {
        const multiOptions = {
            registry: "ghcr.io/acme",
            images: [
                { name: "widget", dockerfile: "Dockerfile", context: "." },
                { name: "worker", dockerfile: "Dockerfile.worker", context: "." },
            ],
        };
        const widgetInspect = inspectHandler("1.2.3", "sha256:aaa");
        const workerInspect = inspectHandler("1.2.2", "sha256:bbb");
        const runner = new FakeRunner((command) =>
            command.some((arg) => arg.includes("/worker:"))
                ? workerInspect(command)
                : widgetInspect(command),
        );
        const publisher = new OciPublisher("images", multiOptions, runner);

        expect(await publisher.snapshot(context(), ["latest"])).toEqual({
            latest: {
                exists: true,
                version: "1.2.2",
                digest: "sha256:bbb",
                resources: {
                    widget: { version: "1.2.3", digest: "sha256:aaa" },
                    worker: { version: "1.2.2", digest: "sha256:bbb" },
                },
            },
        });
    });

    it("builds an OCI archive with the release labels and attestations", async () => {
        process.env.GITHUB_SHA = "abc123";
        const dir = await tempDir();
        const runner = new FakeRunner(() => ok());
        const publisher = new OciPublisher("images", { ...options, attest: true }, runner);

        const ref = await publisher.build(context(dir));

        expect(ref.files).toEqual([path.join(dir, "widget.oci")]);
        const build = runner.calls[0]!;
        expect(build).toContain("--output");
        expect(build).toContain(`type=oci,dest=${ref.files[0]}`);
        expect(build).toContain("org.opencontainers.image.version=1.2.3");
        expect(build).toContain("org.opencontainers.image.revision=abc123");
        expect(build).toContain("--provenance=mode=max");
        expect(build).toContain("--sbom=true");
        expect(build.at(-1)).toBe(".");
    });

    it("stages every image and records the pushed digest", async () => {
        process.env.GITHUB_SHA = "abc123";
        const dir = await tempDir();
        const runner = new FakeRunner(inspectHandler());
        const publisher = new OciPublisher("images", options, runner);

        const staged = await publisher.stage(context(dir), { digest: "x", files: [] });

        expect(staged.resources).toEqual({
            widget: {
                digest: "sha256:aaa",
                reference: "ghcr.io/acme/widget:sha-abc123",
            },
        });
        expect(runner.calls.map((call) => call.slice(0, 2).join(" "))).toEqual([
            "docker load",
            "docker tag",
            "docker push",
            "docker buildx",
        ]);
        expect(staged.reference).toBe("ghcr.io/acme/widget:sha-abc123");
    });

    it("fails the smoke check when a staged image has the wrong version", async () => {
        const runner = new FakeRunner(inspectHandler("1.2.2"));
        const publisher = new OciPublisher("images", options, runner);
        const staged = {
            digest: "x",
            reference: "ghcr.io/acme/widget:sha-abc123",
            resources: {
                widget: {
                    digest: "sha256:aaa",
                    reference: "ghcr.io/acme/widget:sha-abc123",
                },
            },
        };

        await expect(publisher.smoke(context(), staged)).rejects.toThrow(/1\.2\.2|not 1\.2\.3/);
    });

    it("copies the staged manifest to every target", async () => {
        const dir = await tempDir();
        await writeFile(
            path.join(dir, "hatsu.staged.json"),
            JSON.stringify({
                images: {
                    digest: "x",
                    reference: "ghcr.io/acme/widget:sha-abc123",
                    resources: {
                        widget: {
                            digest: "sha256:aaa",
                            reference: "ghcr.io/acme/widget:sha-abc123",
                        },
                    },
                },
            }),
        );
        const inspect = inspectHandler();
        const runner = new FakeRunner((command) =>
            command.includes("inspect") && command.join(" ").includes(":1.2.3")
                ? missing
                : inspect(command),
        );
        const publisher = new OciPublisher("images", options, runner);

        const results = await publisher.publish(context(dir), [
            { target: "1.2.3", action: "create" },
            { target: "latest", action: "create" },
        ]);

        expect(results).toEqual([
            {
                target: "1.2.3",
                action: "create",
                resources: { widget: { digest: "sha256:aaa" } },
            },
            {
                target: "latest",
                action: "create",
                resources: { widget: { digest: "sha256:aaa" } },
            },
        ]);
        const creates = runner.calls.filter((call) => call.join(" ").includes(" create "));
        expect(creates).toHaveLength(2);
        expect(creates[0]).toContain("ghcr.io/acme/widget@sha256:aaa");
    });

    it("fails when no staged reference exists", async () => {
        const dir = await tempDir();
        const publisher = new OciPublisher("images", options, new FakeRunner(() => ok()));

        await expect(
            publisher.publish(context(dir), [{ target: "1.2.3", action: "create" }]),
        ).rejects.toThrow(/not staged/);
    });

    it("inspects and post-verifies every image", async () => {
        const runner = new FakeRunner(inspectHandler());
        const publisher = new OciPublisher("images", options, runner);

        expect(await publisher.inspect(context(), "1.2.3")).toEqual({
            complete: true,
            problems: [],
        });
        await expect(
            publisher.postVerify(context(), [{ target: "latest", action: "create" }]),
        ).resolves.toBeUndefined();
    });

    it("validates custom OCI credentials options", () => {
        expect(
            validateOciOptions({
                registry: "docker.io/acme",
                images: [{ name: "app", dockerfile: "Dockerfile", context: "." }],
                credentials: {
                    username: { var: "DOCKERHUB_USER" },
                    password: { secret: "DOCKERHUB_TOKEN" },
                },
            }).ok,
        ).toBe(true);
        expect(
            validateOciOptions({
                registry: "docker.io/acme",
                images: [{ name: "app", dockerfile: "Dockerfile", context: "." }],
                credentials: { username: "bad-ident" },
            }).problems,
        ).toContain(
            "credentials.username must be a valid identifier (letters, digits, underscores)",
        );
    });

    it("exposes CI-agnostic registry login requirements via ciRequirements()", () => {
        const runner = new FakeRunner(() => ok());
        const defaultPub = new OciPublisher("images", options, runner);
        expect(defaultPub.ciRequirements()).toEqual({
            registryLogins: [
                {
                    registry: "ghcr.io",
                    username: { kind: "ci-actor" },
                    password: { kind: "ci-token" },
                },
            ],
        });

        const customPub = new OciPublisher(
            "images",
            {
                registry: "docker.io/acme",
                images: [{ name: "app", dockerfile: "Dockerfile", context: "." }],
                credentials: {
                    username: { var: "DOCKERHUB_USER" },
                    password: { secret: "DOCKERHUB_TOKEN" },
                },
            },
            runner,
        );
        expect(customPub.ciRequirements()).toEqual({
            registryLogins: [
                {
                    registry: "docker.io",
                    username: { kind: "var", name: "DOCKERHUB_USER" },
                    password: { kind: "secret", name: "DOCKERHUB_TOKEN" },
                },
            ],
        });
    });
});
