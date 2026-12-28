import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
    parseCredentialRef,
    type ArtifactRef,
    type CiValueSource,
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
    type StagedRef,
    type TargetState,
    type ValidationResult,
} from "@hatsu-js/plugin-api";

export interface OciImage {
    readonly name: string;
    readonly dockerfile: string;
    readonly context: string;
    readonly target?: string;
    readonly platforms?: readonly string[];
    readonly buildArgs?: readonly string[];
}

export interface OciCredentialsOptions {
    /** Registry login username. Defaults to `${{ github.actor }}`. */
    readonly username?: CredentialRef;
    /** Registry login password/token. Defaults to `${{ secrets.GITHUB_TOKEN }}`. */
    readonly password?: CredentialRef;
}

export interface OciPublisherOptions {
    readonly registry: string;
    readonly images: readonly OciImage[];
    readonly credentials?: OciCredentialsOptions;
    readonly versionLabel?: string;
    readonly revisionLabel?: string;
    readonly stagingTag?: string;
    readonly attest?: boolean;
}

const OCI_OPTION_KEYS = new Set([
    "registry",
    "images",
    "credentials",
    "versionLabel",
    "revisionLabel",
    "stagingTag",
    "attest",
]);
const OCI_CREDENTIAL_KEYS = new Set(["username", "password"]);
const OCI_IMAGE_KEYS = new Set([
    "name",
    "dockerfile",
    "context",
    "target",
    "platforms",
    "buildArgs",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate OCI publisher `options` and return a standard `ValidationResult`. */
export function validateOciOptions(raw: unknown): ValidationResult<OciPublisherOptions> {
    if (!isRecord(raw)) {
        return { ok: false, problems: ["OCI publisher options must be an object"] };
    }
    const problems: string[] = [];

    for (const key of Object.keys(raw)) {
        if (!OCI_OPTION_KEYS.has(key)) {
            problems.push(`unknown OCI publisher option "${key}"`);
        }
    }

    if (typeof raw.registry !== "string" || raw.registry.length === 0) {
        problems.push("OCI publisher needs a registry");
    }

    const images: OciImage[] = [];
    if (!Array.isArray(raw.images) || raw.images.length === 0) {
        problems.push("OCI publisher needs a non-empty images list");
    } else {
        for (const [index, entry] of raw.images.entries()) {
            if (!isRecord(entry)) {
                problems.push(`images[${index}] must be an object`);
                continue;
            }
            for (const key of Object.keys(entry)) {
                if (!OCI_IMAGE_KEYS.has(key)) {
                    problems.push(`unknown option "${key}" in images[${index}]`);
                }
            }
            if (
                typeof entry.name !== "string" ||
                typeof entry.dockerfile !== "string" ||
                typeof entry.context !== "string"
            ) {
                problems.push(`images[${index}] needs name, dockerfile, and context`);
                continue;
            }
            if (entry.target !== undefined && typeof entry.target !== "string") {
                problems.push(`images[${index}].target must be a string`);
            }
            if (
                entry.platforms !== undefined &&
                (!Array.isArray(entry.platforms) ||
                    !entry.platforms.every((item) => typeof item === "string"))
            ) {
                problems.push(`images[${index}].platforms must be a string array`);
            }
            if (
                entry.buildArgs !== undefined &&
                (!Array.isArray(entry.buildArgs) ||
                    !entry.buildArgs.every((item) => typeof item === "string"))
            ) {
                problems.push(`images[${index}].buildArgs must be a string array`);
            }
            images.push({
                name: entry.name,
                dockerfile: entry.dockerfile,
                context: entry.context,
                ...(typeof entry.target === "string" ? { target: entry.target } : {}),
                ...(Array.isArray(entry.platforms)
                    ? { platforms: entry.platforms as string[] }
                    : {}),
                ...(Array.isArray(entry.buildArgs)
                    ? { buildArgs: entry.buildArgs as string[] }
                    : {}),
            });
        }
    }

    let parsedCredentials: OciCredentialsOptions | undefined;
    if (raw.credentials !== undefined) {
        if (!isRecord(raw.credentials)) {
            problems.push("credentials must be an object");
        } else {
            for (const key of Object.keys(raw.credentials)) {
                if (!OCI_CREDENTIAL_KEYS.has(key)) {
                    problems.push(`unknown option "${key}" in credentials`);
                }
            }
            const username = parseCredentialRef(
                raw.credentials.username,
                "credentials.username",
                { env: "OCI_USERNAME", source: "var", sourceName: "OCI_USERNAME" },
                problems,
            );
            const password = parseCredentialRef(
                raw.credentials.password,
                "credentials.password",
                { env: "GITHUB_TOKEN", source: "secret", sourceName: "GITHUB_TOKEN" },
                problems,
            );
            parsedCredentials = {
                ...(username.ref !== undefined ? { username: username.ref } : {}),
                ...(password.ref !== undefined ? { password: password.ref } : {}),
            };
        }
    }

    if (raw.versionLabel !== undefined && typeof raw.versionLabel !== "string") {
        problems.push("versionLabel must be a string");
    }
    if (raw.revisionLabel !== undefined && typeof raw.revisionLabel !== "string") {
        problems.push("revisionLabel must be a string");
    }
    if (raw.stagingTag !== undefined && typeof raw.stagingTag !== "string") {
        problems.push("stagingTag must be a string");
    }
    if (raw.attest !== undefined && typeof raw.attest !== "boolean") {
        problems.push("attest must be a boolean");
    }

    if (problems.length > 0) return { ok: false, problems };
    return {
        ok: true,
        problems: [],
        value: {
            registry: raw.registry as string,
            images,
            ...(parsedCredentials ? { credentials: parsedCredentials } : {}),
            ...(typeof raw.versionLabel === "string" ? { versionLabel: raw.versionLabel } : {}),
            ...(typeof raw.revisionLabel === "string" ? { revisionLabel: raw.revisionLabel } : {}),
            ...(typeof raw.stagingTag === "string" ? { stagingTag: raw.stagingTag } : {}),
            ...(typeof raw.attest === "boolean" ? { attest: raw.attest } : {}),
        },
    };
}

export function parseOciOptions(raw: Record<string, unknown>): OciPublisherOptions {
    const result = validateOciOptions(raw);
    if (!result.ok || !result.value) {
        throw new Error(result.problems.join("; "));
    }
    return result.value;
}

/** Strongly-typed helper for declaring an OCI publisher in `hatsu.config.ts`. */
export function ociPublisher(spec: {
    readonly id: string;
    readonly order?: number;
    readonly groups?: string[];
    readonly build?: string[];
    readonly env?: Readonly<Record<string, PublisherEnvRef>>;
    readonly options: OciPublisherOptions;
}) {
    return {
        id: spec.id,
        adapter: "oci" as const,
        ...(spec.order !== undefined ? { order: spec.order } : {}),
        ...(spec.groups !== undefined ? { groups: spec.groups } : {}),
        ...(spec.build !== undefined ? { build: spec.build } : {}),
        ...(spec.env !== undefined ? { env: spec.env } : {}),
        options: spec.options as unknown as Record<string, unknown>,
    };
}

function safe(value: string): string {
    return value.replace(/[^A-Za-z0-9_.-]/g, "-");
}

function hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

function imageConfig(value: unknown): Record<string, unknown> | null {
    if (!isRecord(value)) return null;
    if (isRecord(value.config)) return value;
    for (const entry of Object.values(value)) {
        if (isRecord(entry) && isRecord(entry.config)) return entry;
    }
    return null;
}

function labels(value: unknown): Record<string, string> {
    const config = imageConfig(value);
    const raw = config && isRecord(config.config) ? config.config.Labels : undefined;
    if (!isRecord(raw)) return {};
    return Object.fromEntries(
        Object.entries(raw).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
    );
}

function manifestDigest(value: unknown): string | null {
    if (!isRecord(value)) return null;
    if (typeof value.digest === "string") return value.digest;
    for (const key of ["manifest", "manifestList", "Manifest", "ManifestList"]) {
        const entry = value[key];
        if (isRecord(entry) && typeof entry.digest === "string") return entry.digest;
    }
    return null;
}

export class OciPublisher implements Publisher {
    readonly id: string;
    readonly capabilities: PublisherCapabilities;
    readonly validateOptions = validateOciOptions;

    private readonly options: OciPublisherOptions;
    private readonly runner: CommandRunner;
    private readonly versionLabel: string;
    private readonly revisionLabel: string;

    constructor(id: string, options: OciPublisherOptions, runner: CommandRunner) {
        this.id = id;
        this.options = options;
        this.runner = runner;
        this.versionLabel = options.versionLabel ?? "org.opencontainers.image.version";
        this.revisionLabel = options.revisionLabel ?? "org.opencontainers.image.revision";
        this.capabilities = {
            build: true,
            stage: true,
            attest: options.attest ?? false,
            smoke: true,
            inspect: true,
            postVerify: true,
            init: false,
        };
    }

    ciRequirements(): PublisherCiRequirements {
        const registry =
            this.options.registry.length > 0 ? this.options.registry.split("/")[0]! : "ghcr.io";
        const problems: string[] = [];

        let username: CiValueSource = { kind: "ci-actor" };
        if (this.options.credentials?.username !== undefined) {
            const resolved = parseCredentialRef(
                this.options.credentials.username,
                "credentials.username",
                { env: "OCI_USERNAME", source: "var", sourceName: "OCI_USERNAME" },
                problems,
            ).resolved;
            username = { kind: resolved.source, name: resolved.sourceName };
        }

        let password: CiValueSource = { kind: "ci-token" };
        if (this.options.credentials?.password !== undefined) {
            const resolved = parseCredentialRef(
                this.options.credentials.password,
                "credentials.password",
                { env: "OCI_PASSWORD", source: "secret", sourceName: "OCI_PASSWORD" },
                problems,
            ).resolved;
            password = { kind: resolved.source, name: resolved.sourceName };
        }

        return {
            registryLogins: [{ registry, username, password }],
        };
    }

    private imageRef(image: OciImage, tag: string): string {
        return `${this.options.registry}/${image.name}:${tag}`;
    }

    private render(template: string, ctx: PublishContext, sha: string): string {
        return template
            .replaceAll("{{sha}}", sha)
            .replaceAll("{{version}}", ctx.version)
            .replaceAll("{{tag}}", ctx.tag)
            .replaceAll("{{group}}", ctx.line)
            .replaceAll("{{groupBaseName}}", path.posix.basename(ctx.line))
            .replaceAll("{{channel}}", ctx.channel.name);
    }

    private async commit(): Promise<string> {
        if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
        const result = await this.runner.run(["git", "rev-parse", "HEAD"], {
            cwd: process.cwd(),
        });
        if (result.code !== 0) throw new Error("cannot determine the release commit");
        return result.stdout.trim();
    }

    private async run(args: string[], cwd = process.cwd()): Promise<void> {
        const result = await this.runner.run(args, { cwd });
        if (result.code !== 0) {
            throw new Error(`${args.join(" ")} failed: ${result.stderr.trim()}`);
        }
    }

    private async inspectImage(ref: string, field: "Image" | "Manifest"): Promise<unknown | null> {
        const result = await this.runner.run(
            ["docker", "buildx", "imagetools", "inspect", ref, "--format", `{{json .${field}}}`],
            { cwd: process.cwd() },
        );
        if (result.code !== 0) {
            if (/not found|manifest unknown|404|no such manifest/i.test(result.stderr)) return null;
            throw new Error(`cannot inspect ${ref}: ${result.stderr.trim()}`);
        }
        return JSON.parse(result.stdout) as unknown;
    }

    private async versionOf(ref: string): Promise<string | null> {
        const config = await this.inspectImage(ref, "Image");
        if (config === null) return null;
        const version = labels(config)[this.versionLabel];
        if (!version) throw new Error(`${ref} has no ${this.versionLabel} label`);
        return version;
    }

    private async digestOf(ref: string): Promise<string | null> {
        const result = await this.runner.run(
            ["docker", "buildx", "imagetools", "inspect", ref, "--format", "{{json .}}"],
            { cwd: process.cwd() },
        );
        if (result.code !== 0) {
            if (/not found|manifest unknown|404|no such manifest/i.test(result.stderr)) return null;
            throw new Error(`cannot inspect ${ref}: ${result.stderr.trim()}`);
        }
        return manifestDigest(JSON.parse(result.stdout) as unknown);
    }

    async build(ctx: PublishContext): Promise<ArtifactRef> {
        if (!ctx.artifactsDir) throw new Error("OCI build needs an artifacts directory");
        const sha = await this.commit();
        const files: string[] = [];
        const resources: Record<string, { digest: string; files: string[] }> = {};
        for (const image of this.options.images) {
            const archive = path.join(ctx.artifactsDir, `${safe(image.name)}.oci`);
            const args = [
                "docker",
                "buildx",
                "build",
                "--file",
                image.dockerfile,
                "--output",
                `type=oci,dest=${archive}`,
                "--tag",
                this.imageRef(image, ctx.tag),
                "--label",
                `${this.versionLabel}=${ctx.version}`,
                "--label",
                `${this.revisionLabel}=${sha}`,
            ];
            if (image.target) args.push("--target", image.target);
            if (image.platforms?.length) args.push("--platform", image.platforms.join(","));
            for (const argument of image.buildArgs ?? []) args.push("--build-arg", argument);
            if (this.options.attest) args.push("--provenance=mode=max", "--sbom=true");
            args.push(image.context);
            await this.run(args);
            files.push(archive);
            resources[image.name] = { digest: "", files: [archive] };
        }
        return { digest: "oci", files, resources };
    }

    async stage(ctx: PublishContext, _artifacts: ArtifactRef): Promise<StagedRef> {
        if (!ctx.artifactsDir) throw new Error("OCI stage needs an artifacts directory");
        const sha = await this.commit();
        const stagingTag = this.render(this.options.stagingTag ?? "sha-{{sha}}", ctx, sha);
        const resources: Record<string, { digest: string; reference: string }> = {};
        for (const image of this.options.images) {
            const archive = path.join(ctx.artifactsDir, `${safe(image.name)}.oci`);
            const local = this.imageRef(image, ctx.tag);
            const reference = this.imageRef(image, stagingTag);
            await this.run(["docker", "load", "-i", archive]);
            await this.run(["docker", "tag", local, reference]);
            await this.run(["docker", "push", reference]);
            const digest = await this.digestOf(reference);
            if (!digest) throw new Error(`cannot read the digest of ${reference}`);
            resources[image.name] = { digest, reference };
        }
        const digest = `sha256:${hash(JSON.stringify(resources))}`;
        return {
            digest,
            reference: Object.values(resources)[0]?.reference ?? "",
            resources,
        };
    }

    async smoke(ctx: PublishContext, staged: StagedRef): Promise<void> {
        const resources = staged.resources ?? {};
        if (Object.keys(resources).length === 0) {
            if ((await this.versionOf(staged.reference)) !== ctx.version) {
                throw new Error(`${staged.reference} is not ${ctx.version}`);
            }
            return;
        }
        for (const [name, resource] of Object.entries(resources)) {
            if ((await this.versionOf(resource.reference)) !== ctx.version) {
                throw new Error(`${name} at ${resource.reference} is not ${ctx.version}`);
            }
        }
    }

    async snapshot(
        ctx: PublishContext,
        targets: readonly string[],
    ): Promise<Record<string, TargetState>> {
        const states: Record<string, TargetState> = {};
        for (const target of targets) {
            const resources: Record<string, { version: string; digest: string }> = {};
            for (const image of this.options.images) {
                const reference = this.imageRef(image, target);
                const version = await this.versionOf(reference);
                const digest = await this.digestOf(reference);
                if (version === null || digest === null) continue;
                resources[image.name] = { version, digest };
            }
            const entries = Object.values(resources);
            if (entries.length === 0) {
                states[target] = { exists: false };
                continue;
            }
            const nonCurrent = [
                ...new Set(
                    entries.map((resource) => resource.version).filter((v) => v !== ctx.version),
                ),
            ];

            if (target === ctx.version) {
                if (entries.length === this.options.images.length && nonCurrent.length === 0) {
                    states[target] = {
                        exists: true,
                        version: ctx.version,
                        digest: entries[0]?.digest,
                        resources,
                    };
                } else if (nonCurrent.length === 0) {
                    states[target] = { exists: false, resources };
                } else {
                    throw new Error(
                        `target ${target} points at unexpected versions: ${nonCurrent.join(", ")}`,
                    );
                }
                continue;
            }

            if (nonCurrent.length === 0) {
                if (entries.length === this.options.images.length) {
                    states[target] = {
                        exists: true,
                        version: ctx.version,
                        digest: entries[0]?.digest,
                        resources,
                    };
                } else {
                    states[target] = { exists: false, resources };
                }
            } else if (nonCurrent.length === 1) {
                const summary = entries.find((resource) => resource.version === nonCurrent[0]);
                states[target] = {
                    exists: true,
                    version: nonCurrent[0],
                    digest: summary?.digest,
                    resources,
                };
            } else {
                states[target] = { exists: true, resources };
            }
        }
        return states;
    }

    async publish(
        ctx: PublishContext,
        plan: readonly PublishPlanEntry[],
    ): Promise<PublishResult[]> {
        if (!ctx.artifactsDir) throw new Error("OCI publish needs an artifacts directory");
        let staged: StagedRef;
        try {
            const content = JSON.parse(
                await readFile(path.join(ctx.artifactsDir, "hatsu.staged.json"), "utf8"),
            ) as Record<string, StagedRef>;
            const value = content[this.id];
            if (!value) throw new Error(`no staged ref for publisher ${this.id}`);
            staged = value;
        } catch (error) {
            throw new Error(
                `OCI images are not staged: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        const resources = staged.resources ?? {};
        const results: PublishResult[] = [];
        for (const entry of plan) {
            const published: Record<string, { digest?: string }> = {};
            for (const image of this.options.images) {
                const resource = resources[image.name];
                if (!resource) throw new Error(`no staged resource for ${image.name}`);
                const target = this.imageRef(image, entry.target);
                const current = await this.digestOf(target);
                if (entry.action === "skip") {
                    if ((await this.versionOf(target)) !== ctx.version) {
                        throw new Error(`${target} is not ${ctx.version}; cannot skip`);
                    }
                    published[image.name] = { digest: current ?? resource.digest };
                    continue;
                }
                if (entry.target === ctx.version && current !== null) {
                    if (current !== resource.digest) {
                        throw new Error(`${target} already points at ${current}`);
                    }
                    published[image.name] = { digest: current };
                    continue;
                }
                const source = `${this.options.registry}/${image.name}@${resource.digest}`;
                await this.run([
                    "docker",
                    "buildx",
                    "imagetools",
                    "create",
                    "--tag",
                    target,
                    source,
                ]);
                published[image.name] = { digest: resource.digest };
            }
            results.push({ target: entry.target, action: entry.action, resources: published });
        }
        return results;
    }

    async inspect(_ctx: PublishContext, version: string): Promise<Completeness> {
        const problems: string[] = [];
        for (const image of this.options.images) {
            if ((await this.versionOf(this.imageRef(image, version))) !== version) {
                problems.push(`${image.name} is missing ${version}`);
            }
        }
        return { complete: problems.length === 0, problems };
    }

    async postVerify(ctx: PublishContext, results: readonly PublishResult[]): Promise<void> {
        for (const result of results) {
            for (const image of this.options.images) {
                const target = this.imageRef(image, result.target);
                if ((await this.versionOf(target)) !== ctx.version) {
                    throw new Error(`${target} does not point at ${ctx.version}`);
                }
            }
        }
    }
}
