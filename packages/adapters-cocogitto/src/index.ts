import type { Channel } from "@hatsu-js/schema";
import type {
    ChangelogRange,
    CommandRunner,
    EngineContext,
    VersionEngine,
} from "@hatsu-js/plugin-api";

export class CocogittoError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "CocogittoError";
    }
}

const VERSION = /(?:^|[-/])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)/;

function tagFor(ctx: EngineContext, version: string): string {
    const group = ctx.config.versioning.groups[ctx.line];
    const template = group?.tag ?? `${ctx.config.repository.tagPrefix}{{version}}`;
    const [major, minor] = version.split(".");
    return template
        .replaceAll("{{version}}", version)
        .replaceAll("{{X.Y}}", `${major}.${minor}`)
        .replaceAll("{{X}}", String(major))
        .replaceAll("{{package}}", ctx.line.split("/").at(-1) ?? ctx.line)
        .replaceAll("{{channel}}", "");
}

export class CocogittoEngine implements VersionEngine {
    readonly id = "cocogitto";

    private readonly runner: CommandRunner;

    constructor(runner: CommandRunner) {
        this.runner = runner;
    }

    async detect(ctx: EngineContext, _channel: Channel): Promise<string | null> {
        const result = await this.runner.run(["cog", "bump", "--dry-run", "--auto"], {
            cwd: ctx.cwd,
        });
        const output = `${result.stdout}\n${result.stderr}`;
        if (result.code !== 0) {
            if (/no (conventional )?commits|nothing to bump/i.test(output)) return null;
            throw new CocogittoError(`cog bump failed (${result.code}): ${result.stderr.trim()}`);
        }
        const version = VERSION.exec(result.stdout)?.[1];
        if (!version) return null;
        return version.split("-")[0]!.split("+")[0]!;
    }

    async changelog(
        ctx: EngineContext,
        range: ChangelogRange,
        scope?: readonly string[],
    ): Promise<string> {
        if (scope && scope.length > 0) {
            throw new CocogittoError("Cocogitto per-group changelog scope is not implemented yet");
        }
        const args = ["cog", "changelog"];
        if (range.from) args.push(`${tagFor(ctx, range.from)}..HEAD`);
        const result = await this.runner.run(args, { cwd: ctx.cwd });
        if (result.code !== 0) {
            throw new CocogittoError(
                `cog changelog failed (${result.code}): ${result.stderr.trim()}`,
            );
        }
        return result.stdout;
    }

    async verifyMessage(ctx: EngineContext, message: string): Promise<string[]> {
        const result = await this.runner.run(["cog", "verify", message], { cwd: ctx.cwd });
        return result.code === 0 ? [] : [result.stderr.trim() || "invalid commit message"];
    }
}
