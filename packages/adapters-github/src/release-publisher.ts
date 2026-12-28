import { access, copyFile } from "node:fs/promises";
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
    PublisherCiRequirements,
    TargetState,
    ValidationResult,
} from "@hatsu-js/plugin-api";

export interface GitHubReleasePublisherOptions {
    readonly assets?: readonly string[];
    readonly draft?: boolean;
    readonly generateNotes?: boolean;
}

const OPTION_KEYS = new Set(["assets", "draft", "generateNotes"]);

/** Validate `github-release` publisher `options` and return a standard `ValidationResult`. */
export function validateGitHubReleaseOptions(
    raw: unknown,
): ValidationResult<GitHubReleasePublisherOptions> {
    if (raw === undefined) return { ok: true, problems: [], value: {} };
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, problems: ["github-release publisher options must be an object"] };
    }
    const obj = raw as Record<string, unknown>;
    const problems: string[] = [];

    for (const key of Object.keys(obj)) {
        if (!OPTION_KEYS.has(key)) {
            problems.push(`unknown github-release publisher option "${key}"`);
        }
    }
    if (
        obj.assets !== undefined &&
        (!Array.isArray(obj.assets) ||
            !obj.assets.every((entry) => typeof entry === "string" && entry.length > 0))
    ) {
        problems.push("assets must be an array of non-empty file paths");
    }
    if (obj.draft !== undefined && typeof obj.draft !== "boolean") {
        problems.push("draft must be a boolean");
    }
    if (obj.generateNotes !== undefined && typeof obj.generateNotes !== "boolean") {
        problems.push("generateNotes must be a boolean");
    }

    if (problems.length > 0) return { ok: false, problems };
    return {
        ok: true,
        problems: [],
        value: {
            ...(Array.isArray(obj.assets) ? { assets: obj.assets as string[] } : {}),
            ...(typeof obj.draft === "boolean" ? { draft: obj.draft } : {}),
            ...(typeof obj.generateNotes === "boolean" ? { generateNotes: obj.generateNotes } : {}),
        },
    };
}

export function parseGitHubReleaseOptions(
    raw: Record<string, unknown>,
): GitHubReleasePublisherOptions {
    const result = validateGitHubReleaseOptions(raw);
    if (!result.ok || !result.value) {
        throw new Error(result.problems.join("; "));
    }
    return result.value;
}

/** Strongly-typed helper for declaring a GitHub Release publisher in `hatsu.config.ts`. */
export function githubReleasePublisher(spec: {
    readonly id: string;
    readonly order?: number;
    readonly build?: string[];
    readonly options?: GitHubReleasePublisherOptions;
}) {
    return {
        id: spec.id,
        adapter: "github-release" as const,
        ...(spec.order !== undefined ? { order: spec.order } : {}),
        ...(spec.build !== undefined ? { build: spec.build } : {}),
        ...(spec.options !== undefined
            ? { options: spec.options as unknown as Record<string, unknown> }
            : {}),
    };
}

export class GitHubReleasePublisher implements Publisher {
    readonly id: string;
    readonly validateOptions = validateGitHubReleaseOptions;
    readonly capabilities: PublisherCapabilities = {
        build: true,
        stage: false,
        attest: false,
        smoke: false,
        inspect: true,
        postVerify: true,
        init: false,
    };

    private readonly options: GitHubReleasePublisherOptions;
    private readonly runner: CommandRunner;

    constructor(id: string, options: GitHubReleasePublisherOptions, runner: CommandRunner) {
        this.id = id;
        this.options = options;
        this.runner = runner;
    }

    ciRequirements(): PublisherCiRequirements {
        return { access: { repositoryWrite: true } };
    }

    private repo(ctx: PublishContext): string {
        return `${ctx.config.repository.owner}/${ctx.config.repository.name}`;
    }

    private async viewRelease(
        repo: string,
        tag: string,
    ): Promise<{ tagName: string; assets: string[] } | null> {
        const result = await this.runner.run(
            ["gh", "release", "view", tag, "--repo", repo, "--json", "tagName,assets"],
            { cwd: process.cwd() },
        );
        if (result.code !== 0) {
            if (/not found|404/i.test(result.stderr)) return null;
            throw new Error(`gh release view ${tag} failed: ${result.stderr.trim()}`);
        }
        const parsed = JSON.parse(result.stdout) as {
            tagName?: string;
            assets?: Array<{ name?: string }>;
        };
        return {
            tagName: parsed.tagName ?? tag,
            assets: (parsed.assets ?? [])
                .map((asset) => asset.name)
                .filter((name): name is string => typeof name === "string"),
        };
    }

    async build(ctx: PublishContext): Promise<ArtifactRef> {
        if (!ctx.artifactsDir) {
            throw new Error("github-release build needs an artifacts directory");
        }
        const copied: string[] = [];
        for (const asset of this.options.assets ?? []) {
            const source = path.resolve(process.cwd(), asset);
            const dest = path.join(ctx.artifactsDir, path.basename(asset));
            await copyFile(source, dest);
            copied.push(dest);
        }
        return { digest: "github-release", files: copied };
    }

    async snapshot(
        ctx: PublishContext,
        targets: readonly string[],
    ): Promise<Record<string, TargetState>> {
        const states: Record<string, TargetState> = {};
        const release = await this.viewRelease(this.repo(ctx), ctx.tag);
        for (const target of targets) {
            states[target] = release ? { exists: true, version: ctx.version } : { exists: false };
        }
        return states;
    }

    private async assetFiles(ctx: PublishContext): Promise<string[]> {
        if (!ctx.artifactsDir) return [];
        const found: string[] = [];
        for (const asset of this.options.assets ?? []) {
            const candidate = path.join(ctx.artifactsDir, path.basename(asset));
            try {
                await access(candidate);
                found.push(candidate);
            } catch {
                throw new Error(`expected release asset is missing: ${candidate}`);
            }
        }
        const sums = path.join(ctx.artifactsDir, "SHA256SUMS");
        try {
            await access(sums);
            found.push(sums);
        } catch {
            // Optional checksum manifest
        }
        return found;
    }

    async publish(
        ctx: PublishContext,
        plan: readonly PublishPlanEntry[],
    ): Promise<PublishResult[]> {
        if (ctx.dryRun) {
            return plan.map((entry) => ({ target: entry.target, action: entry.action }));
        }
        const repo = this.repo(ctx);
        const assets = await this.assetFiles(ctx);
        const existing = await this.viewRelease(repo, ctx.tag);

        if (!existing) {
            const args = [
                "gh",
                "release",
                "create",
                ctx.tag,
                ...assets,
                "--repo",
                repo,
                "--verify-tag",
                "--title",
                ctx.tag,
            ];
            if (ctx.channel.preRelease !== null) args.push("--prerelease");
            if (this.options.draft) args.push("--draft");
            if (this.options.generateNotes !== false) args.push("--generate-notes");
            const result = await this.runner.run(args, { cwd: process.cwd() });
            if (result.code !== 0) {
                throw new Error(`gh release create ${ctx.tag} failed: ${result.stderr.trim()}`);
            }
        } else if (assets.length > 0) {
            const result = await this.runner.run(
                ["gh", "release", "upload", ctx.tag, ...assets, "--repo", repo, "--clobber"],
                { cwd: process.cwd() },
            );
            if (result.code !== 0) {
                throw new Error(`gh release upload ${ctx.tag} failed: ${result.stderr.trim()}`);
            }
        }

        return plan.map((entry) => ({ target: entry.target, action: entry.action }));
    }

    async inspect(ctx: PublishContext, version: string): Promise<Completeness> {
        const tag = ctx.tag.replace(ctx.version, version);
        const release = await this.viewRelease(this.repo(ctx), tag);
        if (!release) {
            return { complete: false, problems: [`GitHub Release ${tag} is missing`] };
        }
        const problems: string[] = [];
        for (const asset of this.options.assets ?? []) {
            const name = path.basename(asset);
            if (!release.assets.includes(name)) {
                problems.push(`GitHub Release ${tag} is missing asset ${name}`);
            }
        }
        return { complete: problems.length === 0, problems };
    }

    async postVerify(ctx: PublishContext, _results: readonly PublishResult[]): Promise<void> {
        const completeness = await this.inspect(ctx, ctx.version);
        if (!completeness.complete) {
            throw new Error(completeness.problems.join("; "));
        }
    }
}
