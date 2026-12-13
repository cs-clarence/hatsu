import path from "node:path";
import type {
    ChangelogRange,
    CommandResult,
    CommandRunner,
    EngineContext,
    ValidationResult,
    VersionEngine,
} from "@hatsu-js/plugin-api";
import type { Channel, VersionGroup } from "@hatsu-js/schema";

export class GitCliffError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "GitCliffError";
    }
}

const SEMVER = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)/g;

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function groupOf(ctx: EngineContext): VersionGroup | undefined {
    return ctx.config.versioning.groups[ctx.line];
}

function groupBaseName(ctx: EngineContext): string {
    return ctx.line.split("/").at(-1) ?? ctx.line;
}

function tagTemplate(ctx: EngineContext): string {
    return groupOf(ctx)?.tag ?? `${ctx.config.repository.tagPrefix}{{version}}`;
}

function tagFor(ctx: EngineContext, version: string): string {
    const [major, minor] = version.split(".");
    return tagTemplate(ctx)
        .replaceAll("{{version}}", version)
        .replaceAll("{{X.Y}}", `${major}.${minor}`)
        .replaceAll("{{X}}", String(major))
        .replaceAll("{{group}}", ctx.line)
        .replaceAll("{{groupBaseName}}", groupBaseName(ctx))
        .replaceAll("{{channel}}", "");
}

function escapeTagPart(part: string, ctx: EngineContext): string {
    return escapeRegex(part)
        .replaceAll("\\{\\{X.Y\\}\\}", "\\d+\\.\\d+")
        .replaceAll("\\{\\{X\\}\\}", "\\d+")
        .replaceAll("\\{\\{group\\}\\}", escapeRegex(ctx.line))
        .replaceAll("\\{\\{groupBaseName\\}\\}", escapeRegex(groupBaseName(ctx)))
        .replaceAll("\\{\\{channel\\}\\}", ".*");
}

function tagPattern(ctx: EngineContext, optionalPrefix = false): string {
    const template = tagTemplate(ctx);
    const marker = "{{version}}";
    const at = template.indexOf(marker);
    if (at < 0) throw new GitCliffError(`tag template ${template} has no {{version}}`);
    const prefix = escapeTagPart(template.slice(0, at), ctx);
    const suffix = escapeTagPart(template.slice(at + marker.length), ctx);
    const version = "(?P<version>\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?)";
    const optional = prefix === "v" ? "(?:v)?" : `(?:${prefix}|v)?`;
    return `^${optionalPrefix ? optional : prefix}${version}${suffix}$`;
}

function defaultScope(ctx: EngineContext): readonly string[] | undefined {
    const group = groupOf(ctx);
    const explicit = group?.changelog?.scope;
    if (explicit && explicit.length > 0) return explicit;

    const directories = new Set<string>();
    for (const file of group?.files ?? []) {
        if (file.kind === "lockfile") continue;
        const directory = path.posix.dirname(file.path);
        directories.add(directory === "." ? "**" : `${directory}/**`);
    }
    return directories.size > 0 ? [...directories] : undefined;
}

function triggerPaths(ctx: EngineContext): { include: string[]; exclude: string[] } {
    const trigger = groupOf(ctx)?.trigger;
    if (!trigger || trigger.from !== "paths") return { include: [], exclude: [] };
    return {
        include: trigger.include ?? [],
        exclude: trigger.exclude ?? [],
    };
}

function configArgs(ctx: EngineContext): string[] {
    const config = ctx.config.engine.options?.config;
    return typeof config === "string" && config.length > 0 ? ["--config", config] : [];
}

export {
    checkCliffConfig,
    cliffConfigPath,
    deriveCliffTagPattern,
    renderCliffBumpBlock,
    renderCliffChangelogBlock,
    renderCliffGitBlock,
    renderCliffRemoteBlock,
    renderGitHubPrNotesTemplate,
    syncCliffConfig,
} from "./sync.ts";

export interface GitCliffEngineOptions {
    readonly config?: string;
}

/** Validate `engine.options` for git-cliff and return a standard `ValidationResult`. */
export function validateGitCliffOptions(raw: unknown): ValidationResult<GitCliffEngineOptions> {
    if (raw === undefined) return { ok: true, problems: [], value: {} };
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, problems: ["git-cliff options must be an object"] };
    }
    const obj = raw as Record<string, unknown>;
    const problems: string[] = [];
    for (const key of Object.keys(obj)) {
        if (key !== "config") problems.push(`unknown git-cliff option "${key}"`);
    }
    if (obj.config !== undefined && (typeof obj.config !== "string" || obj.config.length === 0)) {
        problems.push("config must be a non-empty string");
    }
    if (problems.length > 0) return { ok: false, problems };
    return {
        ok: true,
        problems: [],
        value: typeof obj.config === "string" ? { config: obj.config } : {},
    };
}

/** git-cliff is the version and changelog engine: one tag pattern and path scope per line. */
export class GitCliffEngine implements VersionEngine {
    readonly id = "git-cliff";
    readonly validateOptions = validateGitCliffOptions;
    private readonly runner: CommandRunner;

    constructor(runner: CommandRunner) {
        this.runner = runner;
    }

    private async run(ctx: EngineContext, args: string[]): Promise<CommandResult> {
        const result = await this.runner.run(args, { cwd: ctx.cwd });
        if (result.code === 0 || !/does not match the tag pattern/i.test(result.stderr)) {
            return result;
        }
        const retry = [...args];
        const index = retry.indexOf("--tag-pattern");
        if (index >= 0) retry[index + 1] = tagPattern(ctx, true);
        return this.runner.run(retry, { cwd: ctx.cwd });
    }

    async detect(ctx: EngineContext, _channel: Channel): Promise<string | null> {
        const paths = triggerPaths(ctx);
        const args = [
            "git-cliff",
            "--bumped-version",
            "--offline",
            "--tag-pattern",
            tagPattern(ctx),
            ...configArgs(ctx),
        ];
        for (const pattern of paths.include) args.push("--include-path", pattern);
        for (const pattern of paths.exclude) args.push("--exclude-path", pattern);

        const result = await this.run(ctx, args);
        if (result.code !== 0) {
            if (/nothing to bump/i.test(result.stderr)) return null;
            throw new GitCliffError(`git-cliff failed (${result.code}): ${result.stderr.trim()}`);
        }
        if (/nothing to bump/i.test(result.stderr)) return null;

        const matches = [...result.stdout.matchAll(SEMVER)];
        const detected = matches.at(-1)?.[1] ?? null;
        return detected ? detected.replace(/-.*$/, "") : null;
    }

    async changelog(
        ctx: EngineContext,
        range: ChangelogRange,
        scope?: readonly string[],
        options?: { readonly bodyTemplate?: string; readonly skipTags?: readonly string[] },
    ): Promise<string> {
        const args = [
            "git-cliff",
            "--tag",
            tagFor(ctx, range.to),
            "--tag-pattern",
            tagPattern(ctx),
            ...configArgs(ctx),
        ];
        if (options?.skipTags && options.skipTags.length > 0) {
            args.push(
                "--ignore-tags",
                `^(?:${options.skipTags.map((tag) => escapeRegex(tag)).join("|")})$`,
            );
        }
        if (options?.bodyTemplate) {
            args.push("--body", options.bodyTemplate);
        } else {
            args.push("--offline");
        }
        const include = scope && scope.length > 0 ? scope : defaultScope(ctx);
        for (const pattern of include ?? []) args.push("--include-path", pattern);
        if (range.from) args.push(`${tagFor(ctx, range.from)}..HEAD`);
        else args.push("--unreleased");

        const result = await this.run(ctx, args);
        if (result.code !== 0) {
            throw new GitCliffError(`git-cliff failed (${result.code}): ${result.stderr.trim()}`);
        }
        return result.stdout;
    }
}
