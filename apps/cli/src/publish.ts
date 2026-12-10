import { readFile } from "node:fs/promises";
import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { channelOf, planPublish, publishTargets, type Problems } from "@hatsu-js/core";
import type { PublishContext } from "@hatsu-js/plugin-api";
import type { ReleaseConfig } from "@hatsu-js/schema";
import type { Command } from "@commander-js/extra-typings";
import { tagName } from "./github.ts";
import { driverNames } from "./lines.ts";
import { publishersFor } from "./publishers.ts";

export interface PublishCommandOptions {
    readonly version: string;
    readonly line?: string;
    readonly tag?: string;
    readonly artifacts: string;
    readonly publisher?: string;
}

interface ArtifactManifest {
    readonly version?: unknown;
    readonly line?: unknown;
    readonly tag?: unknown;
    readonly store?: unknown;
    readonly digest?: unknown;
    readonly files?: unknown;
}

async function manifestProblems(
    artifacts: string,
    version: string,
    line: string,
): Promise<Problems> {
    try {
        const raw = JSON.parse(
            await readFile(path.join(artifacts, "hatsu.artifacts.json"), "utf8"),
        ) as ArtifactManifest;
        const problems: Problems = [];
        if (raw.version !== version)
            problems.push(`artifact manifest is for ${String(raw.version)}`);
        if (raw.line !== line) problems.push(`artifact manifest is for line ${String(raw.line)}`);
        if (!Array.isArray(raw.files) || raw.files.length === 0) {
            problems.push("artifact manifest has no files");
        }
        return problems;
    } catch {
        return ["artifact manifest hatsu.artifacts.json is missing or invalid"];
    }
}

function resolveLine(
    config: ReleaseConfig,
    options: PublishCommandOptions,
): {
    line: string;
    channel: NonNullable<ReturnType<typeof channelOf>>;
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

export async function runPublishCommand(
    program: Command,
    options: PublishCommandOptions,
): Promise<void> {
    const root = process.cwd();
    const problems: Problems = [];
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const config = lock.config;
        const { line, channel, tag } = resolveLine(config, options);
        const artifacts = path.resolve(root, options.artifacts);
        problems.push(...(await manifestProblems(artifacts, options.version, line)));

        const runner = new NodeCommandRunner();
        const all = publishersFor(config, runner);
        const selected = options.publisher
            ? all.filter((publisher) => publisher.id === options.publisher)
            : all;
        if (selected.length === 0) {
            throw new Error(
                options.publisher
                    ? `unknown publisher: ${options.publisher}`
                    : "no publishers are configured",
            );
        }

        const dryRun = program.getOptionValue("dryRun") === true;
        const context: PublishContext = {
            config,
            line,
            tag,
            version: options.version,
            channel,
            artifactsDir: artifacts,
            dryRun,
        };

        const output: unknown[] = [];
        for (const publisher of selected) {
            const targets = publishTargets(options.version, channel, publisher.id);
            const states = await publisher.snapshot(context, targets);
            const planned = planPublish({
                version: options.version,
                channel,
                publisherId: publisher.id,
                states,
            });
            problems.push(...planned.problems);
            if (planned.problems.length > 0) {
                output.push({ publisher: publisher.id, targets, states, plan: planned.plan });
                continue;
            }
            if (dryRun) {
                output.push({ publisher: publisher.id, targets, states, plan: planned.plan });
                continue;
            }
            const results = await publisher.publish(context, planned.plan);
            await publisher.postVerify?.(context, results);
            output.push({ publisher: publisher.id, targets, states, plan: planned.plan, results });
        }

        console.log(
            JSON.stringify(
                {
                    version: options.version,
                    line,
                    tag,
                    channel: channel.name,
                    publishers: output,
                    problems,
                },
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
