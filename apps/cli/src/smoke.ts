import { readFile } from "node:fs/promises";
import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { channelOf, type Problems } from "@hatsu-js/core";
import type { PublishContext, StagedRef } from "@hatsu-js/plugin-api";
import type { Channel, ReleaseConfig } from "@hatsu-js/schema";
import type { Command } from "@commander-js/extra-typings";
import { tagName } from "./github.ts";
import { driverNames } from "./lines.ts";
import { publishersFor } from "./publishers.ts";

export interface SmokeCommandOptions {
    readonly version: string;
    readonly line?: string;
    readonly tag?: string;
    readonly artifacts: string;
}

function resolveLine(
    config: ReleaseConfig,
    options: SmokeCommandOptions,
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

async function readStaged(artifacts: string): Promise<Record<string, StagedRef>> {
    return JSON.parse(await readFile(path.join(artifacts, "hatsu.staged.json"), "utf8")) as Record<
        string,
        StagedRef
    >;
}

export async function runSmokeCommand(
    _program: Command,
    options: SmokeCommandOptions,
): Promise<void> {
    const root = process.cwd();
    const problems: Problems = [];
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const config = lock.config;
        const { line, channel, tag } = resolveLine(config, options);
        const artifacts = path.resolve(root, options.artifacts);
        const runner = new NodeCommandRunner();
        const context: PublishContext = {
            config,
            line,
            tag,
            version: options.version,
            channel,
            artifactsDir: artifacts,
            dryRun: true,
        };
        const staged = await readStaged(artifacts);
        const publishers = publishersFor(config, runner, line);
        const checked: string[] = [];
        for (const publisher of publishers) {
            if (!publisher.capabilities.smoke || !publisher.smoke) continue;
            const value = staged[publisher.id];
            if (!value) {
                problems.push(`${publisher.id} has no staged ref; run hatsu stage`);
                continue;
            }
            await publisher.smoke(context, value);
            checked.push(publisher.id);
        }
        console.log(
            JSON.stringify({ version: options.version, line, tag, checked, problems }, null, 4),
        );
        if (problems.length > 0) process.exitCode = 1;
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
