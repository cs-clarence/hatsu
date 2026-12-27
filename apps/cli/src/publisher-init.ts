import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { parseVersion } from "@hatsu-js/core";
import type {
    CommandRunner,
    Publisher,
    PublisherInitContext,
    PublisherInitResult,
} from "@hatsu-js/plugin-api";
import type { ReleaseConfig } from "@hatsu-js/schema";
import type { Command } from "@commander-js/extra-typings";
import { driverNames } from "./lines.ts";
import { publishersFor } from "./publishers.ts";

export interface PublisherInitCommandOptions {
    readonly publisher?: string;
    readonly line?: string;
    readonly seedVersion?: string;
    readonly adoptBaseline?: boolean;
}

export interface PublisherInitEntry {
    readonly publisher: string;
    readonly supported: boolean;
    readonly result: PublisherInitResult;
}

export interface PublisherInitSummary {
    readonly line: string;
    readonly seedVersion: string;
    readonly adoptBaseline: boolean;
    readonly dryRun: boolean;
    readonly publishers: readonly PublisherInitEntry[];
    readonly problems: readonly string[];
}

export async function executePublisherInit(
    config: ReleaseConfig,
    options: PublisherInitCommandOptions & { readonly dryRun: boolean },
    resolvePublishers: (cfg: ReleaseConfig, line: string) => Publisher[] = (cfg, line) =>
        publishersFor(cfg, new NodeCommandRunner(), line),
): Promise<PublisherInitSummary> {
    const drivers = driverNames(config);
    const line = options.line ?? (drivers.length === 1 ? drivers[0] : undefined);
    if (!line) {
        throw new Error(
            `cannot choose a line; specify --line (drivers: ${drivers.join(", ") || "none"})`,
        );
    }
    const group = config.versioning.groups[line];
    if (!group || group.role !== "driver") {
        throw new Error(`${line} is not a driver group`);
    }

    const seedVersion = options.seedVersion ?? "0.0.0";
    if (!parseVersion(seedVersion)) {
        throw new Error(`invalid --seed-version "${seedVersion}": must be valid SemVer`);
    }

    const adoptBaseline = options.adoptBaseline === true;
    const allPublishers = resolvePublishers(config, line);
    const selected = options.publisher
        ? allPublishers.filter((entry) => entry.id === options.publisher)
        : allPublishers;
    if (options.publisher && selected.length === 0) {
        throw new Error(`unknown publisher for line "${line}": ${options.publisher}`);
    }

    const ctx: PublisherInitContext = {
        config,
        line,
        seedVersion,
        adoptBaseline,
        dryRun: options.dryRun,
    };

    const entries: PublisherInitEntry[] = [];
    const problems: string[] = [];

    for (const publisher of selected) {
        if (!publisher.capabilities.init || !publisher.init) {
            entries.push({
                publisher: publisher.id,
                supported: false,
                result: {
                    resources: [
                        {
                            resource: publisher.id,
                            status: "skipped",
                            detail: "adapter does not support init",
                        },
                    ],
                    hints: [],
                    problems: [],
                },
            });
            continue;
        }
        const result = await publisher.init(ctx);
        entries.push({
            publisher: publisher.id,
            supported: true,
            result,
        });
        for (const problem of result.problems) {
            problems.push(`${publisher.id}: ${problem}`);
        }
    }

    return {
        line,
        seedVersion,
        adoptBaseline,
        dryRun: options.dryRun,
        publishers: entries,
        problems,
    };
}

export async function runPublisherInitCommand(
    program: Command,
    options: PublisherInitCommandOptions,
    runner: CommandRunner = new NodeCommandRunner(),
): Promise<void> {
    try {
        const lock = await readLock(path.join(process.cwd(), LOCK_FILE));
        const summary = await executePublisherInit(
            lock.config,
            { ...options, dryRun: program.getOptionValue("dryRun") === true },
            (cfg, line) => publishersFor(cfg, runner, line),
        );
        console.log(JSON.stringify(summary, null, 4));
        if (summary.problems.length > 0) {
            process.exitCode = 1;
        }
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
