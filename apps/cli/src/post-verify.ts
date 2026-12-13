import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { channelOf, type Problems } from "@hatsu-js/core";
import type { PublishContext } from "@hatsu-js/plugin-api";
import type { Channel, ReleaseConfig } from "@hatsu-js/schema";
import type { Command } from "@commander-js/extra-typings";
import { tagName } from "./github.ts";
import { driverNames } from "./lines.ts";
import { publishersFor } from "./publishers.ts";

export interface PostVerifyCommandOptions {
    readonly version: string;
    readonly line?: string;
    readonly tag?: string;
}

function resolveLine(
    config: ReleaseConfig,
    options: PostVerifyCommandOptions,
): {
    line: string;
    channel: Channel;
    tag: string;
} {
    const drivers = driverNames(config);
    const line = options.line ?? (drivers.length === 1 ? drivers[0] : undefined);
    if (!line) {
        throw new Error(
            `cannot choose a line; specify --line (drivers: ${drivers.join(", ") || "none"})`,
        );
    }
    const group = config.versioning.groups[line];
    if (!group || group.role !== "driver") throw new Error(`${line} is not a driver group`);
    const channel = channelOf(options.version, config.channels);
    if (!channel) throw new Error(`${options.version} is not on a registered channel`);
    return { line, channel, tag: options.tag ?? tagName(config, line, options.version) };
}

export async function runPostVerifyCommand(
    _program: Command,
    options: PostVerifyCommandOptions,
): Promise<void> {
    const root = process.cwd();
    const problems: Problems = [];
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const config = lock.config;
        const { line, channel, tag } = resolveLine(config, options);
        const runner = new NodeCommandRunner();
        const publishers = publishersFor(config, runner, line);
        if (publishers.length === 0) throw new Error("no publishers are configured");
        const context: PublishContext = {
            config,
            line,
            tag,
            version: options.version,
            channel,
            dryRun: true,
        };
        const results: unknown[] = [];
        for (const publisher of publishers) {
            if (!publisher.capabilities.postVerify) {
                results.push({ publisher: publisher.id, skipped: true });
                continue;
            }
            if (!publisher.capabilities.inspect || !publisher.inspect) {
                problems.push(`${publisher.id} cannot inspect published releases`);
                continue;
            }
            const completeness = await publisher.inspect(context, options.version);
            problems.push(...completeness.problems.map((problem) => `${publisher.id}: ${problem}`));
            results.push({
                publisher: publisher.id,
                complete: completeness.complete,
                problems: completeness.problems,
            });
        }
        console.log(
            JSON.stringify(
                { version: options.version, line, tag, publishers: results, problems },
                null,
                4,
            ),
        );
        if (problems.length > 0) process.exitCode = 1;
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
