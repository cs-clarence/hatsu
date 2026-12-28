import type {
    CommandResult,
    CommandRunner,
    Publisher,
    PublisherCapabilities,
    PublisherCiRequirements,
} from "@hatsu-js/plugin-api";
import { configSchema, type ReleaseConfig } from "@hatsu-js/schema";
import { describe, expect, it } from "vitest";
import { planGitHubEnvironments, setupGitHubEnvironments } from "./environments.ts";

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

const npmStub = stubPublisher("npm", {
    env: [
        {
            env: "NODE_AUTH_TOKEN",
            source: { kind: "secret", name: "NPM_TOKEN" },
            scope: "job",
        },
    ],
});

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

const ok = (body: unknown = {}): CommandResult => ({
    code: 0,
    stdout: JSON.stringify(body),
    stderr: "",
});
const notFound: CommandResult = { code: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)" };

function makeConfig(): ReleaseConfig {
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
        ci: {
            adapter: "github-actions",
            cli: {
                version: "0.1.0",
                integrity: "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            },
        },
        publish: {
            enabled: true,
            publishers: [
                {
                    id: "npm",
                    adapter: "npm",
                    options: { packages: [{ name: "@acme/widget", dir: "." }] },
                },
            ],
        },
    });
}

describe("planGitHubEnvironments", () => {
    it("derives the three environments, branch/tag policies, and publisher secrets", () => {
        const plans = planGitHubEnvironments(makeConfig(), { publishers: [npmStub] });
        expect(plans).toEqual([
            {
                role: "releasePr",
                name: "release-pr",
                policies: [{ name: "main", type: "branch" }],
                requiresApproval: false,
                preventSelfReview: false,
                expectedSecrets: [],
            },
            {
                role: "tag",
                name: "release-tag",
                policies: [{ name: "main", type: "branch" }],
                requiresApproval: true,
                preventSelfReview: true,
                expectedSecrets: [],
            },
            {
                role: "publish",
                name: "release",
                policies: [{ name: "v*", type: "tag" }],
                requiresApproval: true,
                preventSelfReview: true,
                expectedSecrets: ["NPM_TOKEN"],
            },
        ]);
    });

    it("adds an unattended branch-scoped publish environment for scheduled channels", () => {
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

        const plans = planGitHubEnvironments(config, { publishers: [npmStub] });
        expect(plans.find((plan) => plan.name === "release-nightly")).toEqual({
            role: "publish",
            name: "release-nightly",
            policies: [{ name: "main", type: "branch" }],
            requiresApproval: false,
            preventSelfReview: false,
            expectedSecrets: ["NPM_TOKEN"],
        });

        config.ci = {
            adapter: "github-actions",
            pin: "sha",
            environments: {
                releasePr: "release-pr",
                tag: "release-tag",
                publish: "release",
                publishByChannel: { nightly: "release" },
            },
        };
        expect(() => planGitHubEnvironments(config, { publishers: [npmStub] })).toThrow(
            /collides with a standard/,
        );
    });
});

describe("setupGitHubEnvironments", () => {
    it("makes no API calls in dry-run mode", async () => {
        const runner = new FakeRunner(() => ok());
        const outcomes = await setupGitHubEnvironments(makeConfig(), runner, {
            dryRun: true,
            reviewers: ["octocat"],
            publishers: [npmStub],
        });

        expect(runner.calls).toHaveLength(0);
        expect(outcomes.map((o) => o.status)).toEqual([
            "would-create",
            "would-create",
            "would-create",
        ]);
        expect(outcomes[2]?.missingSecrets[0]?.hint).toContain("gh secret set NPM_TOKEN");
    });

    it("creates missing environments, preserves existing ones, and skips duplicate policies", async () => {
        const runner = new FakeRunner((command) => {
            const endpoint = command[4] ?? "";
            const isPut = command.includes("PUT");
            const isPost = command.includes("POST");

            if (endpoint === "users/octocat") return ok({ id: 42 });
            if (endpoint === "repos/acme/widget/environments/release-pr" && !isPut) {
                return ok({ name: "release-pr" });
            }
            if (
                endpoint ===
                    "repos/acme/widget/environments/release-pr/deployment-branch-policies" &&
                !isPost
            ) {
                return ok({ branch_policies: [{ name: "main", type: "branch" }] });
            }
            if (endpoint.endsWith("/deployment-branch-policies") && !isPost) {
                return ok({ branch_policies: [] });
            }
            if (endpoint.endsWith("/secrets")) {
                return ok({ secrets: [] });
            }
            if (!isPut && !isPost) return notFound;
            return ok({});
        });

        const outcomes = await setupGitHubEnvironments(makeConfig(), runner, {
            reviewers: ["octocat"],
            publishers: [npmStub],
        });

        expect(outcomes.map((o) => ({ name: o.name, status: o.status }))).toEqual([
            { name: "release-pr", status: "updated" },
            { name: "release-tag", status: "created" },
            { name: "release", status: "created" },
        ]);
        expect(outcomes[0]?.policies).toEqual([
            { name: "main", type: "branch", status: "existing" },
        ]);
        expect(outcomes[1]?.policies).toEqual([
            { name: "main", type: "branch", status: "created" },
        ]);
        expect(outcomes[2]?.policies).toEqual([{ name: "v*", type: "tag", status: "created" }]);
        expect(outcomes[0]?.reviewers).toEqual([]);
        expect(outcomes[1]?.reviewers).toEqual(["user:octocat"]);
        expect(outcomes[2]?.reviewers).toEqual(["user:octocat"]);
        expect(outcomes[2]?.missingSecrets[0]?.name).toBe("NPM_TOKEN");
    });

    it("adds publisher stepEnv secrets to publish environments including scheduled channels", () => {
        const config = makeConfig();
        config.channels.unshift({
            name: "nightly",
            rank: 1,
            preRelease: "-nightly.{{timestamp}}",
            supports: ["major", "minor", "patch"],
            targets: { pages: { exact: true, tag: "nightly" } },
            trigger: "schedule",
            versionScheme: "snapshot",
        });

        const pagesStub = stubPublisher("pages", {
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
        });
        const plans = planGitHubEnvironments(config, { publishers: [npmStub, pagesStub] });
        const publishPlans = plans.filter((p) => p.role === "publish");
        expect(publishPlans).toHaveLength(2);
        for (const plan of publishPlans) {
            expect(plan.expectedSecrets).toEqual([
                "CLOUDFLARE_ACCOUNT_ID",
                "CLOUDFLARE_API_TOKEN",
                "NPM_TOKEN",
            ]);
        }
    });

    it("tracks only secret-backed credentials and excludes vars and GITHUB_TOKEN", () => {
        const config = makeConfig();
        config.publish!.publishers = [
            {
                id: "custom",
                adapter: "custom",
                env: {
                    CUSTOM_SECRET_ENV: { secret: "MY_CUSTOM_SECRET" },
                    CUSTOM_VAR_ENV: { var: "MY_CUSTOM_VAR" },
                },
            },
        ];

        const customNpm = stubPublisher("npm", {
            env: [
                {
                    env: "NODE_AUTH_TOKEN",
                    source: { kind: "secret", name: "ORG_NPM_TOKEN" },
                    scope: "job",
                },
            ],
        });
        const customPages = stubPublisher("pages", {
            env: [
                {
                    env: "MY_CF_TOKEN",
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
        const customOci = stubPublisher("images", {
            registryLogins: [
                {
                    registry: "docker.io",
                    username: { kind: "var", name: "DOCKERHUB_USER" },
                    password: { kind: "secret", name: "DOCKERHUB_TOKEN" },
                },
            ],
        });

        const publishPlan = planGitHubEnvironments(config, {
            publishers: [customNpm, customPages, customOci, stubPublisher("custom")],
        }).find((p) => p.role === "publish");
        expect(publishPlan?.expectedSecrets).toEqual([
            "DOCKERHUB_TOKEN",
            "DOCS_CF_TOKEN",
            "MY_CUSTOM_SECRET",
            "ORG_NPM_TOKEN",
        ]);
    });

    it("rejects omitted publisher instances when config.publish.publishers is configured", () => {
        expect(() => planGitHubEnvironments(makeConfig())).toThrow(
            /missing instantiated Publisher\(s\) for configured publish\.publishers: npm/,
        );
    });
});
