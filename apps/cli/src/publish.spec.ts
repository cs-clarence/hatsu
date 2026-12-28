import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandResult, CommandRunner } from "@hatsu-js/plugin-api";
import { configSchema, type ReleaseConfig } from "@hatsu-js/schema";
import { afterEach, describe, expect, it } from "vitest";
import {
    checkArtifactManifest,
    commitShaProblems,
    previousReleaseProblems,
    publishPreflightProblems,
} from "./publish.ts";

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
const miss: CommandResult = { code: 1, stdout: "", stderr: "E404 not found" };

function config(
    options: { abandonmentFile?: string; since?: string; version?: string } = {},
): ReleaseConfig {
    return configSchema.parse({
        repository: { forge: "github", owner: "acme", name: "widget" },
        engine: { adapter: "git-cliff" },
        channels: [
            {
                name: "stable",
                rank: 1,
                preRelease: null,
                supports: ["major", "minor", "patch"],
                targets: { npm: { tag: "latest" } },
            },
        ],
        versioning: {
            groups: {
                core: {
                    role: "driver",
                    tag: "v{{version}}",
                    versionSource: "package.json",
                    files: [{ path: "package.json", kind: "manifest" }],
                },
            },
        },
        publish: {
            enabled: true,
            checks: {
                previousRelease: true,
                retryWindowHours: 48,
                ...(options.since ? { since: options.since } : {}),
                ...(options.abandonmentFile ? { abandonmentFile: options.abandonmentFile } : {}),
            },
            publishers: [
                {
                    id: "npm",
                    adapter: "npm",
                    options: {
                        packages: [{ name: "@acme/widget", dir: "." }],
                    },
                },
            ],
        },
    });
}

function runner(published: string | null = "2026-12-10T00:00:00Z") {
    return new FakeRunner((command) => {
        if (command[1] === "tag") return ok("v1.2.2\nv1.2.3\n");
        if (command[1] === "log") return published ? ok(`${published}\n`) : miss;
        if (command[0] === "npm" && command[1] === "view") return miss;
        return ok();
    });
}

const dirs: string[] = [];
async function tempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "hatsu-publish-"));
    dirs.push(dir);
    return dir;
}

afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const now = new Date("2026-12-10T12:00:00Z");

describe("previousReleaseProblems", () => {
    it("skips the previous-stable check for pre-releases", async () => {
        const problems = await previousReleaseProblems(
            config(),
            "core",
            "1.2.3-rc.1",
            config().channels[0]!,
            runner(),
            process.cwd(),
            now,
        );

        expect(problems).toEqual([]);
    });

    it("ignores pre-adoption tags older than publish.checks.since", async () => {
        const fake = runner();
        const problems = await previousReleaseProblems(
            config({ since: "1.2.3" }),
            "core",
            "1.2.3",
            config().channels[0]!,
            fake,
            process.cwd(),
            now,
        );

        expect(problems).toEqual([]);
        expect(fake.calls.some((call) => call[0] === "npm")).toBe(false);
    });

    it("asks for a retry inside the window", async () => {
        const problems = await previousReleaseProblems(
            config(),
            "core",
            "1.2.3",
            config().channels[0]!,
            runner(),
            process.cwd(),
            now,
        );

        expect(problems.join(" ")).toContain("previous release 1.2.2 is incomplete");
        expect(problems.join(" ")).toContain("retry it within the 48h window");
    });

    it("asks for an abandonment entry after the window", async () => {
        const problems = await previousReleaseProblems(
            config({ abandonmentFile: "release-abandoned.json" }),
            "core",
            "1.2.3",
            config().channels[0]!,
            runner("2026-12-01T00:00:00Z"),
            process.cwd(),
            now,
        );

        expect(problems.join(" ")).toContain("previous release 1.2.2 is incomplete");
        expect(problems.join(" ")).toContain('record { "version": "1.2.2"');
        expect(problems.join(" ")).toContain("release-abandoned.json");
    });

    it("walks past an abandoned release", async () => {
        const dir = await tempDir();
        const file = "release-abandoned.json";
        await writeFile(
            path.join(dir, file),
            JSON.stringify([{ version: "1.2.2", reason: "registry outage" }]),
        );
        const fake = runner("2026-12-01T00:00:00Z");

        const problems = await previousReleaseProblems(
            config({ abandonmentFile: file }),
            "core",
            "1.2.3",
            config().channels[0]!,
            fake,
            dir,
            now,
        );

        expect(problems).toEqual([]);
        expect(fake.calls.some((call) => call[0] === "npm")).toBe(false);
    });

    it("reports an unreadable ledger", async () => {
        const dir = await tempDir();
        const file = "release-abandoned.json";
        await writeFile(path.join(dir, file), JSON.stringify({ version: "1.2.2" }));

        const problems = await previousReleaseProblems(
            config({ abandonmentFile: file }),
            "core",
            "1.2.3",
            config().channels[0]!,
            runner(),
            dir,
            now,
        );

        expect(problems.join(" ")).toContain("must contain an array");
    });

    it("fails closed when the previous tag has no date", async () => {
        const problems = await previousReleaseProblems(
            config(),
            "core",
            "1.2.3",
            config().channels[0]!,
            runner(null),
            process.cwd(),
            now,
        );

        expect(problems.join(" ")).toContain("cannot determine when it was tagged");
    });
});

describe("publishPreflightProblems", () => {
    it("flags unseeded npm packages when provenance is enabled", async () => {
        const cfg = configSchema.parse({
            repository: { forge: "github", owner: "acme", name: "widget" },
            engine: { adapter: "git-cliff" },
            channels: [
                {
                    name: "stable",
                    rank: 1,
                    supports: ["major", "minor", "patch"],
                    targets: { npm: { exact: true, tag: "latest" } },
                },
            ],
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                },
            },
            publish: {
                enabled: true,
                checks: { previousRelease: false },
                publishers: [
                    {
                        id: "npm",
                        adapter: "npm",
                        groups: ["core"],
                        options: {
                            provenance: true,
                            packages: [{ name: "@acme/new-pkg", dir: "packages/new-pkg" }],
                        },
                    },
                ],
            },
        });

        const fake = new FakeRunner((command) => {
            if (command[0] === "npm" && command[1] === "view" && command[3] === "version") {
                return { code: 1, stdout: "", stderr: "npm error code E404" };
            }
            return { code: 1, stdout: "", stderr: "E404" };
        });

        const result = await publishPreflightProblems(
            cfg,
            "core",
            "1.0.0",
            cfg.channels[0]!,
            fake,
            process.cwd(),
            now,
            {},
        );

        expect(result.problems.join(" ")).toContain("@acme/new-pkg does not exist on npm yet");
        expect(result.problems.join(" ")).toContain("hatsu publisher init --publisher npm");
    });

    it("rejects forward-only target regressions and exact-target conflicts before tagging", async () => {
        const cfg = configSchema.parse({
            repository: { forge: "github", owner: "acme", name: "widget" },
            engine: { adapter: "git-cliff" },
            channels: [
                {
                    name: "stable",
                    rank: 1,
                    supports: ["major", "minor", "patch"],
                    targets: { npm: { exact: true, tag: "latest" } },
                },
            ],
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                },
            },
            publish: {
                enabled: true,
                checks: { previousRelease: false },
                publishers: [
                    {
                        id: "npm",
                        adapter: "npm",
                        groups: ["core"],
                        options: {
                            packages: [{ name: "@acme/widget", dir: "packages/widget" }],
                        },
                    },
                ],
            },
        });

        const fake = new FakeRunner((command) => {
            if (command[0] === "npm" && command[1] === "view" && command[2]?.endsWith("@latest")) {
                return { code: 0, stdout: '"2.0.0"\n', stderr: "" };
            }
            return { code: 1, stdout: "", stderr: "E404" };
        });

        const result = await publishPreflightProblems(
            cfg,
            "core",
            "1.2.0",
            cfg.channels[0]!,
            fake,
            process.cwd(),
            now,
            {},
        );

        expect(result.problems.length).toBeGreaterThan(0);
        expect(result.problems.join(" ")).toContain("2.0.0");
    });

    it("skips cloudflare-pages preflight when credentials are absent in PR environment", async () => {
        const cfg = configSchema.parse({
            repository: { forge: "github", owner: "acme", name: "widget" },
            engine: { adapter: "git-cliff" },
            channels: [
                {
                    name: "stable",
                    rank: 1,
                    supports: ["major", "minor", "patch"],
                    targets: { pages: { exact: false, tag: "production" } },
                },
            ],
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                },
            },
            publish: {
                enabled: true,
                publishers: [
                    {
                        id: "pages",
                        adapter: "cloudflare-pages",
                        groups: ["core"],
                        options: { projects: [{ name: "acme-docs", dir: "dist" }] },
                    },
                ],
            },
        });

        const result = await publishPreflightProblems(
            cfg,
            "core",
            "1.0.0",
            cfg.channels[0]!,
            runner(),
            process.cwd(),
            now,
            {},
        );

        expect(result.problems).toEqual([]);
        expect(result.skipped).toEqual([
            "pages: skipped (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID not set)",
        ]);
    });

    it("uses custom cloudflare-pages credential env var names in preflight", async () => {
        const cfg = configSchema.parse({
            repository: { forge: "github", owner: "acme", name: "widget" },
            engine: { adapter: "git-cliff" },
            channels: [
                {
                    name: "stable",
                    rank: 1,
                    supports: ["major", "minor", "patch"],
                    targets: { pages: { exact: false, tag: "production" } },
                },
            ],
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                },
            },
            publish: {
                enabled: true,
                publishers: [
                    {
                        id: "pages",
                        adapter: "cloudflare-pages",
                        groups: ["core"],
                        options: {
                            projects: [{ name: "acme-docs", dir: "dist" }],
                            credentials: {
                                apiToken: { secret: "DOCS_CF_TOKEN", env: "MY_CF_TOKEN" },
                                accountId: { var: "DOCS_CF_ACCOUNT_ID" },
                            },
                        },
                    },
                ],
            },
        });

        const result = await publishPreflightProblems(
            cfg,
            "core",
            "1.0.0",
            cfg.channels[0]!,
            runner(),
            process.cwd(),
            now,
            { MY_CF_TOKEN: "tok" },
        );

        expect(result.problems).toEqual([]);
        expect(result.skipped).toEqual(["pages: skipped (DOCS_CF_ACCOUNT_ID not set)"]);
    });
});

describe("checkArtifactManifest", () => {
    it("accepts a valid ephemeral manifest for a scheduled snapshot channel", async () => {
        const dir = await tempDir();
        await writeFile(
            path.join(dir, "hatsu.artifacts.json"),
            JSON.stringify({
                version: "0.3.0-nightly.20261214020000",
                line: "core",
                channel: "nightly",
                configHash: "sha256:abc",
                commitSha: "deadbeef1234",
                ephemeral: true,
                digest: "sha256:empty",
                files: [],
            }),
        );
        const nightly = {
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"] as ("major" | "minor" | "patch")[],
            targets: { npm: { exact: true, tag: "nightly" } },
            trigger: "schedule" as const,
            versionScheme: "snapshot" as const,
        };

        const result = await checkArtifactManifest(
            dir,
            "0.3.0-nightly.20261214020000",
            "core",
            nightly,
            "sha256:abc",
            "ci",
        );

        expect(result.problems).toEqual([]);
        expect(result.ephemeral).toBe(true);
        expect(result.commitSha).toBe("deadbeef1234");
    });

    it("refuses an ephemeral manifest for a non-scheduled channel or mismatched configHash", async () => {
        const dir = await tempDir();
        await writeFile(
            path.join(dir, "hatsu.artifacts.json"),
            JSON.stringify({
                version: "1.2.3",
                line: "core",
                channel: "stable",
                configHash: "sha256:tampered",
                ephemeral: true,
                digest: "sha256:empty",
                files: [],
            }),
        );
        const stable = config().channels[0]!;

        const result = await checkArtifactManifest(
            dir,
            "1.2.3",
            "core",
            stable,
            "sha256:expected",
            "ci",
        );

        const joined = result.problems.join(" ");
        expect(joined).toContain("configHash does not match");
        expect(joined).toContain("not allowed for non-scheduled channel");
        expect(joined).toContain("missing commitSha");
    });

    it("requires channel, configHash, ephemeral: true, and commitSha for scheduled channels", async () => {
        const dir = await tempDir();
        await writeFile(
            path.join(dir, "hatsu.artifacts.json"),
            JSON.stringify({
                version: "0.3.0-nightly.20261214020000",
                line: "core",
                digest: "sha256:empty",
                files: [],
            }),
        );
        const nightly = {
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"] as ("major" | "minor" | "patch")[],
            targets: { npm: { exact: true, tag: "nightly" } },
            trigger: "schedule" as const,
            versionScheme: "snapshot" as const,
        };

        const result = await checkArtifactManifest(
            dir,
            "0.3.0-nightly.20261214020000",
            "core",
            nightly,
            "sha256:expected",
            "ci",
        );

        const joined = result.problems.join(" ");
        expect(joined).toContain('must declare channel "nightly"');
        expect(joined).toContain("configHash is missing or does not match");
        expect(joined).toContain("must set ephemeral: true");
        expect(joined).toContain("missing commitSha");
    });

    it("rejects mismatched commitSha against checked-out HEAD", () => {
        expect(commitShaProblems("aaaa1111", "bbbb2222")).toEqual([
            "artifact manifest commitSha aaaa1111 does not match checked-out HEAD bbbb2222",
        ]);
        expect(commitShaProblems("aaaa1111", "aaaa1111")).toEqual([]);
        expect(commitShaProblems(undefined, "aaaa1111")).toEqual([]);
    });
});
