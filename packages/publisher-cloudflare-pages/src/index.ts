import { createHash } from "node:crypto";
import { cp, lstat, mkdir, readdir, readFile, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { compareSemver, publishTargets } from "@hatsu-js/core";
import {
    parseCredentialRef,
    type ArtifactRef,
    type ArtifactResource,
    type Completeness,
    type CredentialRef,
    type PublishContext,
    type PublishPlanEntry,
    type PublishResult,
    type Publisher,
    type PublisherCapabilities,
    type PublisherCiRequirements,
    type PublisherEnvRef,
    type PublisherInitContext,
    type PublisherInitResourceOutcome,
    type PublisherInitResult,
    type ResolvedCredential,
    type TargetState,
    type ValidationResult,
} from "@hatsu-js/plugin-api";
import { blake3 } from "@noble/hashes/blake3.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export type FetchLike = typeof fetch;

export interface CloudflarePagesProject {
    /** Cloudflare Pages project name. */
    readonly name: string;
    /** Path to the built static output directory relative to the repo root. */
    readonly dir: string;
    /**
     * Optional mapping from Hatsu channel target names to Cloudflare Pages branch names
     * (e.g. `{ latest: "main", production: "main" }`).
     * Unmapped targets use the target name verbatim as the branch name.
     */
    readonly branchMap?: Readonly<Record<string, string>>;
}

export type CloudflarePagesCredentialRef = CredentialRef;

export interface CloudflarePagesCredentialsOptions {
    /**
     * Cloudflare API token binding. Defaults to `{ secret: "CLOUDFLARE_API_TOKEN" }`.
     * - `"NAME"` or `{ secret: "NAME" }`: reads `process.env.NAME` and maps from `${{ secrets.NAME }}`.
     * - `{ secret: "SECRET_NAME", env: "ENV_NAME" }`: reads `process.env.ENV_NAME` and maps from `${{ secrets.SECRET_NAME }}`.
     * - `{ env: "NAME" }` or `{ var: "NAME" }`: reads `process.env.NAME` and maps from `${{ vars.NAME }}`.
     * - `{ var: "VAR_NAME", env: "ENV_NAME" }`: reads `process.env.ENV_NAME` and maps from `${{ vars.VAR_NAME }}`.
     */
    readonly apiToken?: CloudflarePagesCredentialRef;
    /**
     * Cloudflare account ID binding. Defaults to `{ secret: "CLOUDFLARE_ACCOUNT_ID" }`.
     * Supports the same secret/var/env forms as `apiToken`.
     */
    readonly accountId?: CloudflarePagesCredentialRef;
}

export type ResolvedCloudflarePagesCredential = ResolvedCredential;

export interface ResolvedCloudflarePagesCredentials {
    readonly apiToken: ResolvedCloudflarePagesCredential;
    readonly accountId: ResolvedCloudflarePagesCredential;
}

export interface CloudflarePagesPublisherOptions {
    /** One or more Cloudflare Pages projects managed by this publisher. */
    readonly projects: readonly CloudflarePagesProject[];
    /** Custom env/secret/var bindings for Cloudflare credentials. */
    readonly credentials?: CloudflarePagesCredentialsOptions;
    /** Poll the created deployment until Cloudflare reports deploy success. Defaults to true. */
    readonly postVerify?: boolean;
    /** Optional HTTP GET/HEAD check on the deployed URL during inspect/postVerify. Defaults to false. */
    readonly verifyUrl?: boolean;
    /** Maximum deployment pages to scan in snapshot/inspect (25 per page). Defaults to 10. */
    readonly maxSnapshotPages?: number;
}

export interface CloudflarePagesRuntimeOptions {
    readonly fetch?: FetchLike;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly apiBaseUrl?: string;
    readonly pollTimeoutMs?: number;
    readonly pollIntervalMs?: number;
}

const DEFAULT_API_BASE_URL = "https://api.cloudflare.com/client/v4";
const DEFAULT_MAX_SNAPSHOT_PAGES = 10;
const DEPLOYMENTS_PER_PAGE = 25;
const MAX_ASSET_SIZE_BYTES = 25 * 1024 * 1024;
const MAX_BUCKET_SIZE_BYTES = 30 * 1024 * 1024;
const MAX_BUCKET_FILE_COUNT = 1000;
const MAX_COMMIT_MESSAGE_BYTES = 384;
const DEFAULT_POLL_TIMEOUT_MS = 120_000;
const DEFAULT_POLL_INTERVAL_MS = 2_000;

const CONTROL_FILES = new Set(["_headers", "_redirects", "_routes.json"]);

const OPTION_KEYS = new Set([
    "projects",
    "credentials",
    "postVerify",
    "verifyUrl",
    "maxSnapshotPages",
]);
const PROJECT_KEYS = new Set(["name", "dir", "branchMap"]);
const CREDENTIAL_FIELDS = new Set(["apiToken", "accountId"]);

export const DEFAULT_CLOUDFLARE_API_TOKEN_ENV = "CLOUDFLARE_API_TOKEN";
export const DEFAULT_CLOUDFLARE_ACCOUNT_ID_ENV = "CLOUDFLARE_ACCOUNT_ID";

const DEFAULT_API_TOKEN: ResolvedCredential = {
    env: DEFAULT_CLOUDFLARE_API_TOKEN_ENV,
    source: "secret",
    sourceName: DEFAULT_CLOUDFLARE_API_TOKEN_ENV,
};
const DEFAULT_ACCOUNT_ID: ResolvedCredential = {
    env: DEFAULT_CLOUDFLARE_ACCOUNT_ID_ENV,
    source: "secret",
    sourceName: DEFAULT_CLOUDFLARE_ACCOUNT_ID_ENV,
};

/** Resolve runtime env var names and CI secret/var sources for a Cloudflare Pages publisher. */
export function resolveCloudflarePagesCredentials(
    options?: Pick<CloudflarePagesPublisherOptions, "credentials"> | Record<string, unknown>,
): ResolvedCloudflarePagesCredentials {
    const raw = (options as { credentials?: unknown } | undefined)?.credentials;
    const creds =
        typeof raw === "object" && raw !== null && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : {};
    const problems: string[] = [];
    const apiToken = parseCredentialRef(
        creds.apiToken,
        "credentials.apiToken",
        DEFAULT_API_TOKEN,
        problems,
    ).resolved;
    const accountId = parseCredentialRef(
        creds.accountId,
        "credentials.accountId",
        DEFAULT_ACCOUNT_ID,
        problems,
    ).resolved;
    return { apiToken, accountId };
}

const MIME_TYPES: Readonly<Record<string, string>> = {
    ".avif": "image/avif",
    ".cjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".eot": "application/vnd.ms-fontobject",
    ".gif": "image/gif",
    ".htm": "text/html; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".ico": "image/x-icon",
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
    ".ogg": "audio/ogg",
    ".otf": "font/otf",
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ttf": "font/ttf",
    ".txt": "text/plain; charset=utf-8",
    ".wasm": "application/wasm",
    ".webm": "video/webm",
    ".webmanifest": "application/manifest+json",
    ".webp": "image/webp",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".xml": "application/xml; charset=utf-8",
};

/** Validate Cloudflare Pages publisher `options` and return a standard `ValidationResult`. */
export function validateCloudflarePagesOptions(
    raw: unknown,
): ValidationResult<CloudflarePagesPublisherOptions> {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, problems: ["cloudflare-pages publisher options must be an object"] };
    }
    const obj = raw as Record<string, unknown>;
    const problems: string[] = [];

    for (const key of Object.keys(obj)) {
        if (!OPTION_KEYS.has(key)) {
            problems.push(`unknown cloudflare-pages publisher option "${key}"`);
        }
    }

    const projects = obj.projects;
    const parsedProjects: CloudflarePagesProject[] = [];
    const seenNames = new Set<string>();
    if (!Array.isArray(projects) || projects.length === 0) {
        problems.push("cloudflare-pages publisher needs a non-empty projects list");
    } else {
        for (const [index, entry] of projects.entries()) {
            if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
                problems.push(`projects[${index}] must be an object`);
                continue;
            }
            const value = entry as Record<string, unknown>;
            for (const key of Object.keys(value)) {
                if (!PROJECT_KEYS.has(key)) {
                    problems.push(`unknown option "${key}" in projects[${index}]`);
                }
            }
            const validName = typeof value.name === "string" && value.name.length > 0;
            if (!validName) {
                problems.push(`projects[${index}] needs a non-empty name`);
            } else if (seenNames.has(value.name as string)) {
                problems.push(`duplicate project name "${value.name as string}" in projects`);
            } else {
                seenNames.add(value.name as string);
            }
            const validDir = typeof value.dir === "string" && value.dir.length > 0;
            if (!validDir) {
                problems.push(`projects[${index}] needs a non-empty dir`);
            }

            let branchMap: Record<string, string> | undefined;
            if (value.branchMap !== undefined) {
                if (
                    typeof value.branchMap !== "object" ||
                    value.branchMap === null ||
                    Array.isArray(value.branchMap)
                ) {
                    problems.push(`projects[${index}].branchMap must be an object`);
                } else {
                    branchMap = {};
                    for (const [target, branch] of Object.entries(
                        value.branchMap as Record<string, unknown>,
                    )) {
                        if (typeof branch !== "string" || branch.length === 0) {
                            problems.push(
                                `projects[${index}].branchMap["${target}"] must be a non-empty string`,
                            );
                        } else {
                            branchMap[target] = branch;
                        }
                    }
                }
            }

            if (validName && validDir) {
                parsedProjects.push({
                    name: value.name as string,
                    dir: value.dir as string,
                    ...(branchMap ? { branchMap } : {}),
                });
            }
        }
    }

    let parsedCredentials: CloudflarePagesCredentialsOptions | undefined;
    if (obj.credentials !== undefined) {
        if (
            typeof obj.credentials !== "object" ||
            obj.credentials === null ||
            Array.isArray(obj.credentials)
        ) {
            problems.push("credentials must be an object");
        } else {
            const credsObj = obj.credentials as Record<string, unknown>;
            for (const key of Object.keys(credsObj)) {
                if (!CREDENTIAL_FIELDS.has(key)) {
                    problems.push(`unknown option "${key}" in credentials`);
                }
            }
            const apiToken = parseCredentialRef(
                credsObj.apiToken,
                "credentials.apiToken",
                DEFAULT_API_TOKEN,
                problems,
            );
            const accountId = parseCredentialRef(
                credsObj.accountId,
                "credentials.accountId",
                DEFAULT_ACCOUNT_ID,
                problems,
            );
            if (apiToken.resolved.env === accountId.resolved.env) {
                problems.push(
                    `credentials.apiToken and credentials.accountId cannot use the same env var "${apiToken.resolved.env}"`,
                );
            }
            parsedCredentials = {
                ...(apiToken.ref !== undefined ? { apiToken: apiToken.ref } : {}),
                ...(accountId.ref !== undefined ? { accountId: accountId.ref } : {}),
            };
        }
    }

    if (obj.postVerify !== undefined && typeof obj.postVerify !== "boolean") {
        problems.push("postVerify must be a boolean");
    }
    if (obj.verifyUrl !== undefined && typeof obj.verifyUrl !== "boolean") {
        problems.push("verifyUrl must be a boolean");
    }
    if (
        obj.maxSnapshotPages !== undefined &&
        (typeof obj.maxSnapshotPages !== "number" ||
            !Number.isInteger(obj.maxSnapshotPages) ||
            obj.maxSnapshotPages < 1)
    ) {
        problems.push("maxSnapshotPages must be a positive integer");
    }

    if (problems.length > 0) return { ok: false, problems };
    return {
        ok: true,
        problems: [],
        value: {
            projects: parsedProjects,
            ...(parsedCredentials ? { credentials: parsedCredentials } : {}),
            ...(typeof obj.postVerify === "boolean" ? { postVerify: obj.postVerify } : {}),
            ...(typeof obj.verifyUrl === "boolean" ? { verifyUrl: obj.verifyUrl } : {}),
            ...(typeof obj.maxSnapshotPages === "number"
                ? { maxSnapshotPages: obj.maxSnapshotPages }
                : {}),
        },
    };
}

export function parseCloudflarePagesOptions(
    raw: Record<string, unknown>,
): CloudflarePagesPublisherOptions {
    const result = validateCloudflarePagesOptions(raw);
    if (!result.ok || !result.value) {
        throw new Error(result.problems.join("; "));
    }
    return result.value;
}

/** Strongly-typed helper for declaring a Cloudflare Pages publisher in `hatsu.config.ts`. */
export function cloudflarePagesPublisher(spec: {
    readonly id: string;
    readonly order?: number;
    readonly groups?: string[];
    readonly build?: string[];
    readonly env?: Readonly<Record<string, PublisherEnvRef>>;
    readonly options: CloudflarePagesPublisherOptions;
}) {
    return {
        id: spec.id,
        adapter: "cloudflare-pages" as const,
        ...(spec.order !== undefined ? { order: spec.order } : {}),
        ...(spec.groups !== undefined ? { groups: spec.groups } : {}),
        ...(spec.build !== undefined ? { build: spec.build } : {}),
        ...(spec.env !== undefined ? { env: spec.env } : {}),
        options: spec.options as unknown as Record<string, unknown>,
    };
}

/** Compute Cloudflare Pages' Direct Upload BLAKE3 asset hash (32 lowercase hex chars). */
export function hashPagesAsset(relativePath: string, contents: Uint8Array): string {
    const base64Contents = Buffer.from(contents).toString("base64");
    const extension = path.posix.extname(relativePath).slice(1);
    const input = new TextEncoder().encode(base64Contents + extension);
    return bytesToHex(blake3(input)).slice(0, 32);
}

export interface HatsuCommitMetadata {
    readonly version: string;
    readonly line: string;
    readonly channel: string;
    readonly tag: string;
    readonly digest: string;
}

/** Format a single-line Hatsu release marker for Cloudflare Pages `commit_message`. */
export function formatHatsuCommitMessage(meta: HatsuCommitMetadata): string {
    const message = `hatsu:release version=${meta.version} line=${meta.line} channel=${meta.channel} tag=${meta.tag} digest=${meta.digest}`;
    const bytes = Buffer.byteLength(message, "utf8");
    if (bytes > MAX_COMMIT_MESSAGE_BYTES) {
        throw new Error(
            `commit_message exceeds Cloudflare Pages' ${MAX_COMMIT_MESSAGE_BYTES}-byte limit (${bytes} bytes)`,
        );
    }
    return message;
}

/** Parse a Hatsu release marker from a deployment's `commit_message`. */
export function parseHatsuCommitMessage(
    message: string | null | undefined,
): (Partial<HatsuCommitMetadata> & { readonly version: string }) | null {
    if (!message || !message.startsWith("hatsu:release ")) return null;
    const fields: Record<string, string> = {};
    for (const token of message.slice("hatsu:release ".length).trim().split(/\s+/)) {
        const eq = token.indexOf("=");
        if (eq <= 0) continue;
        fields[token.slice(0, eq)] = token.slice(eq + 1);
    }
    if (!fields.version) return null;
    return {
        version: fields.version,
        ...(fields.line ? { line: fields.line } : {}),
        ...(fields.channel ? { channel: fields.channel } : {}),
        ...(fields.tag ? { tag: fields.tag } : {}),
        ...(fields.digest ? { digest: fields.digest } : {}),
    };
}

function contentTypeFor(relativePath: string): string {
    const ext = path.posix.extname(relativePath).toLowerCase();
    return MIME_TYPES[ext] ?? "application/octet-stream";
}

function toPosixPath(filePath: string): string {
    return filePath.split(path.sep).join("/");
}

function redact(text: string, secret: string): string {
    if (!secret) return text;
    return text.split(secret).join("[REDACTED]");
}

function computeFilesDigest(
    entries: ReadonlyArray<{ readonly path: string; readonly bytes: Uint8Array }>,
): string {
    const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const hash = createHash("sha256");
    for (const entry of sorted) {
        hash.update(entry.path);
        hash.update("\0");
        hash.update(entry.bytes);
        hash.update("\0");
    }
    return `sha256:${hash.digest("hex")}`;
}

interface CfApiEnvelope<T> {
    readonly success: boolean;
    readonly errors?: ReadonlyArray<{ readonly code?: number; readonly message?: string }>;
    readonly result: T;
    readonly result_info?: {
        readonly page?: number;
        readonly per_page?: number;
        readonly total_pages?: number;
        readonly total_count?: number;
    };
}

interface CfProject {
    readonly name: string;
    readonly production_branch?: string;
    readonly subdomain?: string;
}

interface CfDeployment {
    readonly id: string;
    readonly url?: string;
    readonly aliases?: readonly string[];
    readonly environment?: string;
    readonly latest_stage?: {
        readonly name?: string;
        readonly status?: string;
    };
    readonly deployment_trigger?: {
        readonly metadata?: {
            readonly branch?: string;
            readonly commit_hash?: string;
            readonly commit_message?: string;
        };
    };
}

interface BranchObservation {
    readonly exists: boolean;
    readonly version?: string;
    readonly digest?: string;
    readonly url?: string;
    readonly deploymentId?: string;
}

interface ProjectArtifacts {
    readonly digest: string;
    readonly files: ReadonlyArray<{
        readonly relativePath: string;
        readonly bytes: Uint8Array;
    }>;
}

interface ManifestData {
    readonly commitSha?: string;
    readonly files: readonly string[];
}

async function readArtifactsManifest(artifactsDir: string): Promise<ManifestData | null> {
    try {
        const raw = JSON.parse(
            await readFile(path.join(artifactsDir, "hatsu.artifacts.json"), "utf8"),
        ) as { readonly commitSha?: unknown; readonly files?: unknown };
        if (!Array.isArray(raw.files)) return null;
        return {
            commitSha:
                typeof raw.commitSha === "string" && raw.commitSha.length > 0
                    ? raw.commitSha
                    : undefined,
            files: raw.files.filter((entry): entry is string => typeof entry === "string"),
        };
    } catch {
        return null;
    }
}

async function walkDirectoryRelative(root: string, current = root): Promise<string[]> {
    const entries = await readdir(current, { withFileTypes: true });
    const found: string[] = [];
    for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
            found.push(...(await walkDirectoryRelative(root, full)));
        } else if (entry.isFile() || entry.isSymbolicLink()) {
            found.push(toPosixPath(path.relative(root, full)));
        }
    }
    return found.sort();
}

async function walkSafeBuildDirectory(
    sourceRoot: string,
    rootReal: string,
    current = sourceRoot,
): Promise<string[]> {
    const entries = await readdir(current);
    const found: string[] = [];
    for (const name of entries) {
        const full = path.join(current, name);
        const rel = toPosixPath(path.relative(sourceRoot, full));
        const stat = await lstat(full);
        if (stat.isSymbolicLink()) {
            let targetReal: string;
            try {
                targetReal = await realpath(full);
            } catch {
                throw new Error(`broken symlink in build output: ${rel}`);
            }
            if (targetReal !== rootReal && !targetReal.startsWith(`${rootReal}${path.sep}`)) {
                throw new Error(`symlink escapes project directory: ${rel}`);
            }
            const targetStat = await lstat(targetReal);
            if (targetStat.isDirectory()) {
                throw new Error(`directory symlink is not supported in build output: ${rel}`);
            }
            if (targetStat.size > MAX_ASSET_SIZE_BYTES) {
                throw new Error(
                    `file ${rel} exceeds Cloudflare Pages' 25 MiB limit (${targetStat.size} bytes)`,
                );
            }
            found.push(rel);
        } else if (stat.isDirectory()) {
            found.push(...(await walkSafeBuildDirectory(sourceRoot, rootReal, full)));
        } else if (stat.isFile()) {
            if (stat.size > MAX_ASSET_SIZE_BYTES) {
                throw new Error(
                    `file ${rel} exceeds Cloudflare Pages' 25 MiB limit (${stat.size} bytes)`,
                );
            }
            found.push(rel);
        }
    }
    return found.sort();
}

function isDeploySuccess(deployment: CfDeployment): boolean {
    return (
        deployment.latest_stage?.name === "deploy" && deployment.latest_stage?.status === "success"
    );
}

function isDeployTerminalFailure(deployment: CfDeployment): boolean {
    const status = deployment.latest_stage?.status;
    return status === "failure" || status === "canceled";
}

function isDeployInProgress(deployment: CfDeployment): boolean {
    const status = deployment.latest_stage?.status;
    return (
        status === "active" ||
        status === "idle" ||
        (status !== undefined &&
            !isDeploySuccess(deployment) &&
            !isDeployTerminalFailure(deployment))
    );
}

function isStaticTarget(target: string): boolean {
    return !target.includes("{{");
}

export class CloudflarePagesPublisher implements Publisher {
    readonly id: string;
    readonly validateOptions = validateCloudflarePagesOptions;
    readonly capabilities: PublisherCapabilities;

    private readonly options: CloudflarePagesPublisherOptions;
    private readonly fetchFn: FetchLike;
    private readonly env: Readonly<Record<string, string | undefined>>;
    private readonly apiBaseUrl: string;
    private readonly maxSnapshotPages: number;
    private readonly pollTimeoutMs: number;
    private readonly pollIntervalMs: number;
    private readonly lastPublishedDeployments = new Map<
        string,
        Array<{ readonly project: string; readonly deploymentId: string; readonly url?: string }>
    >();

    constructor(
        id: string,
        options: CloudflarePagesPublisherOptions,
        runtime: CloudflarePagesRuntimeOptions = {},
    ) {
        this.id = id;
        this.options = options;
        this.fetchFn = runtime.fetch ?? globalThis.fetch;
        this.env = runtime.env ?? process.env;
        this.apiBaseUrl = (runtime.apiBaseUrl ?? DEFAULT_API_BASE_URL).replace(/\/+$/, "");
        this.maxSnapshotPages = options.maxSnapshotPages ?? DEFAULT_MAX_SNAPSHOT_PAGES;
        this.pollTimeoutMs = runtime.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
        this.pollIntervalMs = runtime.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
        this.capabilities = {
            build: true,
            stage: false,
            attest: false,
            smoke: false,
            inspect: true,
            postVerify: options.postVerify ?? true,
            init: true,
        };
    }

    ciRequirements(): PublisherCiRequirements {
        const resolved = resolveCloudflarePagesCredentials(this.options);
        return {
            env: [
                {
                    env: resolved.apiToken.env,
                    source: { kind: resolved.apiToken.source, name: resolved.apiToken.sourceName },
                    scope: "step",
                },
                {
                    env: resolved.accountId.env,
                    source: {
                        kind: resolved.accountId.source,
                        name: resolved.accountId.sourceName,
                    },
                    scope: "step",
                },
            ],
            preflightEnv: [resolved.apiToken.env, resolved.accountId.env],
        };
    }

    private credentials(): { readonly apiToken: string; readonly accountId: string } {
        const resolved = resolveCloudflarePagesCredentials(this.options);
        const apiToken = this.env[resolved.apiToken.env]?.trim() ?? "";
        const accountId = this.env[resolved.accountId.env]?.trim() ?? "";
        if (!apiToken) {
            throw new Error(`${resolved.apiToken.env} environment variable is required`);
        }
        if (!accountId) {
            throw new Error(`${resolved.accountId.env} environment variable is required`);
        }
        return { apiToken, accountId };
    }

    private resolveBranch(project: CloudflarePagesProject, target: string): string {
        return project.branchMap?.[target] ?? target;
    }

    private async cfRequest<T>(
        endpoint: string,
        init: RequestInit = {},
        bearerToken?: string,
        timeoutMs?: number,
    ): Promise<{ readonly status: number; readonly body: CfApiEnvelope<T> }> {
        const { apiToken } = this.credentials();
        const token = bearerToken ?? apiToken;
        const headers = new Headers(init.headers);
        headers.set("Authorization", `Bearer ${token}`);

        const controller = timeoutMs !== undefined ? new AbortController() : undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise =
            timeoutMs !== undefined
                ? new Promise<never>((_, reject) => {
                      timer = setTimeout(
                          () => {
                              controller?.abort();
                              reject(
                                  new Error(
                                      `Cloudflare Pages API request timed out for ${endpoint}`,
                                  ),
                              );
                          },
                          Math.max(0, timeoutMs),
                      );
                  })
                : undefined;

        const run = async (): Promise<{
            readonly status: number;
            readonly body: CfApiEnvelope<T>;
        }> => {
            let response: Response;
            try {
                response = await this.fetchFn(`${this.apiBaseUrl}${endpoint}`, {
                    ...init,
                    headers,
                    ...(controller ? { signal: controller.signal } : {}),
                });
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                throw new Error(
                    `Cloudflare Pages API request failed: ${redact(redact(msg, apiToken), token)}`,
                );
            }

            let body: CfApiEnvelope<T>;
            try {
                body = (await response.json()) as CfApiEnvelope<T>;
            } catch (error) {
                if (controller?.signal.aborted) {
                    throw new Error(`Cloudflare Pages API request timed out for ${endpoint}`);
                }
                const msg = error instanceof Error ? error.message : String(error);
                throw new Error(
                    `Cloudflare Pages API returned non-JSON response (${response.status}) for ${endpoint}: ${redact(redact(msg, apiToken), token)}`,
                );
            }

            return { status: response.status, body };
        };

        try {
            return timeoutPromise ? await Promise.race([run(), timeoutPromise]) : await run();
        } finally {
            if (timer !== undefined) clearTimeout(timer);
        }
    }

    private formatApiError(
        action: string,
        status: number,
        body: CfApiEnvelope<unknown>,
        apiToken: string,
    ): Error {
        const detail =
            body.errors && body.errors.length > 0
                ? body.errors
                      .map((entry) => entry.message ?? `code ${String(entry.code ?? "unknown")}`)
                      .join("; ")
                : `HTTP ${status}`;
        return new Error(`${action} failed (${status}): ${redact(detail, apiToken)}`);
    }

    private async fetchUploadToken(projectName: string): Promise<string> {
        const { accountId, apiToken } = this.credentials();
        const res = await this.cfRequest<{ readonly jwt: string }>(
            `/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(projectName)}/upload-token`,
        );
        if (res.status < 200 || res.status >= 300 || !res.body.success || !res.body.result?.jwt) {
            throw this.formatApiError(
                `fetch upload-token for ${projectName}`,
                res.status,
                res.body,
                apiToken,
            );
        }
        return res.body.result.jwt;
    }

    private async queryBranches(
        project: CloudflarePagesProject,
        branches: ReadonlySet<string>,
    ): Promise<Map<string, BranchObservation>> {
        const { accountId, apiToken } = this.credentials();
        const found = new Map<string, BranchObservation>();
        if (branches.size === 0) return found;

        let lastPageCount = 0;
        let totalPages: number | undefined;

        for (let page = 1; page <= this.maxSnapshotPages; page++) {
            const res = await this.cfRequest<readonly CfDeployment[]>(
                `/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(project.name)}/deployments?per_page=${DEPLOYMENTS_PER_PAGE}&page=${page}`,
            );
            if (res.status < 200 || res.status >= 300 || !res.body.success) {
                throw this.formatApiError(
                    `list deployments for ${project.name}`,
                    res.status,
                    res.body,
                    apiToken,
                );
            }

            const items = Array.isArray(res.body.result) ? res.body.result : [];
            lastPageCount = items.length;
            if (typeof res.body.result_info?.total_pages === "number") {
                totalPages = res.body.result_info.total_pages;
            }

            for (const deployment of items) {
                if (!isDeploySuccess(deployment)) continue;
                const branch = deployment.deployment_trigger?.metadata?.branch;
                if (!branch || !branches.has(branch) || found.has(branch)) continue;
                const parsed = parseHatsuCommitMessage(
                    deployment.deployment_trigger?.metadata?.commit_message,
                );
                found.set(branch, {
                    exists: true,
                    ...(parsed?.version ? { version: parsed.version } : {}),
                    ...(parsed?.digest ? { digest: parsed.digest } : {}),
                    ...(deployment.url ? { url: deployment.url } : {}),
                    deploymentId: deployment.id,
                });
            }

            if (found.size === branches.size) return found;
            if (totalPages !== undefined && page >= totalPages) return found;
            if (items.length < DEPLOYMENTS_PER_PAGE) return found;
        }

        const hasMorePages =
            (totalPages !== undefined && totalPages > this.maxSnapshotPages) ||
            (totalPages === undefined && lastPageCount >= DEPLOYMENTS_PER_PAGE);
        if (hasMorePages && found.size < branches.size) {
            const unresolved = [...branches].filter((b) => !found.has(b));
            throw new Error(
                `incomplete snapshot for ${project.name}: reached maxSnapshotPages (${this.maxSnapshotPages}) with unresolved branches (${unresolved.join(", ")})`,
            );
        }

        return found;
    }

    private async loadVerifiedProjectArtifacts(artifactsDir: string): Promise<{
        readonly commitSha?: string;
        readonly byProject: ReadonlyMap<string, ProjectArtifacts>;
    }> {
        const manifest = await readArtifactsManifest(artifactsDir);
        if (!manifest) {
            throw new Error(
                `artifact manifest hatsu.artifacts.json is missing or invalid in ${artifactsDir}`,
            );
        }

        const byProject = new Map<string, ProjectArtifacts>();
        for (const project of this.options.projects) {
            const prefix = `cloudflare-pages/${project.name}/`;
            const manifestRelFiles = manifest.files
                .map((file) => toPosixPath(file))
                .filter((file) => file.startsWith(prefix))
                .map((file) => file.slice(prefix.length))
                .sort();

            if (manifestRelFiles.length === 0) {
                throw new Error(
                    `artifact manifest has no files under ${prefix} for project ${project.name}`,
                );
            }

            const projectDir = path.join(artifactsDir, "cloudflare-pages", project.name);
            const diskFiles = await walkDirectoryRelative(projectDir);
            const manifestSet = new Set(manifestRelFiles);
            const extraFiles = diskFiles.filter((file) => !manifestSet.has(file));
            if (extraFiles.length > 0) {
                throw new Error(
                    `unlisted files found in ${projectDir} for project ${project.name}: ${extraFiles.join(", ")}`,
                );
            }

            const loaded: Array<{ readonly relativePath: string; readonly bytes: Uint8Array }> = [];
            for (const rel of manifestRelFiles) {
                const bytes = await readFile(path.join(projectDir, rel));
                loaded.push({ relativePath: rel, bytes });
            }
            const digest = computeFilesDigest(
                loaded.map((entry) => ({ path: entry.relativePath, bytes: entry.bytes })),
            );
            byProject.set(project.name, { digest, files: loaded });
        }

        return { commitSha: manifest.commitSha, byProject };
    }

    private async tryLoadExpectedDigests(
        artifactsDir: string | undefined,
    ): Promise<ReadonlyMap<string, string>> {
        if (!artifactsDir) return new Map();
        const manifest = await readArtifactsManifest(artifactsDir);
        if (!manifest) return new Map();
        const digests = new Map<string, string>();
        for (const project of this.options.projects) {
            const prefix = `cloudflare-pages/${project.name}/`;
            const relFiles = manifest.files
                .map((file) => toPosixPath(file))
                .filter((file) => file.startsWith(prefix))
                .map((file) => file.slice(prefix.length))
                .sort();
            if (relFiles.length === 0) continue;
            const projectDir = path.join(artifactsDir, "cloudflare-pages", project.name);
            const entries: Array<{ readonly path: string; readonly bytes: Uint8Array }> = [];
            for (const rel of relFiles) {
                const bytes = await readFile(path.join(projectDir, rel));
                entries.push({ path: rel, bytes });
            }
            digests.set(project.name, computeFilesDigest(entries));
        }
        return digests;
    }

    private async directUploadDeploy(params: {
        readonly projectName: string;
        readonly branch: string;
        readonly commitMessage: string;
        readonly commitHash?: string;
        readonly files: ReadonlyArray<{
            readonly relativePath: string;
            readonly bytes: Uint8Array;
        }>;
    }): Promise<CfDeployment> {
        const { accountId, apiToken } = this.credentials();
        let jwt = await this.fetchUploadToken(params.projectName);

        const controlFiles = new Map<string, Uint8Array>();
        const assets: Array<{
            readonly relativePath: string;
            readonly bytes: Uint8Array;
            readonly hash: string;
            readonly contentType: string;
            readonly base64: string;
        }> = [];

        for (const file of params.files) {
            if (CONTROL_FILES.has(file.relativePath)) {
                controlFiles.set(file.relativePath, file.bytes);
                continue;
            }
            assets.push({
                relativePath: file.relativePath,
                bytes: file.bytes,
                hash: hashPagesAsset(file.relativePath, file.bytes),
                contentType: contentTypeFor(file.relativePath),
                base64: Buffer.from(file.bytes).toString("base64"),
            });
        }

        const allHashes = [...new Set(assets.map((asset) => asset.hash))];

        const callWithJwtRefresh = async <T>(
            endpoint: string,
            body: unknown,
            action: string,
        ): Promise<T> => {
            let res = await this.cfRequest<T>(
                endpoint,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body),
                },
                jwt,
            );
            if (res.status === 401) {
                jwt = await this.fetchUploadToken(params.projectName);
                res = await this.cfRequest<T>(
                    endpoint,
                    {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(body),
                    },
                    jwt,
                );
            }
            if (res.status < 200 || res.status >= 300 || !res.body.success) {
                throw this.formatApiError(action, res.status, res.body, apiToken);
            }
            return res.body.result;
        };

        if (allHashes.length > 0) {
            const missingHashes = await callWithJwtRefresh<readonly string[]>(
                "/pages/assets/check-missing",
                { hashes: allHashes },
                `check-missing for ${params.projectName}`,
            );
            const missingSet = new Set(missingHashes);
            const uniqueToUpload = new Map<string, (typeof assets)[number]>();
            for (const asset of assets) {
                if (missingSet.has(asset.hash) && !uniqueToUpload.has(asset.hash)) {
                    uniqueToUpload.set(asset.hash, asset);
                }
            }

            // Pack missing assets into batches within Cloudflare's payload and count limits.
            let batch: Array<{
                readonly key: string;
                readonly value: string;
                readonly metadata: { readonly contentType: string };
                readonly base64: true;
            }> = [];
            let batchBytes = 0;

            const flushBatch = async () => {
                if (batch.length === 0) return;
                await callWithJwtRefresh<unknown>(
                    "/pages/assets/upload",
                    batch,
                    `upload assets for ${params.projectName}`,
                );
                batch = [];
                batchBytes = 0;
            };

            for (const asset of uniqueToUpload.values()) {
                const encodedBytes = Buffer.byteLength(asset.base64, "utf8");
                if (
                    batch.length > 0 &&
                    (batch.length >= MAX_BUCKET_FILE_COUNT ||
                        batchBytes + encodedBytes > MAX_BUCKET_SIZE_BYTES)
                ) {
                    await flushBatch();
                }
                batch.push({
                    key: asset.hash,
                    value: asset.base64,
                    metadata: { contentType: asset.contentType },
                    base64: true,
                });
                batchBytes += encodedBytes;
            }
            await flushBatch();

            await callWithJwtRefresh<unknown>(
                "/pages/assets/upsert-hashes",
                { hashes: allHashes },
                `upsert-hashes for ${params.projectName}`,
            );
        }

        const manifest = Object.fromEntries(
            assets.map((asset) => [`/${asset.relativePath}`, asset.hash]),
        );
        const formData = new FormData();
        formData.append("manifest", JSON.stringify(manifest));
        formData.append("branch", params.branch);
        formData.append("commit_message", params.commitMessage);
        if (params.commitHash) {
            formData.append("commit_hash", params.commitHash);
        }
        formData.append("commit_dirty", "false");
        for (const [name, bytes] of controlFiles.entries()) {
            formData.append(name, new File([new Uint8Array(bytes)], name));
        }

        const deployRes = await this.cfRequest<CfDeployment>(
            `/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(params.projectName)}/deployments`,
            {
                method: "POST",
                body: formData,
            },
        );
        if (deployRes.status < 200 || deployRes.status >= 300 || !deployRes.body.success) {
            throw this.formatApiError(
                `create deployment for ${params.projectName}`,
                deployRes.status,
                deployRes.body,
                apiToken,
            );
        }
        return deployRes.body.result;
    }

    private async pollDeploymentSuccess(
        projectName: string,
        deploymentId: string,
    ): Promise<CfDeployment> {
        const { accountId, apiToken } = this.credentials();
        const deadline = Date.now() + this.pollTimeoutMs;

        while (true) {
            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) {
                throw new Error(
                    `timed out waiting for deployment ${deploymentId} of ${projectName} to reach deploy/success`,
                );
            }
            const res = await this.cfRequest<CfDeployment>(
                `/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(projectName)}/deployments/${encodeURIComponent(deploymentId)}`,
                {},
                undefined,
                remainingMs,
            );
            if (res.status < 200 || res.status >= 300 || !res.body.success) {
                throw this.formatApiError(
                    `get deployment ${deploymentId} for ${projectName}`,
                    res.status,
                    res.body,
                    apiToken,
                );
            }
            const deployment = res.body.result;
            if (isDeploySuccess(deployment)) return deployment;
            if (isDeployTerminalFailure(deployment)) {
                throw new Error(
                    `deployment ${deploymentId} for ${projectName} ended with status "${deployment.latest_stage?.status}"`,
                );
            }
            const sleepMs = Math.min(this.pollIntervalMs, deadline - Date.now());
            if (sleepMs <= 0) {
                throw new Error(
                    `timed out waiting for deployment ${deploymentId} of ${projectName} to reach deploy/success`,
                );
            }
            await new Promise((resolve) => setTimeout(resolve, sleepMs));
        }
    }

    private async checkDeploymentUrl(url: string): Promise<string | null> {
        const { apiToken } = this.credentials();
        try {
            let res = await this.fetchFn(url, { method: "HEAD" });
            if (res.status === 405 || res.status === 501) {
                res = await this.fetchFn(url, { method: "GET" });
            }
            if (res.status < 200 || res.status >= 400) {
                return `deployment URL ${url} returned HTTP ${res.status}`;
            }
            return null;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            return `deployment URL ${url} check failed: ${redact(msg, apiToken)}`;
        }
    }

    async build(ctx: PublishContext): Promise<ArtifactRef> {
        if (!ctx.artifactsDir) {
            throw new Error("cloudflare-pages build requires ctx.artifactsDir");
        }

        const allFiles: string[] = [];
        const resources: Record<string, ArtifactResource> = {};
        const combinedEntries: Array<{ readonly path: string; readonly bytes: Uint8Array }> = [];

        for (const project of this.options.projects) {
            const sourceRoot = path.resolve(process.cwd(), project.dir);
            let rootStat;
            try {
                rootStat = await lstat(sourceRoot);
            } catch {
                throw new Error(`project ${project.name} directory does not exist: ${project.dir}`);
            }
            if (!rootStat.isDirectory()) {
                throw new Error(`project ${project.name} dir is not a directory: ${project.dir}`);
            }
            const rootReal = await realpath(sourceRoot);
            const relFiles = await walkSafeBuildDirectory(sourceRoot, rootReal);
            if (relFiles.length === 0) {
                throw new Error(`project ${project.name} directory is empty: ${project.dir}`);
            }

            const destRoot = path.join(ctx.artifactsDir, "cloudflare-pages", project.name);
            await rm(destRoot, { recursive: true, force: true });
            await mkdir(destRoot, { recursive: true });

            const projectEntries: Array<{ readonly path: string; readonly bytes: Uint8Array }> = [];
            const projectArtifactFiles: string[] = [];

            for (const rel of relFiles) {
                const srcFile = path.join(sourceRoot, rel);
                const destFile = path.join(destRoot, rel);
                await mkdir(path.dirname(destFile), { recursive: true });
                await cp(srcFile, destFile, { dereference: true });
                const bytes = await readFile(destFile);
                const artifactRel = `cloudflare-pages/${project.name}/${rel}`;
                projectEntries.push({ path: rel, bytes });
                combinedEntries.push({ path: artifactRel, bytes });
                projectArtifactFiles.push(artifactRel);
                allFiles.push(artifactRel);
            }

            resources[project.name] = {
                digest: computeFilesDigest(projectEntries),
                files: projectArtifactFiles,
            };
        }

        return {
            digest: computeFilesDigest(combinedEntries),
            files: allFiles.sort(),
            resources,
        };
    }

    async snapshot(
        ctx: PublishContext,
        targets: readonly string[],
    ): Promise<Record<string, TargetState>> {
        const expectedDigests = await this.tryLoadExpectedDigests(ctx.artifactsDir);
        const perProject = new Map<string, Map<string, BranchObservation>>();

        for (const project of this.options.projects) {
            const branches = new Set(targets.map((target) => this.resolveBranch(project, target)));
            perProject.set(project.name, await this.queryBranches(project, branches));
        }

        const states: Record<string, TargetState> = {};
        const multiProject = this.options.projects.length > 1;

        for (const target of targets) {
            const observations = this.options.projects.map((project) => {
                const branch = this.resolveBranch(project, target);
                const obs = perProject.get(project.name)?.get(branch);
                return { project, obs };
            });

            const existing = observations.filter(
                (entry): entry is { project: CloudflarePagesProject; obs: BranchObservation } =>
                    Boolean(entry.obs?.exists),
            );

            if (existing.length === 0) {
                states[target] = { exists: false };
                continue;
            }

            // Fail closed if any project has an existing deployment without a Hatsu version marker.
            const hasUnmarked = existing.some((entry) => !entry.obs.version);
            if (hasUnmarked) {
                if (!multiProject) {
                    states[target] = { exists: true };
                } else {
                    const resources: Record<string, { version?: string; digest?: string }> = {};
                    for (const entry of existing) {
                        resources[entry.project.name] = {
                            ...(entry.obs.version ? { version: entry.obs.version } : {}),
                            ...(entry.obs.digest ? { digest: entry.obs.digest } : {}),
                        };
                    }
                    states[target] = { exists: true, resources };
                }
                continue;
            }

            const resources: Record<string, { version?: string; digest?: string }> = {};
            for (const entry of existing) {
                resources[entry.project.name] = {
                    version: entry.obs.version,
                    ...(entry.obs.digest ? { digest: entry.obs.digest } : {}),
                };
            }

            for (const entry of existing) {
                if (entry.obs.version === ctx.version) {
                    const expected = expectedDigests.get(entry.project.name);
                    if (expected && entry.obs.digest !== expected) {
                        throw new Error(
                            `digest mismatch on existing deployment for ${entry.project.name} (${target}) at ${ctx.version}: remote=${entry.obs.digest ?? "missing"}, local=${expected}`,
                        );
                    }
                }
            }

            const nonCurrent = existing
                .map((entry) => entry.obs.version!)
                .filter((version) => version !== ctx.version);

            if (nonCurrent.length === 0) {
                if (existing.length === this.options.projects.length) {
                    states[target] = {
                        exists: true,
                        version: ctx.version,
                        ...(multiProject ? { resources } : {}),
                    };
                } else {
                    states[target] = {
                        exists: false,
                        ...(multiProject ? { resources } : {}),
                    };
                }
            } else {
                states[target] = {
                    exists: true,
                    version: nonCurrent[0]!,
                    ...(multiProject ? { resources } : {}),
                };
            }
        }

        return states;
    }

    async publish(
        ctx: PublishContext,
        plan: readonly PublishPlanEntry[],
    ): Promise<PublishResult[]> {
        if (ctx.dryRun) {
            return plan.map((entry) => ({ target: entry.target, action: entry.action }));
        }

        if (!ctx.artifactsDir) {
            throw new Error("cloudflare-pages publish requires ctx.artifactsDir");
        }

        const { commitSha, byProject } = await this.loadVerifiedProjectArtifacts(ctx.artifactsDir);
        const nonSkipEntries = plan.filter((entry) => entry.action !== "skip");

        // Preflight: inspect current state for all planned targets before any write.
        const currentByProject = new Map<string, Map<string, BranchObservation>>();
        if (nonSkipEntries.length > 0) {
            for (const project of this.options.projects) {
                const branches = new Set(
                    nonSkipEntries.map((entry) => this.resolveBranch(project, entry.target)),
                );
                const observations = await this.queryBranches(project, branches);
                currentByProject.set(project.name, observations);

                const expectedDigest = byProject.get(project.name)!.digest;
                for (const entry of nonSkipEntries) {
                    const branch = this.resolveBranch(project, entry.target);
                    const obs = observations.get(branch);
                    if (!obs?.exists) continue;
                    if (!obs.version) {
                        throw new Error(
                            `unmanaged deployment exists on ${project.name} (${branch}); cannot apply ${entry.action} plan for ${ctx.version}`,
                        );
                    }
                    if (obs.version === ctx.version) {
                        if (obs.digest !== expectedDigest) {
                            throw new Error(
                                `digest mismatch on existing deployment for ${project.name} (${branch}) at ${ctx.version}: remote=${obs.digest ?? "missing"}, local=${expectedDigest}`,
                            );
                        }
                        continue;
                    }
                    if (entry.target === ctx.version) {
                        throw new Error(
                            `exact target ${project.name} (${branch}) already points to ${obs.version}, cannot overwrite with ${ctx.version}`,
                        );
                    }
                    if (entry.action === "create") {
                        throw new Error(
                            `target ${project.name} (${branch}) changed to ${obs.version} since snapshot; stale create plan for ${ctx.version}`,
                        );
                    }
                    if (compareSemver(obs.version, ctx.version) > 0) {
                        throw new Error(
                            `target ${project.name} (${branch}) is already at newer version ${obs.version}; refusing to regress to ${ctx.version}`,
                        );
                    }
                }
            }
        }

        this.lastPublishedDeployments.clear();
        const results: PublishResult[] = [];

        for (const entry of plan) {
            if (entry.action === "skip") {
                results.push({ target: entry.target, action: "skip" });
                continue;
            }

            const resources: Record<string, { digest?: string }> = {};
            const deployed: Array<{
                readonly project: string;
                readonly deploymentId: string;
                readonly url?: string;
            }> = [];

            for (const project of this.options.projects) {
                const projectArtifacts = byProject.get(project.name)!;
                const branch = this.resolveBranch(project, entry.target);
                const existing = currentByProject.get(project.name)?.get(branch);

                if (
                    existing?.exists &&
                    existing.version === ctx.version &&
                    existing.digest === projectArtifacts.digest
                ) {
                    resources[project.name] = { digest: projectArtifacts.digest };
                    continue;
                }

                const commitMessage = formatHatsuCommitMessage({
                    version: ctx.version,
                    line: ctx.line,
                    channel: ctx.channel.name,
                    tag: ctx.tag,
                    digest: projectArtifacts.digest,
                });

                const deployment = await this.directUploadDeploy({
                    projectName: project.name,
                    branch,
                    commitMessage,
                    commitHash: commitSha,
                    files: projectArtifacts.files,
                });

                resources[project.name] = { digest: projectArtifacts.digest };
                deployed.push({
                    project: project.name,
                    deploymentId: deployment.id,
                    ...(deployment.url ? { url: deployment.url } : {}),
                });
            }

            this.lastPublishedDeployments.set(entry.target, deployed);
            const firstDigest =
                this.options.projects.length === 1
                    ? byProject.get(this.options.projects[0]!.name)?.digest
                    : undefined;

            results.push({
                target: entry.target,
                action: entry.action,
                ...(firstDigest ? { digest: firstDigest } : {}),
                ...(this.options.projects.length > 1 ? { resources } : {}),
            });
        }

        return results;
    }

    async inspect(ctx: PublishContext, version: string): Promise<Completeness> {
        const targets = publishTargets(version, ctx.channel, this.id);
        const spec = ctx.channel.targets[this.id];
        const hasExact = spec?.exact !== false;
        const problems: string[] = [];

        for (const project of this.options.projects) {
            const branches = new Set(targets.map((target) => this.resolveBranch(project, target)));
            const observations = await this.queryBranches(project, branches);

            if (hasExact) {
                const exactBranch = this.resolveBranch(project, version);
                const obs = observations.get(exactBranch);
                if (!obs?.exists || obs.version !== version) {
                    problems.push(`${project.name} is missing deployment for ${version}`);
                } else if (this.options.verifyUrl && obs.url) {
                    const urlProblem = await this.checkDeploymentUrl(obs.url);
                    if (urlProblem) problems.push(`${project.name}: ${urlProblem}`);
                }
            } else {
                const matching = targets
                    .map((target) => observations.get(this.resolveBranch(project, target)))
                    .filter((obs): obs is BranchObservation =>
                        Boolean(
                            obs?.exists && obs.version && compareSemver(obs.version, version) >= 0,
                        ),
                    );
                if (matching.length === 0) {
                    problems.push(`${project.name} is missing deployment for ${version}`);
                } else if (this.options.verifyUrl) {
                    for (const obs of matching) {
                        if (!obs.url) continue;
                        const urlProblem = await this.checkDeploymentUrl(obs.url);
                        if (urlProblem) problems.push(`${project.name}: ${urlProblem}`);
                    }
                }
            }
        }

        return { complete: problems.length === 0, problems };
    }

    async postVerify(_ctx: PublishContext, results: readonly PublishResult[]): Promise<void> {
        for (const result of results) {
            if (result.action === "skip") continue;
            const deployed = this.lastPublishedDeployments.get(result.target) ?? [];
            for (const entry of deployed) {
                const finalDeployment = await this.pollDeploymentSuccess(
                    entry.project,
                    entry.deploymentId,
                );
                if (this.options.verifyUrl) {
                    const url = finalDeployment.url ?? entry.url;
                    if (!url) {
                        throw new Error(
                            `deployment ${entry.deploymentId} for ${entry.project} has no URL to verify`,
                        );
                    }
                    const problem = await this.checkDeploymentUrl(url);
                    if (problem) throw new Error(`${entry.project}: ${problem}`);
                }
            }
        }
    }

    private resolveProductionBranch(
        ctx: PublisherInitContext,
        project: CloudflarePagesProject,
    ): { readonly branch?: string; readonly problem?: string } {
        const stableChannel = ctx.config.channels.find((channel) => channel.name === "stable");
        const spec = stableChannel?.targets[this.id];
        const rawTargets: string[] = [];
        if (spec?.tag && isStaticTarget(spec.tag)) rawTargets.push(spec.tag);
        for (const tag of spec?.tags ?? []) {
            if (isStaticTarget(tag)) rawTargets.push(tag);
        }

        const resolved = [
            ...new Set(rawTargets.map((target) => this.resolveBranch(project, target))),
        ];
        if (resolved.length === 1) {
            return { branch: resolved[0]! };
        }
        if (resolved.length > 1) {
            return {
                problem: `ambiguous production_branch for ${project.name}: stable channel resolves to multiple branches (${resolved.join(", ")})`,
            };
        }
        return { branch: ctx.config.repository.baseBranch };
    }

    private collectFloatingBranches(
        ctx: PublisherInitContext,
        project: CloudflarePagesProject,
        productionBranch: string,
    ): string[] {
        const branches = new Set<string>([productionBranch]);
        for (const channel of ctx.config.channels) {
            const spec = channel.targets[this.id];
            if (!spec) continue;
            if (spec.tag && isStaticTarget(spec.tag)) {
                branches.add(this.resolveBranch(project, spec.tag));
            }
            for (const tag of spec.tags ?? []) {
                if (isStaticTarget(tag)) {
                    branches.add(this.resolveBranch(project, tag));
                }
            }
        }
        return [...branches];
    }

    private async inspectBranchForInit(
        project: CloudflarePagesProject,
        branch: string,
    ): Promise<{
        readonly latestSuccess?: CfDeployment;
        readonly inProgressHatsu?: CfDeployment;
    }> {
        const { accountId, apiToken } = this.credentials();
        let lastPageCount = 0;
        let totalPages: number | undefined;
        let inProgressHatsu: CfDeployment | undefined;

        for (let page = 1; page <= this.maxSnapshotPages; page++) {
            const res = await this.cfRequest<readonly CfDeployment[]>(
                `/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(project.name)}/deployments?per_page=${DEPLOYMENTS_PER_PAGE}&page=${page}`,
            );
            if (res.status < 200 || res.status >= 300 || !res.body.success) {
                throw this.formatApiError(
                    `list deployments for ${project.name}`,
                    res.status,
                    res.body,
                    apiToken,
                );
            }
            const items = Array.isArray(res.body.result) ? res.body.result : [];
            lastPageCount = items.length;
            if (typeof res.body.result_info?.total_pages === "number") {
                totalPages = res.body.result_info.total_pages;
            }

            for (const deployment of items) {
                if (deployment.deployment_trigger?.metadata?.branch !== branch) continue;
                if (isDeploySuccess(deployment)) {
                    return { latestSuccess: deployment, inProgressHatsu };
                }
                if (
                    !inProgressHatsu &&
                    isDeployInProgress(deployment) &&
                    parseHatsuCommitMessage(deployment.deployment_trigger?.metadata?.commit_message)
                ) {
                    inProgressHatsu = deployment;
                }
            }

            if (totalPages !== undefined && page >= totalPages) break;
            if (items.length < DEPLOYMENTS_PER_PAGE) break;
        }

        const hasMorePages =
            (totalPages !== undefined && totalPages > this.maxSnapshotPages) ||
            (totalPages === undefined && lastPageCount >= DEPLOYMENTS_PER_PAGE);
        if (hasMorePages) {
            throw new Error(
                `incomplete deployment scan for ${project.name}:${branch}: reached maxSnapshotPages (${this.maxSnapshotPages})`,
            );
        }

        return { inProgressHatsu };
    }

    async init(ctx: PublisherInitContext): Promise<PublisherInitResult> {
        const { accountId, apiToken } = this.credentials();
        const resources: PublisherInitResourceOutcome[] = [];
        const hints: string[] = [];
        const problems: string[] = [];

        const seedBytes = new TextEncoder().encode("<!-- hatsu seed -->\n");
        const seedFiles = [{ relativePath: "index.html", bytes: seedBytes }];
        const seedDigest = computeFilesDigest([{ path: "index.html", bytes: seedBytes }]);

        for (const project of this.options.projects) {
            const prodRes = this.resolveProductionBranch(ctx, project);
            if (prodRes.problem || !prodRes.branch) {
                problems.push(
                    prodRes.problem ?? `cannot determine production_branch for ${project.name}`,
                );
                continue;
            }
            const productionBranch = prodRes.branch;

            const getRes = await this.cfRequest<CfProject>(
                `/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(project.name)}`,
            );

            let projectExistsRemotely = false;
            if (getRes.status === 404) {
                if (ctx.dryRun) {
                    resources.push({
                        resource: project.name,
                        status: "would-create",
                        detail: `production_branch=${productionBranch}`,
                    });
                } else {
                    const createRes = await this.cfRequest<CfProject>(
                        `/accounts/${encodeURIComponent(accountId)}/pages/projects`,
                        {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                                name: project.name,
                                production_branch: productionBranch,
                            }),
                        },
                    );
                    if (
                        createRes.status < 200 ||
                        createRes.status >= 300 ||
                        !createRes.body.success
                    ) {
                        problems.push(
                            this.formatApiError(
                                `create project ${project.name}`,
                                createRes.status,
                                createRes.body,
                                apiToken,
                            ).message,
                        );
                        continue;
                    }
                    resources.push({
                        resource: project.name,
                        status: "created",
                        detail: `production_branch=${productionBranch}`,
                    });
                    projectExistsRemotely = true;
                }
            } else if (getRes.status >= 200 && getRes.status < 300 && getRes.body.success) {
                const actualBranch = getRes.body.result?.production_branch;
                if (actualBranch && actualBranch !== productionBranch) {
                    problems.push(
                        `project ${project.name} has production_branch "${actualBranch}", expected "${productionBranch}"`,
                    );
                    continue;
                }
                resources.push({
                    resource: project.name,
                    status: "existing",
                    detail: `production_branch=${actualBranch ?? productionBranch}`,
                });
                projectExistsRemotely = true;
            } else {
                problems.push(
                    this.formatApiError(
                        `get project ${project.name}`,
                        getRes.status,
                        getRes.body,
                        apiToken,
                    ).message,
                );
                continue;
            }

            const branches = this.collectFloatingBranches(ctx, project, productionBranch);
            for (const branch of branches) {
                const key = `${project.name}:${branch}`;
                if (!projectExistsRemotely && ctx.dryRun) {
                    resources.push({
                        resource: key,
                        status: "would-create",
                        detail: `seed ${ctx.seedVersion}`,
                    });
                    continue;
                }

                let state;
                try {
                    state = await this.inspectBranchForInit(project, branch);
                } catch (error) {
                    problems.push(
                        redact(error instanceof Error ? error.message : String(error), apiToken),
                    );
                    continue;
                }

                if (state.latestSuccess) {
                    const parsed = parseHatsuCommitMessage(
                        state.latestSuccess.deployment_trigger?.metadata?.commit_message,
                    );
                    if (parsed) {
                        resources.push({
                            resource: key,
                            status: "existing",
                            detail: `version=${parsed.version}`,
                        });
                        continue;
                    }
                    if (!ctx.adoptBaseline) {
                        problems.push(
                            `unmanaged deployment exists on ${key}; re-run with --adopt-baseline to seed a Hatsu-marked baseline`,
                        );
                        continue;
                    }
                }

                if (state.inProgressHatsu) {
                    if (ctx.dryRun) {
                        resources.push({
                            resource: key,
                            status: "existing",
                            detail: `in-progress seed ${state.inProgressHatsu.id}`,
                        });
                        continue;
                    }
                    try {
                        await this.pollDeploymentSuccess(project.name, state.inProgressHatsu.id);
                        resources.push({
                            resource: key,
                            status: "existing",
                            detail: `awaited in-progress seed ${state.inProgressHatsu.id}`,
                        });
                    } catch (error) {
                        problems.push(
                            redact(
                                error instanceof Error ? error.message : String(error),
                                apiToken,
                            ),
                        );
                    }
                    continue;
                }

                if (ctx.dryRun) {
                    resources.push({
                        resource: key,
                        status: "would-create",
                        detail: `seed ${ctx.seedVersion}`,
                    });
                    continue;
                }

                try {
                    const commitMessage = formatHatsuCommitMessage({
                        version: ctx.seedVersion,
                        line: ctx.line,
                        channel: "init",
                        tag: "init",
                        digest: seedDigest,
                    });
                    const deployment = await this.directUploadDeploy({
                        projectName: project.name,
                        branch,
                        commitMessage,
                        files: seedFiles,
                    });
                    await this.pollDeploymentSuccess(project.name, deployment.id);
                    resources.push({
                        resource: key,
                        status: "seeded",
                        detail: `version=${ctx.seedVersion}`,
                    });
                } catch (error) {
                    problems.push(
                        redact(error instanceof Error ? error.message : String(error), apiToken),
                    );
                }
            }
        }

        return { resources, hints, problems };
    }
}
