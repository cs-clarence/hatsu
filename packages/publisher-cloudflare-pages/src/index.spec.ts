import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { planPublish } from "@hatsu-js/core";
import type { PublishContext, PublisherInitContext } from "@hatsu-js/plugin-api";
import type { Channel, ReleaseConfig } from "@hatsu-js/schema";
import { afterEach, describe, expect, it } from "vitest";
import {
    CloudflarePagesPublisher,
    cloudflarePagesPublisher,
    formatHatsuCommitMessage,
    hashPagesAsset,
    parseCloudflarePagesOptions,
    parseHatsuCommitMessage,
    resolveCloudflarePagesCredentials,
    validateCloudflarePagesOptions,
    type FetchLike,
} from "./index.ts";

const SECRET_TOKEN = "cf-super-secret-token-value";
const ACCOUNT_ID = "acc1234567890";

const STABLE_CHANNEL: Channel = {
    name: "stable",
    rank: 1,
    preRelease: null,
    supports: ["patch", "minor", "major"],
    trigger: "tag",
    versionScheme: "counter",
    targets: {
        pages: { exact: true, tag: "production" },
    },
};

const RC_CHANNEL: Channel = {
    name: "rc",
    rank: 2,
    preRelease: "-rc.N",
    supports: ["patch", "minor", "major"],
    trigger: "tag",
    versionScheme: "counter",
    targets: {
        pages: { exact: true, tag: "next" },
    },
};

function makeConfig(channels: Channel[] = [STABLE_CHANNEL, RC_CHANNEL]): ReleaseConfig {
    return {
        schemaVersion: 1,
        repository: {
            host: "github",
            owner: "acme",
            name: "site",
            baseBranch: "main",
            tagPrefix: "v",
            defaultBranchProtected: true,
        },
        versioning: {
            groups: {
                core: {
                    role: "driver",
                    versionSource: "package.json",
                    trigger: { from: "all" },
                    files: [],
                },
            },
        },
        channels,
        engine: { adapter: "git-cliff" },
        publish: { enabled: true, publishers: [] },
    } as unknown as ReleaseConfig;
}

function makeCtx(
    overrides: Partial<PublishContext> = {},
    channel: Channel = STABLE_CHANNEL,
): PublishContext {
    return {
        config: makeConfig([channel]),
        line: "core",
        tag: "v1.2.0",
        version: "1.2.0",
        channel,
        dryRun: false,
        ...overrides,
    };
}

function makeInitCtx(overrides: Partial<PublisherInitContext> = {}): PublisherInitContext {
    return {
        config: makeConfig(),
        line: "core",
        seedVersion: "0.0.0",
        adoptBaseline: false,
        dryRun: false,
        ...overrides,
    };
}

function cfJson(result: unknown, status = 200, extra: Record<string, unknown> = {}): Response {
    return Response.json(
        {
            success: status >= 200 && status < 300,
            errors:
                status >= 200 && status < 300 ? [] : [{ code: status, message: `err ${status}` }],
            result,
            ...extra,
        },
        { status },
    );
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "hatsu-cf-pages-"));
    tempDirs.push(dir);
    return dir;
}

afterEach(async () => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()!;
        await rm(dir, { recursive: true, force: true });
    }
});

describe("validateCloudflarePagesOptions", () => {
    it("accepts valid multi-project options", () => {
        const res = validateCloudflarePagesOptions({
            projects: [
                { name: "acme-docs", dir: "apps/docs/dist", branchMap: { production: "main" } },
                { name: "acme-web", dir: "apps/web/dist" },
            ],
            postVerify: true,
            verifyUrl: false,
            maxSnapshotPages: 5,
        });
        expect(res.ok).toBe(true);
        expect(res.value?.projects).toHaveLength(2);
    });

    it("rejects empty projects, duplicate names, unknown keys, and bad maxSnapshotPages", () => {
        expect(validateCloudflarePagesOptions(null).ok).toBe(false);
        expect(validateCloudflarePagesOptions({ projects: [] }).ok).toBe(false);
        expect(
            validateCloudflarePagesOptions({
                projects: [
                    { name: "dup", dir: "a" },
                    { name: "dup", dir: "b" },
                ],
                extra: 1,
                maxSnapshotPages: 0,
            }).problems,
        ).toEqual(
            expect.arrayContaining([
                'unknown cloudflare-pages publisher option "extra"',
                'duplicate project name "dup" in projects',
                "maxSnapshotPages must be a positive integer",
            ]),
        );
        expect(() => parseCloudflarePagesOptions({})).toThrow();
    });

    it("validates and resolves custom credentials (secret, var, env, and shorthand)", () => {
        expect(resolveCloudflarePagesCredentials({})).toEqual({
            apiToken: {
                env: "CLOUDFLARE_API_TOKEN",
                source: "secret",
                sourceName: "CLOUDFLARE_API_TOKEN",
            },
            accountId: {
                env: "CLOUDFLARE_ACCOUNT_ID",
                source: "secret",
                sourceName: "CLOUDFLARE_ACCOUNT_ID",
            },
        });

        const valid = validateCloudflarePagesOptions({
            projects: [{ name: "acme-docs", dir: "dist" }],
            credentials: {
                apiToken: { secret: "DOCS_CF_TOKEN", env: "MY_CF_TOKEN" },
                accountId: { env: "DOCS_CF_ACCOUNT_ID" },
            },
        });
        expect(valid.ok).toBe(true);
        expect(resolveCloudflarePagesCredentials(valid.value)).toEqual({
            apiToken: { env: "MY_CF_TOKEN", source: "secret", sourceName: "DOCS_CF_TOKEN" },
            accountId: {
                env: "DOCS_CF_ACCOUNT_ID",
                source: "var",
                sourceName: "DOCS_CF_ACCOUNT_ID",
            },
        });

        expect(
            resolveCloudflarePagesCredentials({
                credentials: {
                    apiToken: "CF_TOKEN_SHORT",
                    accountId: { var: "CF_ACCT_VAR", env: "CF_ACCT_ENV" },
                },
            }),
        ).toEqual({
            apiToken: { env: "CF_TOKEN_SHORT", source: "secret", sourceName: "CF_TOKEN_SHORT" },
            accountId: { env: "CF_ACCT_ENV", source: "var", sourceName: "CF_ACCT_VAR" },
        });

        expect(
            validateCloudflarePagesOptions({
                projects: [{ name: "acme-docs", dir: "dist" }],
                credentials: {
                    apiToken: { secret: "A", var: "B" } as unknown as string,
                    accountId: "bad-name",
                },
            }).problems,
        ).toEqual(
            expect.arrayContaining([
                "credentials.apiToken cannot set both secret and var",
                "credentials.accountId must be a valid identifier (letters, digits, underscores)",
            ]),
        );

        expect(
            validateCloudflarePagesOptions({
                projects: [{ name: "acme-docs", dir: "dist" }],
                credentials: {
                    apiToken: "SAME_NAME",
                    accountId: { env: "SAME_NAME" },
                },
            }).problems,
        ).toContain(
            'credentials.apiToken and credentials.accountId cannot use the same env var "SAME_NAME"',
        );
    });

    it("reads custom credential env vars at runtime", async () => {
        const seen: { auth?: string; url?: string } = {};
        const publisher = new CloudflarePagesPublisher(
            "pages",
            {
                projects: [{ name: "acme-docs", dir: "dist" }],
                credentials: {
                    apiToken: { secret: "CF_DOCS_TOKEN", env: "DOCS_TOKEN_ENV" },
                    accountId: { var: "CF_DOCS_ACCOUNT", env: "DOCS_ACCOUNT_ENV" },
                },
            },
            {
                env: { DOCS_TOKEN_ENV: SECRET_TOKEN, DOCS_ACCOUNT_ENV: ACCOUNT_ID },
                fetch: async (input, init) => {
                    seen.url = String(input);
                    seen.auth = new Headers(init?.headers).get("Authorization") ?? undefined;
                    return new Response(
                        JSON.stringify({
                            success: true,
                            result: [],
                            result_info: { total_pages: 1 },
                        }),
                        { status: 200 },
                    );
                },
            },
        );
        await publisher.snapshot(makeCtx(), ["production"]);
        expect(seen.auth).toBe(`Bearer ${SECRET_TOKEN}`);
        expect(seen.url).toContain(`/accounts/${ACCOUNT_ID}/pages/projects/acme-docs/deployments`);

        const missing = new CloudflarePagesPublisher(
            "pages",
            {
                projects: [{ name: "acme-docs", dir: "dist" }],
                credentials: { apiToken: "CUSTOM_TOKEN_ONLY" },
            },
            { env: {} },
        );
        await expect(missing.snapshot(makeCtx(), ["production"])).rejects.toThrow(
            "CUSTOM_TOKEN_ONLY environment variable is required",
        );
    });

    it("builds a typed publisher config with cloudflarePagesPublisher", () => {
        const spec = cloudflarePagesPublisher({
            id: "pages",
            order: 2,
            build: ["bun", "run", "build:docs"],
            options: { projects: [{ name: "acme-docs", dir: "dist" }] },
        });
        expect(spec.adapter).toBe("cloudflare-pages");
        expect(spec.id).toBe("pages");
        expect(spec.order).toBe(2);
    });
});

describe("hashing and commit message helpers", () => {
    it("matches Wrangler BLAKE3 asset hashes for text, binary, and extensionless files", () => {
        expect(
            hashPagesAsset("index.html", new TextEncoder().encode("<h1>Hatsu Spike v1</h1>\n")),
        ).toBe("cdf5a5b17e4c8801a63ab66c4e5b02a4");
        expect(
            hashPagesAsset("logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10])),
        ).toBe("3d6100a2cebc845409d665244f93d67b");
        expect(hashPagesAsset("CNAME", new TextEncoder().encode("docs.example.com\n"))).toBe(
            "428d204e9a400d4391064d3f759f80a6",
        );
    });

    it("round-trips Hatsu commit messages and rejects >384-byte messages", () => {
        const msg = formatHatsuCommitMessage({
            version: "1.2.3",
            line: "core",
            channel: "stable",
            tag: "v1.2.3",
            digest: "sha256:abc123",
        });
        expect(parseHatsuCommitMessage(msg)).toEqual({
            version: "1.2.3",
            line: "core",
            channel: "stable",
            tag: "v1.2.3",
            digest: "sha256:abc123",
        });
        expect(parseHatsuCommitMessage("manual deploy")).toBeNull();
        expect(() =>
            formatHatsuCommitMessage({
                version: "1.2.3",
                line: "x".repeat(400),
                channel: "stable",
                tag: "v1.2.3",
                digest: "sha256:abc",
            }),
        ).toThrow(/384-byte/);
    });
});

describe("CloudflarePagesPublisher.build", () => {
    it("copies project files into artifactsDir and computes deterministic digests", async () => {
        const root = await makeTempDir();
        const siteDir = path.join(root, "dist");
        const outDir = path.join(root, "artifacts");
        await mkdir(path.join(siteDir, "assets"), { recursive: true });
        await writeFile(path.join(siteDir, "index.html"), "<h1>hi</h1>\n");
        await writeFile(path.join(siteDir, "assets", "app.js"), "console.log(1);\n");

        const publisher = new CloudflarePagesPublisher("pages", {
            projects: [{ name: "acme-docs", dir: siteDir }],
        });
        const ref = await publisher.build(makeCtx({ artifactsDir: outDir }));
        expect(ref.files).toEqual([
            "cloudflare-pages/acme-docs/assets/app.js",
            "cloudflare-pages/acme-docs/index.html",
        ]);
        expect(ref.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(ref.resources?.["acme-docs"]?.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    });

    it("rejects symlinks escaping project.dir", async () => {
        const root = await makeTempDir();
        const siteDir = path.join(root, "dist");
        const outDir = path.join(root, "artifacts");
        const secretFile = path.join(root, "outside.txt");
        await mkdir(siteDir, { recursive: true });
        await writeFile(secretFile, "secret");
        await symlink(secretFile, path.join(siteDir, "escape.txt"));

        const publisher = new CloudflarePagesPublisher("pages", {
            projects: [{ name: "acme-docs", dir: siteDir }],
        });
        await expect(publisher.build(makeCtx({ artifactsDir: outDir }))).rejects.toThrow(
            /symlink escapes/,
        );
    });
});

describe("CloudflarePagesPublisher.snapshot & planPublish integration", () => {
    it("fails closed on truncated pagination with unresolved branches", async () => {
        const fullPage = Array.from({ length: 25 }, (_, i) => ({
            id: `dep-${i}`,
            latest_stage: { name: "deploy", status: "success" },
            deployment_trigger: {
                metadata: {
                    branch: "other",
                    commit_message: "hatsu:release version=0.9.0 digest=sha256:0",
                },
            },
        }));
        const fetchFn: FetchLike = async () =>
            cfJson(fullPage, 200, { result_info: { page: 1, per_page: 25, total_pages: 3 } });

        const publisher = new CloudflarePagesPublisher(
            "pages",
            { projects: [{ name: "acme-docs", dir: "dist" }], maxSnapshotPages: 1 },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
            },
        );

        await expect(publisher.snapshot(makeCtx(), ["1.2.0", "production"])).rejects.toThrow(
            /incomplete snapshot/,
        );
    });

    it("fails closed on unmarked deployments and plans partial multi-project recovery", async () => {
        const fetchFn: FetchLike = async (input) => {
            const url = String(input);
            if (url.includes("/projects/acme-docs/deployments")) {
                return cfJson([
                    {
                        id: "d1",
                        latest_stage: { name: "deploy", status: "success" },
                        deployment_trigger: {
                            metadata: {
                                branch: "main",
                                commit_message: "hatsu:release version=1.2.0 digest=sha256:aaa",
                            },
                        },
                    },
                    {
                        id: "d2",
                        latest_stage: { name: "deploy", status: "success" },
                        deployment_trigger: {
                            metadata: {
                                branch: "1.2.0",
                                commit_message: "hatsu:release version=1.2.0 digest=sha256:aaa",
                            },
                        },
                    },
                ]);
            }
            // acme-web has 1.1.0 on main and is absent on 1.2.0
            return cfJson([
                {
                    id: "w1",
                    latest_stage: { name: "deploy", status: "success" },
                    deployment_trigger: {
                        metadata: {
                            branch: "main",
                            commit_message: "hatsu:release version=1.1.0 digest=sha256:bbb",
                        },
                    },
                },
            ]);
        };

        const publisher = new CloudflarePagesPublisher(
            "pages",
            {
                projects: [
                    { name: "acme-docs", dir: "dist", branchMap: { production: "main" } },
                    { name: "acme-web", dir: "dist", branchMap: { production: "main" } },
                ],
            },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
            },
        );

        const states = await publisher.snapshot(makeCtx(), ["1.2.0", "production"]);
        const planned = planPublish({
            version: "1.2.0",
            channel: STABLE_CHANNEL,
            publisherId: "pages",
            states,
        });
        expect(planned.problems).toEqual([]);
        expect(planned.plan).toEqual([
            { target: "1.2.0", action: "create" },
            { target: "production", action: "move" },
        ]);
    });

    it("rejects unmarked foreign deployment via planPublish", async () => {
        const fetchFn: FetchLike = async () =>
            cfJson([
                {
                    id: "foreign",
                    latest_stage: { name: "deploy", status: "success" },
                    deployment_trigger: {
                        metadata: { branch: "main", commit_message: "manual upload" },
                    },
                },
            ]);

        const publisher = new CloudflarePagesPublisher(
            "pages",
            { projects: [{ name: "acme-docs", dir: "dist", branchMap: { production: "main" } }] },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
            },
        );

        const states = await publisher.snapshot(makeCtx(), ["1.2.0", "production"]);
        const planned = planPublish({
            version: "1.2.0",
            channel: STABLE_CHANNEL,
            publisherId: "pages",
            states,
        });
        expect(planned.problems.length).toBeGreaterThan(0);
    });
});

describe("CloudflarePagesPublisher.publish, inspect & postVerify", () => {
    it("runs Direct Upload sequence, excludes control files from manifest, and redacts token on errors", async () => {
        const root = await makeTempDir();
        const siteDir = path.join(root, "dist");
        const artifactsDir = path.join(root, "artifacts");
        await mkdir(siteDir, { recursive: true });
        await writeFile(path.join(siteDir, "index.html"), "<h1>v1.2.0</h1>\n");
        await writeFile(path.join(siteDir, "_headers"), "/*\n  X-Test: 1\n");

        const calls: string[] = [];
        let uploadedForm: FormData | undefined;
        let pollCount = 0;

        const fetchFn: FetchLike = async (input, init) => {
            const url = String(input);
            const method = init?.method ?? "GET";
            calls.push(`${method} ${new URL(url).pathname}`);

            if (url.endsWith("/deployments?per_page=25&page=1")) {
                return cfJson([]);
            }
            if (url.endsWith("/upload-token")) {
                return cfJson({ jwt: "upload-jwt-1" });
            }
            if (url.endsWith("/pages/assets/check-missing")) {
                const body = JSON.parse(String(init?.body)) as { hashes: string[] };
                return cfJson(body.hashes);
            }
            if (url.endsWith("/pages/assets/upload")) {
                return cfJson(null);
            }
            if (url.endsWith("/pages/assets/upsert-hashes")) {
                return cfJson(true);
            }
            if (method === "POST" && url.endsWith("/deployments")) {
                uploadedForm = init?.body as FormData;
                return cfJson({
                    id: "dep-123",
                    url: "https://dep-123.acme-docs.pages.dev",
                    latest_stage: { name: "deploy", status: "active" },
                });
            }
            if (url.endsWith("/deployments/dep-123")) {
                pollCount++;
                return cfJson({
                    id: "dep-123",
                    url: "https://dep-123.acme-docs.pages.dev",
                    latest_stage: { name: "deploy", status: pollCount >= 2 ? "success" : "active" },
                });
            }
            if (url === "https://dep-123.acme-docs.pages.dev") {
                return new Response("", { status: 200 });
            }
            return cfJson(null, 404);
        };

        const publisher = new CloudflarePagesPublisher(
            "pages",
            {
                projects: [{ name: "acme-docs", dir: siteDir, branchMap: { production: "main" } }],
                verifyUrl: true,
            },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
                pollIntervalMs: 1,
                pollTimeoutMs: 500,
            },
        );

        const built = await publisher.build(makeCtx({ artifactsDir }));
        await writeFile(
            path.join(artifactsDir, "hatsu.artifacts.json"),
            JSON.stringify({
                version: "1.2.0",
                line: "core",
                commitSha: "0123456789abcdef0123456789abcdef01234567",
                digest: built.digest,
                files: built.files,
            }),
        );

        // dryRun makes zero POST calls
        const dryRes = await publisher.publish(makeCtx({ artifactsDir, dryRun: true }), [
            { target: "1.2.0", action: "create" },
        ]);
        expect(dryRes).toEqual([{ target: "1.2.0", action: "create" }]);
        expect(calls).toEqual([]);

        const results = await publisher.publish(makeCtx({ artifactsDir }), [
            { target: "1.2.0", action: "create" },
        ]);
        expect(results).toHaveLength(1);
        expect(calls).toEqual([
            `GET /client/v4/accounts/${ACCOUNT_ID}/pages/projects/acme-docs/deployments`,
            `GET /client/v4/accounts/${ACCOUNT_ID}/pages/projects/acme-docs/upload-token`,
            "POST /client/v4/pages/assets/check-missing",
            "POST /client/v4/pages/assets/upload",
            "POST /client/v4/pages/assets/upsert-hashes",
            `POST /client/v4/accounts/${ACCOUNT_ID}/pages/projects/acme-docs/deployments`,
        ]);

        const manifest = JSON.parse(String(uploadedForm?.get("manifest"))) as Record<
            string,
            string
        >;
        expect(Object.keys(manifest)).toEqual(["/index.html"]);
        expect(uploadedForm?.get("_headers")).toBeInstanceOf(File);
        expect(uploadedForm?.get("commit_hash")).toBe("0123456789abcdef0123456789abcdef01234567");

        await publisher.postVerify(makeCtx({ artifactsDir }), results);
        expect(pollCount).toBe(2);
    });

    it("rejects extra unlisted files and digest mismatch before any write", async () => {
        const root = await makeTempDir();
        const siteDir = path.join(root, "dist");
        const artifactsDir = path.join(root, "artifacts");
        await mkdir(siteDir, { recursive: true });
        await writeFile(path.join(siteDir, "index.html"), "<h1>v1.2.0</h1>\n");

        let postCalls = 0;
        const fetchFn: FetchLike = async (_input, init) => {
            if (init?.method === "POST") postCalls++;
            return cfJson([
                {
                    id: "existing",
                    latest_stage: { name: "deploy", status: "success" },
                    deployment_trigger: {
                        metadata: {
                            branch: "1.2.0",
                            commit_message: "hatsu:release version=1.2.0 digest=sha256:different",
                        },
                    },
                },
            ]);
        };

        const publisher = new CloudflarePagesPublisher(
            "pages",
            { projects: [{ name: "acme-docs", dir: siteDir }] },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
            },
        );

        const built = await publisher.build(makeCtx({ artifactsDir }));
        await writeFile(
            path.join(artifactsDir, "hatsu.artifacts.json"),
            JSON.stringify({ digest: built.digest, files: built.files }),
        );

        // Digest mismatch preflight fails before any POST
        await expect(
            publisher.publish(makeCtx({ artifactsDir }), [{ target: "1.2.0", action: "create" }]),
        ).rejects.toThrow(/digest mismatch/);
        expect(postCalls).toBe(0);

        // Unlisted file rejected before any network call
        await writeFile(
            path.join(artifactsDir, "cloudflare-pages", "acme-docs", "sneaky.html"),
            "x",
        );
        await expect(
            publisher.publish(makeCtx({ artifactsDir }), [{ target: "1.2.0", action: "create" }]),
        ).rejects.toThrow(/unlisted files/);
    });

    it("enforces verifyUrl in inspect() and redacts secret tokens in errors", async () => {
        const fetchFn: FetchLike = async (input) => {
            const url = String(input);
            if (url.includes("/deployments")) {
                return cfJson([
                    {
                        id: "d1",
                        url: "https://d1.acme-docs.pages.dev",
                        latest_stage: { name: "deploy", status: "success" },
                        deployment_trigger: {
                            metadata: {
                                branch: "1.2.0",
                                commit_message: "hatsu:release version=1.2.0 digest=sha256:aaa",
                            },
                        },
                    },
                ]);
            }
            return new Response("down", { status: 503 });
        };

        const publisher = new CloudflarePagesPublisher(
            "pages",
            { projects: [{ name: "acme-docs", dir: "dist" }], verifyUrl: true },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
            },
        );

        const inspected = await publisher.inspect(makeCtx(), "1.2.0");
        expect(inspected.complete).toBe(false);
        expect(inspected.problems[0]).toContain("HTTP 503");

        const leakingFetch: FetchLike = async () => {
            throw new Error(`boom with ${SECRET_TOKEN}`);
        };
        const leakingPub = new CloudflarePagesPublisher(
            "pages",
            { projects: [{ name: "acme-docs", dir: "dist" }] },
            {
                fetch: leakingFetch,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
            },
        );
        await expect(leakingPub.snapshot(makeCtx(), ["1.2.0"])).rejects.toThrow(/\[REDACTED\]/);
        await expect(leakingPub.snapshot(makeCtx(), ["1.2.0"])).rejects.not.toThrow(SECRET_TOKEN);
    });
});

describe("CloudflarePagesPublisher.init", () => {
    it("creates project and seeds all floating branches idempotently (0 POSTs on rerun)", async () => {
        let project: { name: string; production_branch: string } | null = null;
        const deployments: Array<{
            id: string;
            latest_stage: { name: string; status: string };
            deployment_trigger: { metadata: { branch: string; commit_message: string } };
        }> = [];
        let postCount = 0;

        const fetchFn: FetchLike = async (input, init) => {
            const url = String(input);
            const method = init?.method ?? "GET";
            if (method === "POST") postCount++;

            if (method === "GET" && url.endsWith("/projects/acme-docs")) {
                return project ? cfJson(project) : cfJson(null, 404);
            }
            if (method === "POST" && url.endsWith("/projects")) {
                project = JSON.parse(String(init?.body)) as {
                    name: string;
                    production_branch: string;
                };
                return cfJson(project);
            }
            if (method === "GET" && url.includes("/deployments?")) {
                return cfJson(deployments);
            }
            if (method === "GET" && url.endsWith("/upload-token")) {
                return cfJson({ jwt: "jwt" });
            }
            if (url.endsWith("/pages/assets/check-missing")) return cfJson([]);
            if (url.endsWith("/pages/assets/upsert-hashes")) return cfJson(true);
            if (method === "POST" && url.endsWith("/deployments")) {
                const form = init?.body as FormData;
                const dep = {
                    id: `seed-${deployments.length + 1}`,
                    latest_stage: { name: "deploy", status: "success" },
                    deployment_trigger: {
                        metadata: {
                            branch: String(form.get("branch")),
                            commit_message: String(form.get("commit_message")),
                        },
                    },
                };
                deployments.unshift(dep);
                return cfJson(dep);
            }
            if (method === "GET" && /\/deployments\/seed-\d+$/.test(url)) {
                const id = url.split("/").pop();
                return cfJson(deployments.find((d) => d.id === id));
            }
            return cfJson(null, 404);
        };

        const publisher = new CloudflarePagesPublisher(
            "pages",
            { projects: [{ name: "acme-docs", dir: "dist", branchMap: { production: "main" } }] },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
                pollIntervalMs: 1,
            },
        );

        // dryRun issues zero POSTs
        const dry = await publisher.init(makeInitCtx({ dryRun: true }));
        expect(dry.problems).toEqual([]);
        expect(postCount).toBe(0);
        expect(dry.resources.every((r) => r.status === "would-create")).toBe(true);

        // First real run creates project + seeds main & next
        const first = await publisher.init(makeInitCtx());
        expect(first.problems).toEqual([]);
        expect(first.resources).toEqual([
            { resource: "acme-docs", status: "created", detail: "production_branch=main" },
            { resource: "acme-docs:main", status: "seeded", detail: "version=0.0.0" },
            { resource: "acme-docs:next", status: "seeded", detail: "version=0.0.0" },
        ]);

        // Second run is strictly idempotent (zero POSTs)
        postCount = 0;
        const second = await publisher.init(makeInitCtx());
        expect(second.problems).toEqual([]);
        expect(postCount).toBe(0);
        expect(second.resources.every((r) => r.status === "existing")).toBe(true);
    });

    it("fails closed on production_branch mismatch and unmanaged deployments unless adoptBaseline", async () => {
        const fetchFn: FetchLike = async (input) => {
            const url = String(input);
            if (url.endsWith("/projects/wrong-branch")) {
                return cfJson({ name: "wrong-branch", production_branch: "master" });
            }
            if (url.endsWith("/projects/unmanaged")) {
                return cfJson({ name: "unmanaged", production_branch: "production" });
            }
            return cfJson([
                {
                    id: "manual",
                    latest_stage: { name: "deploy", status: "success" },
                    deployment_trigger: {
                        metadata: { branch: "production", commit_message: "manual deploy" },
                    },
                },
            ]);
        };

        // Note: no branchMap, so stable target "production" resolves to branch "production"
        const publisher = new CloudflarePagesPublisher(
            "pages",
            {
                projects: [
                    { name: "wrong-branch", dir: "dist" },
                    { name: "unmanaged", dir: "dist" },
                ],
            },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
            },
        );

        const res = await publisher.init(makeInitCtx());
        expect(res.problems).toEqual(
            expect.arrayContaining([
                expect.stringContaining('has production_branch "master", expected "production"'),
                expect.stringContaining("--adopt-baseline"),
            ]),
        );
    });

    it("removes obsolete staged files when rebuilding into a reused artifactsDir", async () => {
        const tmp = await mkdtemp(path.join(os.tmpdir(), "hatsu-cf-rebuild-"));
        try {
            const siteDir = path.join(tmp, "site");
            const outDir = path.join(tmp, "out");
            await mkdir(siteDir, { recursive: true });
            await writeFile(path.join(siteDir, "index.html"), "<h1>v1</h1>");
            await writeFile(path.join(siteDir, "old.html"), "<h1>old</h1>");

            const publisher = new CloudflarePagesPublisher("pages", {
                projects: [{ name: "acme-docs", dir: path.relative(process.cwd(), siteDir) }],
            });
            await publisher.build(makeCtx({ artifactsDir: outDir }));

            await rm(path.join(siteDir, "old.html"));
            await writeFile(path.join(siteDir, "index.html"), "<h1>v2</h1>");
            const rebuilt = await publisher.build(makeCtx({ artifactsDir: outDir }));

            expect(rebuilt.files).toEqual(["cloudflare-pages/acme-docs/index.html"]);
            await expect(
                readFile(path.join(outDir, "cloudflare-pages/acme-docs/old.html"), "utf8"),
            ).rejects.toThrow();
        } finally {
            await rm(tmp, { recursive: true, force: true });
        }
    });

    it("detects same-version digest mismatch on floating targets in snapshot", async () => {
        const tmp = await mkdtemp(path.join(os.tmpdir(), "hatsu-cf-float-digest-"));
        try {
            const siteDir = path.join(tmp, "site");
            const outDir = path.join(tmp, "out");
            await mkdir(siteDir, { recursive: true });
            await writeFile(path.join(siteDir, "index.html"), "<h1>rebuilt</h1>");

            const fetchFn: FetchLike = async () =>
                cfJson([
                    {
                        id: "d1",
                        latest_stage: { name: "deploy", status: "success" },
                        deployment_trigger: {
                            metadata: {
                                branch: "main",
                                commit_message: formatHatsuCommitMessage({
                                    version: "1.2.3",
                                    line: "core",
                                    channel: "stable",
                                    tag: "v1.2.3",
                                    digest: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
                                }),
                            },
                        },
                    },
                ]);

            const publisher = new CloudflarePagesPublisher(
                "pages",
                {
                    projects: [
                        {
                            name: "acme-docs",
                            dir: path.relative(process.cwd(), siteDir),
                            branchMap: { production: "main" },
                        },
                    ],
                },
                {
                    fetch: fetchFn,
                    env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
                },
            );
            const built = await publisher.build(
                makeCtx({ artifactsDir: outDir, version: "1.2.3" }),
            );
            await writeFile(
                path.join(outDir, "hatsu.artifacts.json"),
                JSON.stringify({
                    version: "1.2.3",
                    line: "core",
                    digest: built.digest,
                    files: built.files,
                }),
            );

            await expect(
                publisher.snapshot(makeCtx({ artifactsDir: outDir, version: "1.2.3" }), [
                    "production",
                ]),
            ).rejects.toThrow(/digest mismatch on existing deployment/);
        } finally {
            await rm(tmp, { recursive: true, force: true });
        }
    });

    it("rejects stale publish plans when preflight observes a newer or unmanaged branch state", async () => {
        const tmp = await mkdtemp(path.join(os.tmpdir(), "hatsu-cf-preflight-"));
        try {
            const siteDir = path.join(tmp, "site");
            const outDir = path.join(tmp, "out");
            await mkdir(siteDir, { recursive: true });
            await writeFile(path.join(siteDir, "index.html"), "<h1>1.2.0</h1>");

            const basePublisher = new CloudflarePagesPublisher("pages", {
                projects: [
                    {
                        name: "acme-docs",
                        dir: path.relative(process.cwd(), siteDir),
                        branchMap: { production: "main" },
                    },
                ],
            });
            const built = await basePublisher.build(
                makeCtx({ artifactsDir: outDir, version: "1.2.0" }),
            );
            await writeFile(
                path.join(outDir, "hatsu.artifacts.json"),
                JSON.stringify({
                    version: "1.2.0",
                    line: "core",
                    digest: built.digest,
                    files: built.files,
                }),
            );

            const newerFetch: FetchLike = async () =>
                cfJson([
                    {
                        id: "d-newer",
                        latest_stage: { name: "deploy", status: "success" },
                        deployment_trigger: {
                            metadata: {
                                branch: "main",
                                commit_message: formatHatsuCommitMessage({
                                    version: "1.3.0",
                                    line: "core",
                                    channel: "stable",
                                    tag: "v1.3.0",
                                    digest: "sha256:1111111111111111111111111111111111111111111111111111111111111111",
                                }),
                            },
                        },
                    },
                ]);

            const publisher = new CloudflarePagesPublisher(
                "pages",
                {
                    projects: [
                        {
                            name: "acme-docs",
                            dir: path.relative(process.cwd(), siteDir),
                            branchMap: { production: "main" },
                        },
                    ],
                },
                {
                    fetch: newerFetch,
                    env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
                },
            );

            await expect(
                publisher.publish(makeCtx({ artifactsDir: outDir, version: "1.2.0" }), [
                    { target: "production", action: "move" },
                ]),
            ).rejects.toThrow(/refusing to regress to 1\.2\.0/);
        } finally {
            await rm(tmp, { recursive: true, force: true });
        }
    });

    it("resumes an in-progress adoption seed instead of creating a duplicate deployment", async () => {
        let postCount = 0;
        const fetchFn: FetchLike = async (input, init) => {
            const url = String(input);
            const method = init?.method ?? "GET";
            if (method === "POST") {
                postCount += 1;
            }
            if (url.endsWith("/projects/acme-docs")) {
                return cfJson({ name: "acme-docs", production_branch: "production" });
            }
            if (url.includes("/deployments/active-seed")) {
                return cfJson({
                    id: "active-seed",
                    latest_stage: { name: "deploy", status: "success" },
                });
            }
            return cfJson([
                {
                    id: "active-seed",
                    latest_stage: { name: "deploy", status: "active" },
                    deployment_trigger: {
                        metadata: {
                            branch: "production",
                            commit_message: formatHatsuCommitMessage({
                                version: "0.0.0",
                                line: "core",
                                channel: "init",
                                tag: "init",
                                digest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                            }),
                        },
                    },
                },
                {
                    id: "manual",
                    latest_stage: { name: "deploy", status: "success" },
                    deployment_trigger: {
                        metadata: { branch: "production", commit_message: "manual deploy" },
                    },
                },
            ]);
        };

        const publisher = new CloudflarePagesPublisher(
            "pages",
            { projects: [{ name: "acme-docs", dir: "dist" }] },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
                pollIntervalMs: 1,
                pollTimeoutMs: 500,
            },
        );

        const res = await publisher.init(
            makeInitCtx({
                config: makeConfig([STABLE_CHANNEL]),
                adoptBaseline: true,
            }),
        );
        expect(res.problems).toEqual([]);
        expect(postCount).toBe(0);
        expect(res.resources).toContainEqual({
            resource: "acme-docs:production",
            status: "existing",
            detail: "awaited in-progress seed active-seed",
        });
    });

    it("bounds hanging poll requests with pollTimeoutMs", async () => {
        let aborted = false;
        const fetchFn: FetchLike = async (input, init) => {
            const url = String(input);
            if (url.endsWith("/projects/acme-docs")) {
                return cfJson({ name: "acme-docs", production_branch: "production" });
            }
            if (url.includes("/deployments/hanging-seed")) {
                return new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener("abort", () => {
                        aborted = true;
                        reject(new Error("aborted"));
                    });
                });
            }
            return cfJson([
                {
                    id: "hanging-seed",
                    latest_stage: { name: "deploy", status: "active" },
                    deployment_trigger: {
                        metadata: {
                            branch: "production",
                            commit_message: formatHatsuCommitMessage({
                                version: "0.0.0",
                                line: "core",
                                channel: "init",
                                tag: "init",
                                digest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                            }),
                        },
                    },
                },
            ]);
        };

        const publisher = new CloudflarePagesPublisher(
            "pages",
            { projects: [{ name: "acme-docs", dir: "dist" }] },
            {
                fetch: fetchFn,
                env: { CLOUDFLARE_API_TOKEN: SECRET_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
                pollIntervalMs: 5,
                pollTimeoutMs: 30,
            },
        );

        const res = await publisher.init(makeInitCtx({ config: makeConfig([STABLE_CHANNEL]) }));
        expect(aborted).toBe(true);
        expect(res.problems[0]).toMatch(/timed out|aborted/i);
    });

    it("exposes CI-agnostic env and preflightEnv via ciRequirements()", () => {
        const defaultPub = new CloudflarePagesPublisher("pages", {
            projects: [{ name: "acme-docs", dir: "dist" }],
        });
        expect(defaultPub.ciRequirements()).toEqual({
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
            preflightEnv: ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"],
        });

        const customPub = new CloudflarePagesPublisher("pages", {
            projects: [{ name: "acme-docs", dir: "dist" }],
            credentials: {
                apiToken: { secret: "DOCS_CF_TOKEN", env: "MY_CF_TOKEN" },
                accountId: { var: "DOCS_CF_ACCOUNT_ID" },
            },
        });
        expect(customPub.ciRequirements()).toEqual({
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
            preflightEnv: ["MY_CF_TOKEN", "DOCS_CF_ACCOUNT_ID"],
        });
    });
});
