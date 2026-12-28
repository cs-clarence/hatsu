import { execFileSync } from "node:child_process";
import type {
    Publisher,
    PublisherCapabilities,
    PublisherCiRequirements,
    WorkflowFileSystem,
} from "@hatsu-js/plugin-api";
import { configSchema, type ReleaseConfig } from "@hatsu-js/schema";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import {
    GitHubActionsWorkflow,
    fetchActionPath,
    setupActionPath,
    workflowProblems,
} from "./workflow.ts";

const INTEGRITY = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

function makeConfig(
    options: {
        readonly ciEvent?: boolean;
        readonly after?: string[][];
        readonly publishers?: readonly Record<string, unknown>[];
        readonly workflows?: Partial<Record<"releasePr" | "sync" | "tag" | "publish", string>>;
    } = {},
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
            {
                name: "rc",
                rank: 2,
                preRelease: "rc",
                supports: ["major", "minor", "patch"],
                targets: { npm: { tag: "next" } },
            },
        ],
        versioning: {
            groups: {
                core: {
                    role: "driver",
                    versionSource: "package.json",
                    files: [{ path: "package.json", kind: "manifest" }],
                },
                "@acme/tooling": {
                    role: "driver",
                    versionSource: "packages/tooling/package.json",
                    files: [{ path: "packages/tooling/package.json", kind: "manifest" }],
                },
            },
        },
        ci: {
            adapter: "github-actions",
            node: "26",
            cli: { version: "0.1.0", integrity: INTEGRITY },
            options: options.ciEvent ? { tagWaitWorkflows: ["CI"] } : undefined,
            schedules: options.ciEvent ? { tagReconcile: "*/15 * * * *" } : undefined,
            workflows: options.workflows,
        },
        tagging: options.ciEvent ? { wait: { mode: "ci-event" } } : undefined,
        publish: {
            after: options.after,
            publishers: options.publishers,
        },
    });
}

function stubPublisher(
    id: string,
    reqs: PublisherCiRequirements = {},
    capabilities: Partial<PublisherCapabilities> = {},
): Publisher {
    return {
        id,
        capabilities: {
            build: false,
            stage: false,
            attest: false,
            smoke: false,
            inspect: false,
            postVerify: false,
            init: false,
            ...capabilities,
        },
        ciRequirements: () => reqs,
        snapshot: async () => ({}),
        publish: async () => [],
        inspect: async () => ({ complete: true, problems: [] }),
    };
}

async function generate(config = makeConfig(), publishers: readonly Publisher[] = []) {
    const workflow = new GitHubActionsWorkflow({ publishers });
    const files = await workflow.generate(config);
    const byPath = Object.fromEntries(files.map((file) => [file.path, file.content]));
    return { workflow, files, byPath };
}

class FakeFs implements WorkflowFileSystem {
    readonly files = new Map<string, string>();

    async pathExists(path: string): Promise<boolean> {
        return this.files.has(path);
    }

    async readFileAsString(path: string): Promise<string> {
        const content = this.files.get(path);
        if (content === undefined) throw new Error(`missing ${path}`);
        return content;
    }
}

describe("GitHubActionsWorkflow", () => {
    it("generates the setup and fetch actions plus the five workflows", async () => {
        const { files, byPath } = await generate();

        expect(files.map((file) => file.path)).toEqual([
            setupActionPath(),
            fetchActionPath(),
            ".github/workflows/release-pr.yaml",
            ".github/workflows/release-pr-sync.yaml",
            ".github/workflows/release-tag.yaml",
            ".github/workflows/release.yaml",
            ".github/workflows/commits.yaml",
        ]);
        for (const [path, content] of Object.entries(byPath)) {
            expect(() => parseYaml(content), path).not.toThrow();
        }
        expect(byPath[fetchActionPath()]).toContain("HATSU_INTEGRITY:");
        expect(byPath[".github/workflows/release-pr.yaml"]).toContain(
            "uses: ./.github/actions/hatsu-fetch",
        );
    });

    it("supports npm as ci.cli.source and grants contents: write via access.repositoryWrite or providerOverrides", async () => {
        const config = makeConfig();
        config.ci!.cli = { source: "npm", version: "0.2.0-rc.5" };
        const ghRelease = stubPublisher("gh", { access: { repositoryWrite: true } });

        const { byPath } = await generate(config, [ghRelease]);
        expect(byPath[fetchActionPath()]).toContain('HATSU_PKG: "@hatsu-js/cli@0.2.0-rc.5"');
        expect(byPath[fetchActionPath()]).toContain("--ignore-scripts");
        expect(byPath[".github/workflows/release.yaml"]).toContain("contents: write");

        const overridePub = stubPublisher("custom", {
            providerOverrides: {
                "github-actions": { permissions: { contents: "write" } },
            },
        });
        const overrideOut = await generate(config, [overridePub]);
        expect(overrideOut.byPath[".github/workflows/release.yaml"]).toContain("contents: write");
    });

    it("applies ci.actions and ci.tools overrides", async () => {
        const config = makeConfig();
        const customCheckout = "actions/checkout@aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        config.ci!.actions = { checkout: customCheckout };
        config.ci!.tools = { gitCliff: "2.15.0", cargoBinstall: "1.30.0" };

        const { byPath } = await generate(config);
        expect(byPath[".github/workflows/release-pr.yaml"]).toContain(`uses: ${customCheckout}`);
        expect(byPath[setupActionPath()]).toContain('GIT_CLIFF_VERSION: "2.15.0"');
        expect(byPath[setupActionPath()]).toContain('BINSTALL_VERSION: "1.30.0"');
    });

    it("verifies PR titles and commits by default and respects commits.ci toggles", async () => {
        const defaults = await generate();
        const commits = defaults.byPath[".github/workflows/commits.yaml"]!;
        expect(commits).toContain('commit verify --message "$PR_TITLE"');
        expect(commits).toContain('commit verify --range "$BASE_SHA..$HEAD_SHA"');

        const titleOnlyConfig = makeConfig();
        titleOnlyConfig.commits = {
            maxHeaderLength: 100,
            ignore: ["^Merge "],
            ci: { enabled: true, checkPrTitle: true, checkCommits: false },
        };
        const titleOnly = await generate(titleOnlyConfig);
        const titleOnlyWf = titleOnly.byPath[".github/workflows/commits.yaml"]!;
        expect(titleOnlyWf).toContain('commit verify --message "$PR_TITLE"');
        expect(titleOnlyWf).not.toContain("--range");
        expect(titleOnlyWf).toContain("fetch-depth: 1");

        const disabledConfig = makeConfig();
        disabledConfig.commits = {
            maxHeaderLength: 100,
            ignore: ["^Merge "],
            ci: { enabled: false, checkPrTitle: true, checkCommits: true },
        };
        const disabled = await generate(disabledConfig);
        expect(disabled.byPath[".github/workflows/commits.yaml"]).toBeUndefined();
    });

    it("emits release PR check in commits.yaml when a driver declares dependsOn or publish is enabled", async () => {
        const plain = await generate();
        expect(plain.byPath[".github/workflows/commits.yaml"]).not.toContain("pr check");

        const depConfig = makeConfig();
        depConfig.versioning.groups.binding = {
            role: "driver",
            dependsOn: ["core"],
            versionSource: "packages/binding/package.json",
            trigger: { from: "paths", include: ["packages/binding/**"] },
            tag: "{{groupBaseName}}-v{{version}}",
            files: [{ path: "packages/binding/package.json", kind: "manifest" }],
        };
        const withDeps = await generate(depConfig);
        const commits = withDeps.byPath[".github/workflows/commits.yaml"]!;
        expect(commits).toContain('pr check --branch "$HEAD_REF"');
        expect(commits).not.toContain("--inspect");
        expect(commits).toContain("fetch-tags: true");

        const publishConfig = makeConfig({
            publishers: [
                {
                    id: "npm",
                    adapter: "npm",
                    groups: ["core"],
                    options: { packages: [{ name: "@acme/widget", dir: "packages/widget" }] },
                },
            ],
        });
        publishConfig.publish!.enabled = true;
        const withPublish = await generate(publishConfig, [stubPublisher("npm")]);
        const publishCommits = withPublish.byPath[".github/workflows/commits.yaml"]!;
        expect(publishCommits).toContain('pr check --branch "$HEAD_REF"');
        expect(publishCommits).toContain("fetch-tags: true");
        expect(publishCommits).toContain("GH_TOKEN: ${{ github.token }}");
    });

    it("installs git-cliff with cargo binstall in the setup action", async () => {
        const { byPath } = await generate();
        const setup = byPath[setupActionPath()]!;

        expect(setup).toContain("cargo-binstall");
        expect(setup).toContain('cargo binstall "git-cliff@$GIT_CLIFF_VERSION"');
    });

    it("satisfies every security invariant it checks", async () => {
        const { byPath } = await generate();

        for (const [path, content] of Object.entries(byPath)) {
            if (!path.includes("/workflows/")) continue;
            expect(workflowProblems(path, content), path).toEqual([]);
        }
    });

    it("pins every external action to a full SHA", async () => {
        const { byPath } = await generate();

        for (const content of Object.values(byPath)) {
            for (const match of content.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)) {
                const value = match[1]!;
                if (value.startsWith("./")) continue;
                expect(value, value).toMatch(/@[0-9a-f]{40}$/);
            }
        }
    });

    it("gives every job an explicit permission set", async () => {
        const { byPath } = await generate();
        const releasePr = byPath[".github/workflows/release-pr.yaml"]!;

        expect(releasePr).toMatch(/^permissions:\s*\{\}$/m);
        expect(releasePr).toMatch(/^ {4}permissions:\n {6}contents: read$/m);
        expect(releasePr).toMatch(/^ {4}permissions:\n {6}contents: write$/m);
        expect(releasePr).toMatch(
            /^ {4}permissions:\n {6}contents: read\n {6}pull-requests: write$/m,
        );
    });

    it("never installs dependencies in a credentialed job", async () => {
        const { byPath } = await generate();
        const sync = byPath[".github/workflows/release-pr-sync.yaml"]!;
        const tag = byPath[".github/workflows/release-tag.yaml"]!;
        const publish = byPath[".github/workflows/release.yaml"]!;

        expect(sync).toContain('install-dependencies: "false"');
        expect(tag).toContain('install-dependencies: "false"');
        expect(publish).toContain('install-dependencies: "false"');
        expect(publish).not.toMatch(/name: Publish[\s\S]*install-dependencies: "true"/);
    });

    it("emits a workflow_run trigger only for ci-event and rejects pull_request runs", async () => {
        const poll = await generate(makeConfig());
        expect(poll.byPath[".github/workflows/release-tag.yaml"]).not.toMatch(
            /^ {2}workflow_run:/m,
        );

        const event = await generate(makeConfig({ ciEvent: true }));
        const tag = event.byPath[".github/workflows/release-tag.yaml"]!;
        expect(() => parseYaml(tag)).not.toThrow();
        expect(tag).toContain("workflow_run:");
        expect(tag).toContain('workflows: ["CI"]');
        expect(tag).toContain("github.event.workflow_run.event == 'push'");
        expect(tag).toContain("github.event.workflow_run.event == 'merge_group'");
        expect(tag).toContain('github.event.workflow_run.head_branch == "main"');
        expect(tag).toContain("schedule:");
        expect(tag).toContain('cron: "*/15 * * * *"');
        expect(tag).toContain("tag-reconcile:");
    });

    it("requires a reconcile schedule for ci-event", async () => {
        const config = makeConfig({ ciEvent: true });
        config.ci!.schedules = undefined;

        await expect(new GitHubActionsWorkflow().generate(config)).rejects.toThrow(/tagReconcile/);
    });

    it("fails closed when ci-event has no watched workflows", async () => {
        const config = makeConfig({ ciEvent: true });
        config.ci!.options = {};

        await expect(new GitHubActionsWorkflow().generate(config)).rejects.toThrow(
            /tagWaitWorkflows/,
        );
    });

    it("rejects tag-based action pins", async () => {
        const config = makeConfig();
        config.ci!.pin = "tag";

        await expect(new GitHubActionsWorkflow().generate(config)).rejects.toThrow(/full SHA/);
    });

    it("keeps the publish workflow the only one with an OIDC token", async () => {
        const { byPath } = await generate();

        expect(byPath[".github/workflows/release.yaml"]).toContain("id-token: write");
        for (const path of [
            ".github/workflows/release-pr.yaml",
            ".github/workflows/release-pr-sync.yaml",
            ".github/workflows/release-tag.yaml",
        ]) {
            expect(byPath[path]).not.toContain("id-token: write");
        }
    });

    it("uses configured workflow paths and environments", async () => {
        const config = makeConfig({
            workflows: {
                releasePr: ".github/workflows/custom-pr.yaml",
                sync: ".github/workflows/custom-sync.yaml",
                tag: ".github/workflows/custom-tag.yaml",
                publish: ".github/workflows/custom-publish.yaml",
            },
        });
        config.ci!.environments = {
            releasePr: "custom-pr",
            tag: "custom-tag",
            publish: "custom-publish",
        };

        const { files, byPath } = await generate(config);

        expect(files.map((file) => file.path)).toContain(".github/workflows/custom-pr.yaml");
        expect(byPath[".github/workflows/custom-pr.yaml"]).toContain('environment: "custom-pr"');
        expect(byPath[".github/workflows/custom-tag.yaml"]).toContain('environment: "custom-tag"');
        expect(byPath[".github/workflows/custom-publish.yaml"]).toContain(
            'environment: "custom-publish"',
        );
    });

    it("logs in to the registry and stages images when a publisher requires registry login and stage/smoke", async () => {
        const ociStub = stubPublisher(
            "images",
            {
                registryLogins: [
                    {
                        registry: "ghcr.io",
                        username: { kind: "ci-actor" },
                        password: { kind: "ci-token" },
                    },
                ],
            },
            { stage: true, smoke: true },
        );
        const { byPath } = await generate(makeConfig(), [ociStub]);
        const publish = byPath[".github/workflows/release.yaml"]!;
        const build = publish.slice(0, publish.indexOf("  publish:"));
        expect(build).toContain("docker/setup-buildx-action@");
        expect(build).not.toContain("docker/login-action@");

        const stage = publish.indexOf("stage --version");
        const smoke = publish.indexOf("smoke --version");
        const publishStep = publish.indexOf("publish --version");
        expect(publish).toContain("docker/setup-buildx-action@");
        expect(publish).toContain("docker/login-action@");
        expect(publish).toContain("registry: ghcr.io");
        expect(stage).toBeGreaterThan(-1);
        expect(smoke).toBeGreaterThan(stage);
        expect(publishStep).toBeGreaterThan(smoke);
    });

    it("skips container steps when no publisher uses OCI", async () => {
        const { byPath } = await generate();
        const publish = byPath[".github/workflows/release.yaml"]!;
        expect(publish).not.toContain("docker/login-action@");
        expect(publish).not.toContain("stage --version");
    });

    it("shell-quotes post-publish hooks and rejects expressions", async () => {
        const { byPath } = await generate(
            makeConfig({ after: [["gh", "workflow", "run", "x y"]] }),
        );
        expect(byPath[".github/workflows/release.yaml"]).toContain("'gh' 'workflow' 'run' 'x y'");

        await expect(
            new GitHubActionsWorkflow().generate(makeConfig({ after: [["echo", "${{ x }}"]] })),
        ).rejects.toThrow(/GitHub expressions/);
    });

    it("checks drift, missing files, and security regressions", async () => {
        const config = makeConfig();
        const { workflow, files } = await generate(config);
        const fs = new FakeFs();
        for (const file of files) fs.files.set(file.path, file.content);

        expect(await workflow.check(config, fs)).toEqual([]);

        fs.files.delete(files[0]!.path);
        expect(await workflow.check(config, fs)).toEqual([
            { path: files[0]!.path, message: "generated file is missing" },
        ]);

        const workflowFile = files.find((file) => file.path.includes("/workflows/"))!;
        fs.files.set(workflowFile.path, `${workflowFile.content}\n# drift`);
        const problems = await workflow.check(config, fs);
        expect(problems).toContainEqual({
            path: workflowFile.path,
            message: "generated file is stale; run hatsu ci generate --write",
        });

        fs.files.set(workflowFile.path, workflowFile.content.replace(/^permissions: \{\}\n/m, ""));
        expect(await workflow.check(config, fs)).toContainEqual({
            path: workflowFile.path,
            message: "missing top-level permissions: {}",
        });
    });

    it("generates a privilege-split scheduled workflow for snapshot channels", async () => {
        const config = makeConfig();
        config.channels.unshift({
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"],
            targets: { npm: { exact: true, tag: "nightly" } },
            trigger: "schedule",
            versionScheme: "snapshot",
        });
        config.ci!.schedules = { channels: { nightly: "0 2 * * *" } };

        const { byPath } = await generate(config);
        const nightly = byPath[".github/workflows/release-nightly.yaml"];
        expect(nightly).toBeDefined();
        expect(() => parseYaml(nightly!)).not.toThrow();
        expect(workflowProblems(".github/workflows/release-nightly.yaml", nightly!)).toEqual([]);
        expect(nightly).toContain('cron: "0 2 * * *"');
        expect(nightly).toContain('environment: "release-nightly"');
        expect(nightly).toContain("--ephemeral");
        expect(nightly).toContain("verify --channel");
        expect(nightly).toContain("hatsu-snapshot-");
        expect(nightly).toContain("repos/$REPO/deployments");
        expect(nightly).toContain("Record published snapshot");
        expect(nightly).toContain('install-dependencies: "false"');
        expect(byPath[".github/workflows/release-pr.yaml"]).not.toContain("nightly");

        const selectorMatch = /deployments"[^\n]*\|\s*node -e '([\s\S]*?)' \|\| true/.exec(
            nightly!,
        );
        expect(selectorMatch).not.toBeNull();
        const selectedSha = execFileSync(process.execPath, ["-e", selectorMatch![1]!], {
            input: JSON.stringify([
                [
                    { id: 10, sha: "older-sha-1111", created_at: "2026-12-13T02:00:00Z" },
                    { id: 12, sha: "newest-sha-3333", created_at: "2026-12-14T02:00:00Z" },
                ],
                [{ id: 11, sha: "middle-sha-2222", created_at: "2026-12-14T02:00:00Z" }],
            ]),
            encoding: "utf8",
        });
        expect(selectedSha).toBe("newest-sha-3333");
    });

    it("grants contents: write to scheduled publish when channel.tag is true", async () => {
        const config = makeConfig();
        config.channels.unshift({
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"],
            targets: { npm: { exact: true, tag: "nightly" } },
            trigger: "schedule",
            versionScheme: "snapshot",
            tag: true,
        });
        config.ci!.schedules = { channels: { nightly: "0 2 * * *" } };

        const { byPath } = await generate(config);
        const nightly = byPath[".github/workflows/release-nightly.yaml"]!;
        expect(nightly).toMatch(/publish:[\s\S]*contents: write/);
    });

    it("rejects colliding scheduled workflow paths and invalid workflow locations", async () => {
        const colliding = makeConfig();
        colliding.channels.unshift({
            name: "tag",
            rank: 1,
            preRelease: "-tag.{{timestamp}}",
            supports: ["major", "minor", "patch"],
            targets: { npm: { exact: true, tag: "nightly" } },
            trigger: "schedule",
            versionScheme: "snapshot",
        });
        colliding.ci!.schedules = { channels: { tag: "0 2 * * *" } };
        colliding.ci!.environments = {
            releasePr: "release-pr",
            tag: "release-tag",
            publish: "release",
            publishByChannel: { tag: "release-scheduled-tag" },
        };
        await expect(new GitHubActionsWorkflow().generate(colliding)).rejects.toThrow(
            /duplicate generated workflow path/,
        );

        const badPath = makeConfig();
        badPath.channels.unshift({
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"],
            targets: { npm: { exact: true, tag: "nightly" } },
            trigger: "schedule",
            versionScheme: "snapshot",
        });
        badPath.ci!.schedules = { channels: { nightly: "0 2 * * *" } };
        badPath.ci!.workflows = {
            releasePr: ".github/workflows/release-pr.yaml",
            sync: ".github/workflows/release-pr-sync.yaml",
            tag: ".github/workflows/release-tag.yaml",
            publish: ".github/workflows/release.yaml",
            scheduled: { nightly: "workflows/nightly.yaml" },
        };
        await expect(new GitHubActionsWorkflow().generate(badPath)).rejects.toThrow(
            /\.github\/workflows\//,
        );
    });

    it("propagates core skip reasons to notices and push/open-pr logs without checking out skipped lines", async () => {
        const { byPath } = await generate();
        const releasePr = byPath[".github/workflows/release-pr.yaml"]!;
        const parsed = parseYaml(releasePr) as {
            jobs: {
                push: { steps: Array<{ name: string; if?: string }> };
                "open-pr": { steps: Array<{ name: string; if?: string }> };
            };
        };

        expect(releasePr).toContain('OUT="$RUNNER_TEMP/hatsu/skip-reason.txt"');
        expect(releasePr).toContain('::notice title=" + title + "::');
        expect(releasePr).toContain('.replace(/:/g, "%3A").replace(/,/g, "%2C")');
        expect(releasePr).toContain("Skipping push:");
        expect(releasePr).toContain("No release PR created:");

        for (const job of [parsed.jobs.push, parsed.jobs["open-pr"]]) {
            const checkout = job.steps.find(
                (step) => step.name === "Check out the workflow commit",
            );
            const fetch = job.steps.find((step) => step.name === "Fetch Hatsu");
            expect(checkout?.if).toBe("steps.plan.outputs.skip == 'false'");
            expect(fetch?.if).toBe("steps.plan.outputs.skip == 'false'");
        }
    });

    it("emits ci.setup steps only in selected workspace jobs with YAML-safe uses and with keys", async () => {
        const unscoped = makeConfig();
        unscoped.ci!.setup = [
            {
                name: "Install Omni",
                uses: "./.github/actions/setup-omni:",
                with: { version: "1.x", cache: true, null: "literal-null-key" },
            },
        ];
        const unscopedOut = await generate(unscoped);
        expect(unscopedOut.byPath[setupActionPath()]).not.toContain("setup-omni");
        expect(unscopedOut.byPath[".github/workflows/release-pr-sync.yaml"]).not.toContain(
            "setup-omni",
        );
        expect(unscopedOut.byPath[".github/workflows/release-tag.yaml"]).not.toContain(
            "setup-omni",
        );

        const releaseYaml = parseYaml(unscopedOut.byPath[".github/workflows/release.yaml"]!) as {
            jobs: {
                build: {
                    steps: Array<{
                        name?: string;
                        uses?: string;
                        with?: Record<string, unknown>;
                    }>;
                };
                publish: { steps: Array<{ uses?: string }> };
            };
        };
        const buildOmniStep = releaseYaml.jobs.build.steps.find(
            (step) => step.name === "Install Omni",
        );
        expect(buildOmniStep).toEqual({
            name: "Install Omni",
            uses: "./.github/actions/setup-omni:",
            with: { version: "1.x", cache: true, null: "literal-null-key" },
        });
        expect(
            releaseYaml.jobs.publish.steps.some((step) => step.uses?.includes("setup-omni")),
        ).toBe(false);

        const releasePrYaml = parseYaml(
            unscopedOut.byPath[".github/workflows/release-pr.yaml"]!,
        ) as {
            jobs: {
                prepare: { steps: Array<{ name?: string; uses?: string }> };
            };
        };
        expect(
            releasePrYaml.jobs.prepare.steps.some(
                (step) => step.uses === "./.github/actions/setup-omni:",
            ),
        ).toBe(true);
        for (const [path, content] of Object.entries(unscopedOut.byPath)) {
            expect(() => parseYaml(content), path).not.toThrow();
            if (path.startsWith(".github/workflows/")) {
                expect(workflowProblems(path, content), path).toEqual([]);
            }
        }

        const scoped = makeConfig();
        scoped.ci!.setup = [
            {
                name: "Install Omni",
                uses: "./.github/actions/setup-omni",
                jobs: ["build"],
            },
            {
                uses: "dtolnay/rust-toolchain@631a55b12751854ce901e0a3918898b02348242e",
                jobs: ["prepare"],
            },
        ];
        scoped.channels.unshift({
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"],
            targets: { npm: { exact: true, tag: "nightly" } },
            trigger: "schedule",
            versionScheme: "snapshot",
        });
        scoped.ci!.schedules = { channels: { nightly: "0 2 * * *" } };

        const scopedOut = await generate(scoped);
        expect(scopedOut.byPath[setupActionPath()]).not.toContain("setup-omni");
        expect(scopedOut.byPath[setupActionPath()]).not.toContain("rust-toolchain");

        expect(scopedOut.byPath[".github/workflows/release-pr.yaml"]).toContain("rust-toolchain");
        expect(scopedOut.byPath[".github/workflows/release-pr.yaml"]).not.toContain("setup-omni");

        expect(scopedOut.byPath[".github/workflows/release.yaml"]).toContain("setup-omni");
        expect(scopedOut.byPath[".github/workflows/release.yaml"]).not.toContain("rust-toolchain");

        expect(scopedOut.byPath[".github/workflows/release-nightly.yaml"]).toContain("setup-omni");
        expect(scopedOut.byPath[".github/workflows/release-nightly.yaml"]).not.toContain(
            "rust-toolchain",
        );

        for (const [path, content] of Object.entries(scopedOut.byPath)) {
            expect(() => parseYaml(content), path).not.toThrow();
            if (path.startsWith(".github/workflows/")) {
                expect(workflowProblems(path, content), path).toEqual([]);
            }
        }
    });

    it("injects Cloudflare Pages secrets into publish jobs only when cloudflare-pages is configured", async () => {
        const withoutCf = await generate();
        expect(withoutCf.byPath[".github/workflows/release.yaml"]).not.toContain(
            "CLOUDFLARE_API_TOKEN",
        );

        const withCf = makeConfig();
        withCf.publish = {
            enabled: true,
            publishers: [
                ...(withCf.publish?.publishers ?? []),
                {
                    id: "pages",
                    adapter: "cloudflare-pages",
                    options: { projects: [{ name: "my-docs", dir: "apps/docs/dist" }] },
                },
            ],
        };
        withCf.channels.unshift({
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"],
            targets: { pages: { exact: true, tag: "nightly" } },
            trigger: "schedule",
            versionScheme: "snapshot",
        });
        withCf.ci!.schedules = { channels: { nightly: "0 2 * * *" } };

        const out = await generate(withCf, [
            stubPublisher("pages", {
                env: [
                    {
                        env: "CLOUDFLARE_API_TOKEN",
                        source: { kind: "secret", name: "CLOUDFLARE_API_TOKEN" },
                        scope: "step",
                    },
                    {
                        env: "CLOUDFLARE_ACCOUNT_ID",
                        source: { kind: "secret", name: "CLOUDFLARE_ACCOUNT_ID" },
                        scope: "step",
                    },
                ],
            }),
        ]);
        for (const wfPath of [
            ".github/workflows/release.yaml",
            ".github/workflows/release-nightly.yaml",
        ]) {
            const content = out.byPath[wfPath]!;
            const parsed = parseYaml(content) as {
                jobs: {
                    publish: {
                        env?: Record<string, string>;
                        steps: Array<{ name?: string; env?: Record<string, string> }>;
                    };
                };
            };
            expect(parsed.jobs.publish.env?.CLOUDFLARE_API_TOKEN).toBeUndefined();
            expect(parsed.jobs.publish.env?.CLOUDFLARE_ACCOUNT_ID).toBeUndefined();
            for (const stepName of ["Publish", "Verify what was published"]) {
                const step = parsed.jobs.publish.steps.find((s) => s.name === stepName);
                expect(step?.env?.CLOUDFLARE_API_TOKEN).toBe("${{ secrets.CLOUDFLARE_API_TOKEN }}");
                expect(step?.env?.CLOUDFLARE_ACCOUNT_ID).toBe(
                    "${{ secrets.CLOUDFLARE_ACCOUNT_ID }}",
                );
            }
            expect(workflowProblems(wfPath, content), wfPath).toEqual([]);
        }
    });

    it("maps custom step-scoped env credentials from secrets or vars and rejects conflicts", async () => {
        const cfg = makeConfig();
        const pagesStub = stubPublisher("pages", {
            env: [
                {
                    env: "CF_TOKEN_RUNTIME",
                    source: { kind: "secret", name: "DOCS_CF_TOKEN" },
                    scope: "step",
                },
                {
                    env: "DOCS_CF_ACCOUNT_ID",
                    source: { kind: "var", name: "DOCS_CF_ACCOUNT_ID" },
                    scope: "step",
                },
            ],
        });

        const out = await generate(cfg, [pagesStub]);
        const content = out.byPath[".github/workflows/release.yaml"]!;
        const parsed = parseYaml(content) as {
            jobs: {
                publish: {
                    steps: Array<{ name?: string; env?: Record<string, string> }>;
                };
            };
        };
        for (const stepName of ["Publish", "Verify what was published"]) {
            const step = parsed.jobs.publish.steps.find((s) => s.name === stepName);
            expect(step?.env?.CF_TOKEN_RUNTIME).toBe("${{ secrets.DOCS_CF_TOKEN }}");
            expect(step?.env?.DOCS_CF_ACCOUNT_ID).toBe("${{ vars.DOCS_CF_ACCOUNT_ID }}");
            expect(step?.env?.CLOUDFLARE_API_TOKEN).toBeUndefined();
            expect(step?.env?.CLOUDFLARE_ACCOUNT_ID).toBeUndefined();
        }
        expect(workflowProblems(".github/workflows/release.yaml", content)).toEqual([]);

        const a = stubPublisher("pages-a", {
            env: [{ env: "SHARED_ACCT", source: { kind: "secret", name: "ACCT_A" } }],
        });
        const b = stubPublisher("pages-b", {
            env: [{ env: "SHARED_ACCT", source: { kind: "var", name: "ACCT_B" } }],
        });
        await expect(generate(makeConfig(), [a, b])).rejects.toThrow(
            /conflicting credential binding for env "SHARED_ACCT"/,
        );

        const jobScoped = stubPublisher("npm", {
            env: [
                {
                    env: "NODE_AUTH_TOKEN",
                    source: { kind: "secret", name: "NPM_TOKEN" },
                    scope: "job",
                },
            ],
        });
        const stepConflict = stubPublisher("pages", {
            env: [
                {
                    env: "NODE_AUTH_TOKEN",
                    source: { kind: "secret", name: "OTHER_TOKEN" },
                    scope: "step",
                },
            ],
        });
        await expect(generate(makeConfig(), [jobScoped, stepConflict])).rejects.toThrow(
            /conflicting credential binding for env "NODE_AUTH_TOKEN"/,
        );

        const stepSame = stubPublisher("pages", {
            env: [
                {
                    env: "NODE_AUTH_TOKEN",
                    source: { kind: "secret", name: "NPM_TOKEN" },
                    scope: "step",
                },
            ],
        });
        const deduped = await generate(makeConfig(), [jobScoped, stepSame]);
        const dedupedParsed = parseYaml(deduped.byPath[".github/workflows/release.yaml"]!) as {
            jobs: {
                publish: {
                    env?: Record<string, string>;
                    steps: Array<{ name?: string; env?: Record<string, string> }>;
                };
            };
        };
        expect(dedupedParsed.jobs.publish.env?.NODE_AUTH_TOKEN).toBe("${{ secrets.NPM_TOKEN }}");
        const dedupedPublish = dedupedParsed.jobs.publish.steps.find((s) => s.name === "Publish");
        expect(dedupedPublish?.env?.NODE_AUTH_TOKEN).toBeUndefined();

        const reservedCollision = stubPublisher("bad", {
            env: [{ env: "GH_TOKEN", source: { kind: "secret", name: "MY_TOKEN" } }],
        });
        await expect(generate(makeConfig(), [reservedCollision])).rejects.toThrow(
            /collides with a workflow-owned environment variable/,
        );

        const configWithPublishers = makeConfig({
            publishers: [{ id: "pages", adapter: "cloudflare-pages" }],
        });
        await expect(new GitHubActionsWorkflow().generate(configWithPublishers)).rejects.toThrow(
            /missing instantiated Publisher\(s\) for configured publish\.publishers: pages/,
        );
    });

    it("injects job-scoped env, registryLogins, and generic publisher.env mappings", async () => {
        const cfg = makeConfig();
        cfg.publish = {
            enabled: true,
            publishers: [
                {
                    id: "npm",
                    adapter: "npm",
                    env: {
                        EXTRA_SECRET: { secret: "MY_EXTRA_SECRET" },
                        EXTRA_VAR: { var: "MY_EXTRA_VAR" },
                    },
                },
            ],
        };

        const customNpm = stubPublisher("npm", {
            env: [
                {
                    env: "NODE_AUTH_TOKEN",
                    source: { kind: "secret", name: "CUSTOM_NPM_TOKEN" },
                    scope: "job",
                },
            ],
        });
        const customOci = stubPublisher(
            "images",
            {
                registryLogins: [
                    {
                        registry: "docker.io",
                        username: { kind: "var", name: "DOCKERHUB_USER" },
                        password: { kind: "secret", name: "DOCKERHUB_TOKEN" },
                    },
                ],
            },
            { stage: true, smoke: true },
        );

        const out = await generate(cfg, [customNpm, customOci]);
        const content = out.byPath[".github/workflows/release.yaml"]!;
        const parsed = parseYaml(content) as {
            jobs: {
                publish: {
                    env?: Record<string, string>;
                    steps: Array<{
                        name?: string;
                        with?: Record<string, string>;
                        env?: Record<string, string>;
                    }>;
                };
            };
        };

        expect(parsed.jobs.publish.env?.NODE_AUTH_TOKEN).toBe("${{ secrets.CUSTOM_NPM_TOKEN }}");

        const login = parsed.jobs.publish.steps.find((s) => s.name === "Log in to docker.io");
        expect(login?.with?.username).toBe("${{ vars.DOCKERHUB_USER }}");
        expect(login?.with?.password).toBe("${{ secrets.DOCKERHUB_TOKEN }}");

        for (const stepName of ["Publish", "Verify what was published"]) {
            const step = parsed.jobs.publish.steps.find((s) => s.name === stepName);
            expect(step?.env?.EXTRA_SECRET).toBe("${{ secrets.MY_EXTRA_SECRET }}");
            expect(step?.env?.EXTRA_VAR).toBe("${{ vars.MY_EXTRA_VAR }}");
        }
        expect(workflowProblems(".github/workflows/release.yaml", content)).toEqual([]);
    });
});

describe("workflowProblems", () => {
    const path = ".github/workflows/test.yaml";

    async function releasePr(): Promise<string> {
        const { byPath } = await generate();
        return byPath[".github/workflows/release-pr.yaml"]!;
    }

    it("requires default-deny permissions", async () => {
        const content = (await releasePr()).replace(/^permissions:\s*\{\}\n/m, "");
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "missing top-level permissions: {}",
        );
    });

    it("forbids pull_request_target", async () => {
        const content = (await releasePr()).replace("  push:", "  pull_request_target:");
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "pull_request_target is forbidden",
        );
    });

    it("requires full-SHA action pins", async () => {
        const content = (await releasePr()).replace(
            /actions\/checkout@[0-9a-f]{40}/,
            "actions/checkout@v5",
        );
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "action is not pinned to a full SHA: actions/checkout@v5",
        );
    });

    it("forbids expressions inside run blocks", async () => {
        const content = (await releasePr()).replace(
            "git config user.name",
            'echo "${{ github.sha }}"\n          git config user.name',
        );
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "expression inside run is forbidden",
        );
    });

    it("requires every job to declare permissions", async () => {
        const content = (await releasePr()).replace(/^ {4}permissions:\n {6}contents: write$/m, "");
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "job push does not declare permissions",
        );
    });

    it("requires an approval environment on credentialed jobs", async () => {
        const content = (await releasePr()).replace(/^ {4}environment: "release-pr"$/m, "");
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "credentialed job push has no approval environment",
        );
    });

    it("requires a workflow_run guard against non-push runs", async () => {
        const { byPath } = await generate(makeConfig({ ciEvent: true }));
        const content = byPath[".github/workflows/release-tag.yaml"]!.replace(
            "github.event.workflow_run.event == 'push'",
            "true",
        );
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "workflow_run must reject runs that are not push or merge_group",
        );
    });

    it("requires credentialed jobs to skip dependency installation", async () => {
        const { byPath } = await generate();
        const content = byPath[".github/workflows/release-pr-sync.yaml"]!.replace(
            /install-dependencies: "false"/,
            'install-dependencies: "true"',
        );
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "credentialed job sync installs repository dependencies",
        );
    });

    it("forbids repository package scripts in credentialed jobs", async () => {
        const content = (await releasePr()).replace(
            'run: node "$RUNNER_TEMP/hatsu.mjs" push',
            'run: bun run build && node "$RUNNER_TEMP/hatsu.mjs" push',
        );
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "credentialed job push runs repository package scripts",
        );
    });

    it("requires credentialed checkouts to drop persisted credentials", async () => {
        const content = (await releasePr()).replace(
            /persist-credentials: false/g,
            "persist-credentials: true",
        );
        expect(workflowProblems(path, content).map((problem) => problem.message)).toContain(
            "credentialed job push persists checkout credentials",
        );
    });
});
