import type {
    CommandResult,
    CommandRunner,
    Git as GitPort,
    ManifestSync,
} from "@hatsu-js/plugin-api";
import { configSchema, type ReleaseConfig, type VersionGroup } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { dependencyGitProblems, dependencyPublishProblems } from "./dependencies.ts";

function makeConfig(): ReleaseConfig {
    return configSchema.parse({
        repository: { forge: "github", owner: "acme", name: "widget" },
        engine: { adapter: "git-cliff" },
        channels: [
            {
                name: "rc",
                rank: 1,
                preRelease: "-rc.N",
                supports: ["major", "minor", "patch"],
                targets: { npm: { tag: "next" }, "npm-solid": { tag: "next" } },
            },
        ],
        versioning: {
            groups: {
                core: {
                    role: "driver",
                    versionSource: "package.json",
                    trigger: { from: "paths", include: ["packages/core/**"] },
                    tag: "v{{version}}",
                    files: [{ path: "package.json", kind: "manifest" }],
                },
                "@acme/solid": {
                    role: "driver",
                    dependsOn: ["core"],
                    versionSource: "packages/solid/package.json",
                    trigger: { from: "paths", include: ["packages/solid/**"] },
                    tag: "{{groupBaseName}}-v{{version}}",
                    files: [{ path: "packages/solid/package.json", kind: "manifest" }],
                },
            },
        },
        publish: {
            enabled: true,
            publishers: [
                {
                    id: "npm",
                    adapter: "npm",
                    groups: ["core"],
                    options: { packages: [{ name: "@acme/core", dir: "packages/core" }] },
                },
                {
                    id: "npm-solid",
                    adapter: "npm",
                    groups: ["@acme/solid"],
                    options: { packages: [{ name: "@acme/solid", dir: "packages/solid" }] },
                },
            ],
        },
    });
}

function fakeManifests(versions: Record<string, string>): ManifestSync {
    return {
        id: "fake",
        async read(_groups: readonly VersionGroup[]) {
            return versions;
        },
        async write() {
            return [];
        },
        async check() {
            return [];
        },
    };
}

function fakeGit(options: {
    tags: string[];
    tagCommits?: Record<string, string>;
    ancestors?: Record<string, boolean>;
}): GitPort {
    return {
        async head() {
            return "head-sha";
        },
        async revParse(ref: string) {
            const found = options.tagCommits?.[ref];
            if (!found) throw new Error(`unknown ref ${ref}`);
            return found;
        },
        async isAncestor(commit: string, ref: string) {
            return options.ancestors?.[`${commit}:${ref}`] ?? false;
        },
        async tags() {
            return options.tags;
        },
        async commit() {
            return "";
        },
        async bundle() {},
        async readCommit() {
            return { hash: "", parents: [], message: "", tree: "" };
        },
        async changes() {
            return [];
        },
    };
}

describe("dependencyGitProblems", () => {
    it("fails when a dependency line's current version has no release tag", async () => {
        const config = makeConfig();
        const result = await dependencyGitProblems(
            config,
            "@acme/solid",
            "head-sha",
            fakeGit({ tags: [] }),
            fakeManifests({ "package.json": "0.0.0" }),
        );
        expect(result.resolved).toEqual([]);
        expect(result.problems).toEqual([
            "@acme/solid: dependency core is at 0.0.0, which has no release tag v0.0.0",
        ]);
    });

    it("fails when the dependency tag is not an ancestor of the commit", async () => {
        const config = makeConfig();
        const result = await dependencyGitProblems(
            config,
            "@acme/solid",
            "head-sha",
            fakeGit({
                tags: ["v0.1.0-rc.1"],
                tagCommits: { "v0.1.0-rc.1^{commit}": "core-sha" },
                ancestors: { "core-sha:head-sha": false },
            }),
            fakeManifests({ "package.json": "0.1.0-rc.1" }),
        );
        expect(result.resolved).toEqual([]);
        expect(result.problems).toEqual([
            "@acme/solid: dependency tag v0.1.0-rc.1 is not an ancestor of head-sha",
        ]);
    });

    it("resolves cleanly when the dependency tag exists and is an ancestor", async () => {
        const config = makeConfig();
        const result = await dependencyGitProblems(
            config,
            "@acme/solid",
            "head-sha",
            fakeGit({
                tags: ["v0.1.0-rc.1"],
                tagCommits: { "v0.1.0-rc.1^{commit}": "core-sha" },
                ancestors: { "core-sha:head-sha": true },
            }),
            fakeManifests({ "package.json": "0.1.0-rc.1" }),
        );
        expect(result.problems).toEqual([]);
        expect(result.resolved).toEqual([
            { line: "core", version: "0.1.0-rc.1", tag: "v0.1.0-rc.1" },
        ]);
    });
});

describe("dependencyPublishProblems", () => {
    it("reports missing packages from dependency publishers", async () => {
        const config = makeConfig();
        const runner: CommandRunner = {
            async run(): Promise<CommandResult> {
                return { code: 1, stdout: "", stderr: "E404 not found" };
            },
        };
        const problems = await dependencyPublishProblems(
            config,
            "@acme/solid",
            [{ line: "core", version: "0.1.0-rc.1", tag: "v0.1.0-rc.1" }],
            runner,
        );
        expect(problems).toEqual([
            "@acme/solid: dependency core@0.1.0-rc.1 is not published (npm: @acme/core is missing 0.1.0-rc.1)",
        ]);
    });

    it("passes when dependency publishers report complete", async () => {
        const config = makeConfig();
        const runner: CommandRunner = {
            async run(): Promise<CommandResult> {
                return { code: 0, stdout: JSON.stringify("0.1.0-rc.1"), stderr: "" };
            },
        };
        const problems = await dependencyPublishProblems(
            config,
            "@acme/solid",
            [{ line: "core", version: "0.1.0-rc.1", tag: "v0.1.0-rc.1" }],
            runner,
        );
        expect(problems).toEqual([]);
    });

    it("honors non-exact OCI targets via snapshot instead of requiring an exact version tag", async () => {
        const config = configSchema.parse({
            repository: { forge: "github", owner: "acme", name: "widget" },
            engine: { adapter: "git-cliff" },
            channels: [
                {
                    name: "stable",
                    rank: 1,
                    supports: ["major", "minor", "patch"],
                    targets: {
                        ghcr: { exact: false, tag: "latest" },
                        "npm-solid": { tag: "latest" },
                    },
                },
            ],
            versioning: {
                groups: {
                    core: {
                        role: "driver",
                        versionSource: "package.json",
                        trigger: { from: "paths", include: ["packages/core/**"] },
                        tag: "v{{version}}",
                        files: [{ path: "package.json", kind: "manifest" }],
                    },
                    "@acme/solid": {
                        role: "driver",
                        dependsOn: ["core"],
                        versionSource: "packages/solid/package.json",
                        trigger: { from: "paths", include: ["packages/solid/**"] },
                        tag: "{{groupBaseName}}-v{{version}}",
                        files: [{ path: "packages/solid/package.json", kind: "manifest" }],
                    },
                },
            },
            publish: {
                enabled: true,
                publishers: [
                    {
                        id: "ghcr",
                        adapter: "oci",
                        groups: ["core"],
                        options: {
                            registry: "ghcr.io/acme",
                            images: [{ name: "app", dockerfile: "Dockerfile", context: "." }],
                        },
                    },
                    {
                        id: "npm-solid",
                        adapter: "npm",
                        groups: ["@acme/solid"],
                        options: { packages: [{ name: "@acme/solid", dir: "packages/solid" }] },
                    },
                ],
            },
        });

        const calls: string[][] = [];
        const runner: CommandRunner = {
            async run(command): Promise<CommandResult> {
                calls.push([...command]);
                if (command.includes("{{json .Image}}")) {
                    return {
                        code: 0,
                        stdout: JSON.stringify({
                            config: { Labels: { "org.opencontainers.image.version": "1.0.0" } },
                        }),
                        stderr: "",
                    };
                }
                return {
                    code: 0,
                    stdout: JSON.stringify({ Manifest: { digest: "sha256:abc123" } }),
                    stderr: "",
                };
            },
        };

        const problems = await dependencyPublishProblems(
            config,
            "@acme/solid",
            [{ line: "core", version: "1.0.0", tag: "v1.0.0" }],
            runner,
        );
        expect(problems).toEqual([]);
        expect(calls.some((cmd) => cmd.includes("ghcr.io/acme/app:latest"))).toBe(true);
        expect(calls.some((cmd) => cmd.includes("ghcr.io/acme/app:1.0.0"))).toBe(false);
    });
});
