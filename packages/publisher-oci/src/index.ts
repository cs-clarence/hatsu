import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
    ArtifactRef,
    CommandRunner,
    Completeness,
    PublishContext,
    PublishPlanEntry,
    PublishResult,
    Publisher,
    PublisherCapabilities,
    StagedRef,
    TargetState,
} from "@hatsu-js/plugin-api";

export interface OciImage {
    readonly name: string;
    readonly dockerfile: string;
    readonly context: string;
    readonly target?: string;
    readonly platforms?: readonly string[];
    readonly buildArgs?: readonly string[];
}

export interface OciPublisherOptions {
    readonly registry: string;
    readonly images: readonly OciImage[];
    readonly versionLabel?: string;
    readonly revisionLabel?: string;
    readonly stagingTag?: string;
    readonly attest?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
        throw new Error("OCI list options must be string arrays");
    }
    return value;
}

export function parseOciOptions(raw: Record<string, unknown>): OciPublisherOptions {
    if (typeof raw.registry !== "string" || raw.registry.length === 0) {
        throw new Error("OCI publisher needs a registry");
    }
    if (!Array.isArray(raw.images) || raw.images.length === 0) {
        throw new Error("OCI publisher needs a non-empty images list");
    }
    const images = raw.images.map((entry) => {
        if (!isRecord(entry)) throw new Error("OCI images must be objects");
        if (
            typeof entry.name !== "string" ||
            typeof entry.dockerfile !== "string" ||
            typeof entry.context !== "string"
        ) {
            throw new Error("OCI image needs name, dockerfile, and context");
        }
        return {
            name: entry.name,
            dockerfile: entry.dockerfile,
            context: entry.context,
            ...(typeof entry.target === "string" ? { target: entry.target } : {}),
            ...(stringList(entry.platforms) ? { platforms: stringList(entry.platforms) } : {}),
            ...(stringList(entry.buildArgs) ? { buildArgs: stringList(entry.buildArgs) } : {}),
        };
    });
    return {
        registry: raw.registry,
        images,
        ...(typeof raw.versionLabel === "string" ? { versionLabel: raw.versionLabel } : {}),
        ...(typeof raw.revisionLabel === "string" ? { revisionLabel: raw.revisionLabel } : {}),
        ...(typeof raw.stagingTag === "string" ? { stagingTag: raw.stagingTag } : {}),
        ...(typeof raw.attest === "boolean" ? { attest: raw.attest } : {}),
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
    for (const key of ["Manifest", "ManifestList"]) {
        const entry = value[key];
        if (isRecord(entry) && typeof entry.digest === "string") return entry.digest;
    }
    return null;
}

export class OciPublisher implements Publisher {
    readonly id: string;
    readonly capabilities: PublisherCapabilities;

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
            if (this.options.attest) args.push("--provenance=mode=max", "--sbom");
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
        _ctx: PublishContext,
        targets: readonly string[],
    ): Promise<Record<string, TargetState>> {
        const states: Record<string, TargetState> = {};
        for (const target of targets) {
            const resources: Record<string, { version: string; digest: string }> = {};
            let missing = 0;
            for (const image of this.options.images) {
                const reference = this.imageRef(image, target);
                const version = await this.versionOf(reference);
                const digest = await this.digestOf(reference);
                if (version === null || digest === null) {
                    missing += 1;
                    continue;
                }
                resources[image.name] = { version, digest };
            }
            if (missing === this.options.images.length) {
                states[target] = { exists: false };
                continue;
            }
            if (missing > 0) throw new Error(`target ${target} is missing for some images`);
            const unique = new Set(Object.values(resources).map((resource) => resource.version));
            if (unique.size !== 1) {
                throw new Error(`target ${target} points at different versions across images`);
            }
            states[target] = {
                exists: true,
                version: [...unique][0],
                digest: Object.values(resources)[0]?.digest,
                resources,
            };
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
                await this.run([
                    "docker",
                    "buildx",
                    "imagetools",
                    "create",
                    "--tag",
                    target,
                    resource.reference,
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
