import { access, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
    parseCredentialRef,
    type ArtifactRef,
    type CommandRunner,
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
    type TargetState,
    type ValidationResult,
} from "@hatsu-js/plugin-api";

export interface NpmPackage {
    readonly name: string;
    readonly dir?: string;
}

export interface NpmCredentialsOptions {
    /**
     * npm auth token binding. Defaults to `{ secret: "NPM_TOKEN", env: "NODE_AUTH_TOKEN" }`.
     * - `"NAME"` or `{ secret: "NAME" }`: maps `${{ secrets.NAME }}` to `NODE_AUTH_TOKEN`.
     * - `{ secret: "NAME", env: "CUSTOM_ENV" }`: maps `${{ secrets.NAME }}` to `CUSTOM_ENV`.
     * - `{ var: "NAME", env?: "CUSTOM_ENV" }` or `{ env: "NAME" }`: maps `${{ vars.NAME }}`.
     */
    readonly token?: CredentialRef;
}

export interface NpmPublisherOptions {
    readonly packages: readonly NpmPackage[];
    readonly credentials?: NpmCredentialsOptions;
    readonly provenance?: boolean;
    readonly fallbackTag?: string;
    readonly registry?: string;
    readonly postVerify?: boolean;
}

const NPM_OPTION_KEYS = new Set([
    "packages",
    "credentials",
    "provenance",
    "fallbackTag",
    "registry",
    "postVerify",
]);
const NPM_CREDENTIAL_KEYS = new Set(["token"]);

/** Validate npm publisher `options` and return a standard `ValidationResult`. */
export function validateNpmOptions(raw: unknown): ValidationResult<NpmPublisherOptions> {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, problems: ["npm publisher options must be an object"] };
    }
    const obj = raw as Record<string, unknown>;
    const problems: string[] = [];

    for (const key of Object.keys(obj)) {
        if (!NPM_OPTION_KEYS.has(key)) {
            problems.push(`unknown npm publisher option "${key}"`);
        }
    }

    const packages = obj.packages;
    const parsed: NpmPackage[] = [];
    if (!Array.isArray(packages) || packages.length === 0) {
        problems.push("npm publisher needs a non-empty packages list");
    } else {
        for (const [index, entry] of packages.entries()) {
            if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
                problems.push(`packages[${index}] must be an object`);
                continue;
            }
            const value = entry as Record<string, unknown>;
            for (const key of Object.keys(value)) {
                if (key !== "name" && key !== "dir") {
                    problems.push(`unknown option "${key}" in packages[${index}]`);
                }
            }
            if (typeof value.name !== "string" || value.name.length === 0) {
                problems.push(`packages[${index}] needs a non-empty name`);
                continue;
            }
            if (value.dir !== undefined && typeof value.dir !== "string") {
                problems.push(`packages[${index}].dir must be a string`);
                continue;
            }
            parsed.push({
                name: value.name,
                ...(typeof value.dir === "string" ? { dir: value.dir } : {}),
            });
        }
    }

    let parsedCredentials: NpmCredentialsOptions | undefined;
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
                if (!NPM_CREDENTIAL_KEYS.has(key)) {
                    problems.push(`unknown option "${key}" in credentials`);
                }
            }
            const token = parseCredentialRef(
                credsObj.token,
                "credentials.token",
                { env: "NODE_AUTH_TOKEN", source: "secret", sourceName: "NPM_TOKEN" },
                problems,
                { fixedDefaultEnv: "NODE_AUTH_TOKEN" },
            );
            parsedCredentials = token.ref !== undefined ? { token: token.ref } : {};
        }
    }

    if (obj.provenance !== undefined && typeof obj.provenance !== "boolean") {
        problems.push("provenance must be a boolean");
    }
    if (obj.fallbackTag !== undefined && typeof obj.fallbackTag !== "string") {
        problems.push("fallbackTag must be a string");
    }
    if (obj.registry !== undefined && typeof obj.registry !== "string") {
        problems.push("registry must be a string");
    }
    if (obj.postVerify !== undefined && typeof obj.postVerify !== "boolean") {
        problems.push("postVerify must be a boolean");
    }

    if (problems.length > 0) return { ok: false, problems };
    return {
        ok: true,
        problems: [],
        value: {
            packages: parsed,
            ...(parsedCredentials ? { credentials: parsedCredentials } : {}),
            ...(typeof obj.provenance === "boolean" ? { provenance: obj.provenance } : {}),
            ...(typeof obj.fallbackTag === "string" ? { fallbackTag: obj.fallbackTag } : {}),
            ...(typeof obj.registry === "string" ? { registry: obj.registry } : {}),
            ...(typeof obj.postVerify === "boolean" ? { postVerify: obj.postVerify } : {}),
        },
    };
}

export function parseNpmOptions(raw: Record<string, unknown>): NpmPublisherOptions {
    const result = validateNpmOptions(raw);
    if (!result.ok || !result.value) {
        throw new Error(result.problems.join("; "));
    }
    return result.value;
}

/** Strongly-typed helper for declaring an npm publisher in `hatsu.config.ts`. */
export function npmPublisher(spec: {
    readonly id: string;
    readonly order?: number;
    readonly groups?: string[];
    readonly build?: string[];
    readonly env?: Readonly<Record<string, PublisherEnvRef>>;
    readonly options: NpmPublisherOptions;
}) {
    return {
        id: spec.id,
        adapter: "npm" as const,
        ...(spec.order !== undefined ? { order: spec.order } : {}),
        ...(spec.groups !== undefined ? { groups: spec.groups } : {}),
        ...(spec.build !== undefined ? { build: spec.build } : {}),
        ...(spec.env !== undefined ? { env: spec.env } : {}),
        options: spec.options as unknown as Record<string, unknown>,
    };
}

async function files(root: string, directory = root): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const found: string[] = [];
    for (const entry of entries) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) found.push(...(await files(root, full)));
        else if (entry.isFile()) found.push(full);
    }
    return found;
}

export class NpmPublisher implements Publisher {
    readonly id: string;
    readonly validateOptions = validateNpmOptions;
    readonly capabilities: PublisherCapabilities;

    private readonly options: NpmPublisherOptions;
    private readonly runner: CommandRunner;
    private readonly verifyTimeoutMs: number;
    private readonly verifyIntervalMs: number;

    constructor(
        id: string,
        options: NpmPublisherOptions,
        runner: CommandRunner,
        timing: { readonly verifyTimeoutMs?: number; readonly verifyIntervalMs?: number } = {},
    ) {
        this.id = id;
        this.options = options;
        this.runner = runner;
        this.verifyTimeoutMs = timing.verifyTimeoutMs ?? 300_000;
        this.verifyIntervalMs = timing.verifyIntervalMs ?? 5_000;
        this.capabilities = {
            build: true,
            stage: false,
            attest: false,
            smoke: false,
            inspect: true,
            postVerify: options.postVerify ?? false,
            init: true,
        };
    }

    ciRequirements(): PublisherCiRequirements {
        const problems: string[] = [];
        const token = parseCredentialRef(
            this.options.credentials?.token,
            "credentials.token",
            { env: "NODE_AUTH_TOKEN", source: "secret", sourceName: "NPM_TOKEN" },
            problems,
            { fixedDefaultEnv: "NODE_AUTH_TOKEN" },
        ).resolved;
        return {
            env: [
                {
                    env: token.env,
                    source: { kind: token.source, name: token.sourceName },
                    scope: "job",
                },
            ],
        };
    }

    private args(args: string[]): string[] {
        return this.options.registry ? [...args, "--registry", this.options.registry] : args;
    }

    private async view(name: string, target: string): Promise<string | null> {
        const result = await this.runner.run(
            this.args(["npm", "view", `${name}@${target}`, "version", "--json"]),
            { cwd: process.cwd() },
        );
        if (result.code !== 0) {
            if (/E404|not found|No match found/i.test(result.stderr)) return null;
            throw new Error(`npm view ${name}@${target} failed: ${result.stderr.trim()}`);
        }
        const parsed = JSON.parse(result.stdout) as unknown;
        if (typeof parsed === "string") return parsed;
        if (Array.isArray(parsed) && typeof parsed.at(-1) === "string")
            return parsed.at(-1) as string;
        throw new Error(`npm view ${name}@${target} returned an unexpected version`);
    }

    private async tarballs(
        ctx: PublishContext,
    ): Promise<Map<string, { path: string; version: string }>> {
        if (!ctx.artifactsDir) throw new Error("npm publish needs an artifacts directory");
        const found = new Map<string, { path: string; version: string }>();
        for (const file of (await files(ctx.artifactsDir)).filter((entry) =>
            entry.endsWith(".tgz"),
        )) {
            const result = await this.runner.run(["tar", "-xOf", file, "package/package.json"], {
                cwd: ctx.artifactsDir,
            });
            if (result.code !== 0) {
                throw new Error(`cannot read ${file}: ${result.stderr.trim()}`);
            }
            const manifest = JSON.parse(result.stdout) as { name?: unknown; version?: unknown };
            if (typeof manifest.name !== "string" || typeof manifest.version !== "string") {
                throw new Error(`${file} has no package name or version`);
            }
            found.set(manifest.name, { path: file, version: manifest.version });
        }
        if (found.size === 0) throw new Error("no npm tarballs found in the artifacts directory");
        return found;
    }

    async build(ctx: PublishContext): Promise<ArtifactRef> {
        if (!ctx.artifactsDir) throw new Error("npm build needs an artifacts directory");
        let useBunPack = false;
        try {
            await access(path.join(process.cwd(), "bun.lock"));
            useBunPack = true;
        } catch {
            useBunPack = false;
        }
        const tarballs: string[] = [];
        for (const pkg of this.options.packages) {
            const directory = path.resolve(process.cwd(), pkg.dir ?? ".");
            const command = useBunPack
                ? ["bun", "pm", "pack", "--destination", ctx.artifactsDir]
                : this.args(["npm", "pack", "--pack-destination", ctx.artifactsDir, "--json"]);
            const result = await this.runner.run(command, { cwd: directory });
            if (result.code !== 0) {
                throw new Error(
                    `${useBunPack ? "bun pm pack" : "npm pack"} for ${pkg.name} failed: ${result.stderr.trim()}`,
                );
            }
            if (!useBunPack) {
                try {
                    const packed = JSON.parse(result.stdout) as { filename?: unknown }[];
                    for (const entry of packed) {
                        if (typeof entry.filename === "string") {
                            tarballs.push(path.join(ctx.artifactsDir, entry.filename));
                        }
                    }
                } catch {
                    // The command's exit code is the contract; a missing JSON body is not fatal.
                }
            }
        }
        if (useBunPack) {
            const packed = (await files(ctx.artifactsDir)).filter((entry) =>
                entry.endsWith(".tgz"),
            );
            return { digest: "bun-pack", files: packed };
        }
        return { digest: "npm-pack", files: tarballs };
    }

    async snapshot(
        ctx: PublishContext,
        targets: readonly string[],
    ): Promise<Record<string, TargetState>> {
        const states: Record<string, TargetState> = {};
        for (const target of targets) {
            const versions = new Map<string, string>();
            for (const pkg of this.options.packages) {
                const version = await this.view(pkg.name, target);
                if (version !== null) versions.set(pkg.name, version);
            }
            if (versions.size === 0) {
                states[target] = { exists: false };
                continue;
            }
            const resources = Object.fromEntries(
                [...versions.entries()].map(([name, version]) => [name, { version }]),
            );
            const nonCurrent = [
                ...new Set([...versions.values()].filter((v) => v !== ctx.version)),
            ];

            if (target === ctx.version) {
                if (versions.size === this.options.packages.length && nonCurrent.length === 0) {
                    states[target] = { exists: true, version: ctx.version };
                } else if (nonCurrent.length === 0) {
                    // Partial publish of ctx.version: let planPublish emit create so publish()
                    // skips already-published packages and finishes the remaining ones.
                    states[target] = { exists: false, resources };
                } else {
                    throw new Error(
                        `target ${target} points at unexpected versions: ${nonCurrent.join(", ")}`,
                    );
                }
                continue;
            }

            if (nonCurrent.length === 0) {
                if (versions.size === this.options.packages.length) {
                    states[target] = { exists: true, version: ctx.version };
                } else {
                    // Partial create of floating dist-tag: existing packages already point at
                    // ctx.version and the remaining packages do not have the tag yet.
                    states[target] = { exists: false, resources };
                }
            } else if (nonCurrent.length === 1) {
                // Either all tagged packages share nonCurrent[0] (including when newly added
                // packages do not have the tag yet), or a previous attempt already moved a
                // subset to ctx.version. Reporting nonCurrent[0] lets core enforce forward-only.
                states[target] = {
                    exists: true,
                    version: nonCurrent[0],
                    ...(versions.size !== this.options.packages.length || versions.size > 1
                        ? { resources }
                        : {}),
                };
            } else {
                // Packages point at multiple non-current versions (for example, newly seeded
                // packages at 0.0.0 alongside existing packages at an older release). Report
                // per-package versions so core enforces forward-only for every package.
                states[target] = { exists: true, resources };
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
        const tarballs = await this.tarballs(ctx);
        const fallbackTag = this.options.fallbackTag ?? "retry";
        const primaryTag = plan.find(
            (entry) =>
                entry.target !== ctx.version &&
                (entry.action === "create" || entry.action === "move"),
        )?.target;
        const publishTag = primaryTag ?? fallbackTag;

        for (const pkg of this.options.packages) {
            const tarball = tarballs.get(pkg.name);
            if (!tarball) throw new Error(`no tarball found for ${pkg.name}`);
            let publishedNow = false;
            if ((await this.view(pkg.name, ctx.version)) === null) {
                const args = ["npm", "publish", tarball.path, "--tag", publishTag];
                if (this.options.provenance) args.push("--provenance");
                const result = await this.runner.run(this.args(args), { cwd: process.cwd() });
                if (result.code !== 0) {
                    throw new Error(`npm publish for ${pkg.name} failed: ${result.stderr.trim()}`);
                }
                publishedNow = true;
            }
            for (const entry of plan) {
                if (entry.target === ctx.version) continue;
                if (publishedNow && entry.target === primaryTag) continue;
                if (entry.action === "skip") {
                    if ((await this.view(pkg.name, entry.target)) !== ctx.version) {
                        throw new Error(
                            `${pkg.name}@${entry.target} is not ${ctx.version}; cannot skip`,
                        );
                    }
                    continue;
                }
                if ((await this.view(pkg.name, entry.target)) === ctx.version) continue;
                const result = await this.runner.run(
                    this.args([
                        "npm",
                        "dist-tag",
                        "add",
                        `${pkg.name}@${ctx.version}`,
                        entry.target,
                    ]),
                    { cwd: process.cwd() },
                );
                if (result.code !== 0) {
                    throw new Error(
                        `npm dist-tag ${entry.target} for ${pkg.name} failed: ${result.stderr.trim()}`,
                    );
                }
            }
        }

        return plan.map((entry) => ({ target: entry.target, action: entry.action }));
    }

    async inspect(_ctx: PublishContext, version: string): Promise<Completeness> {
        const problems: string[] = [];
        for (const pkg of this.options.packages) {
            if ((await this.view(pkg.name, version)) !== version) {
                problems.push(`${pkg.name} is missing ${version}`);
            }
        }
        return { complete: problems.length === 0, problems };
    }

    async postVerify(ctx: PublishContext, results: readonly PublishResult[]): Promise<void> {
        const deadline = Date.now() + this.verifyTimeoutMs;
        for (const result of results) {
            for (const pkg of this.options.packages) {
                let seen = await this.view(pkg.name, result.target);
                while (seen !== ctx.version && Date.now() < deadline) {
                    await new Promise((resolve) => setTimeout(resolve, this.verifyIntervalMs));
                    seen = await this.view(pkg.name, result.target);
                }
                if (seen !== ctx.version) {
                    throw new Error(
                        `${pkg.name}@${result.target} does not point at ${ctx.version}`,
                    );
                }
            }
        }
    }

    async init(ctx: PublisherInitContext): Promise<PublisherInitResult> {
        const seedVersion = ctx.seedVersion;
        const resources: PublisherInitResourceOutcome[] = [];
        const hints: string[] = [];

        for (const pkg of this.options.packages) {
            const existsResult = await this.runner.run(
                this.args(["npm", "view", pkg.name, "version", "--json"]),
                { cwd: process.cwd() },
            );
            if (existsResult.code === 0) {
                resources.push({
                    resource: pkg.name,
                    status: "existing",
                    detail: "already exists on npm",
                });
                continue;
            }
            if (!/E404|not found|No match found/i.test(existsResult.stderr)) {
                throw new Error(
                    `npm view ${pkg.name} failed during init: ${existsResult.stderr.trim()}`,
                );
            }

            const oidcHint = `Configure npm Trusted Publishing (OIDC) for ${pkg.name} in npm package settings before automated CI releases.`;
            hints.push(oidcHint);
            if (ctx.dryRun) {
                resources.push({
                    resource: pkg.name,
                    status: "would-create",
                    detail: `would publish placeholder ${seedVersion}`,
                });
                continue;
            }

            const tempDir = await mkdtemp(path.join(os.tmpdir(), "hatsu-npm-init-"));
            try {
                await writeFile(
                    path.join(tempDir, "package.json"),
                    `${JSON.stringify(
                        {
                            name: pkg.name,
                            version: seedVersion,
                            description: "Placeholder package created by hatsu publisher init",
                        },
                        null,
                        2,
                    )}\n`,
                    "utf8",
                );
                const publishArgs = ["npm", "publish", tempDir, "--ignore-scripts"];
                if (seedVersion.includes("-")) {
                    publishArgs.push("--tag", this.options.fallbackTag ?? "hatsu-init");
                }
                if (pkg.name.startsWith("@")) {
                    publishArgs.push("--access", "public");
                }
                const publishResult = await this.runner.run(this.args(publishArgs), {
                    cwd: process.cwd(),
                });
                if (publishResult.code !== 0) {
                    throw new Error(
                        `npm init publish for ${pkg.name} failed: ${publishResult.stderr.trim()}`,
                    );
                }
            } finally {
                await rm(tempDir, { recursive: true, force: true });
            }

            resources.push({
                resource: pkg.name,
                status: "seeded",
                detail: `published placeholder ${seedVersion}`,
            });
        }

        return { resources, hints, problems: [] };
    }
}
