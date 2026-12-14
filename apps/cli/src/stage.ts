import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { CiArtifactStore, DirArtifactStore } from "@hatsu-js/artifact-store";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { channelOf, type Problems } from "@hatsu-js/core";
import type { ArtifactRef, PublishContext, StagedRef } from "@hatsu-js/plugin-api";
import type { Channel, ReleaseConfig } from "@hatsu-js/schema";
import type { Command } from "@commander-js/extra-typings";
import { tagName } from "./github.ts";
import { driverNames } from "./lines.ts";
import { checkArtifactManifest } from "./publish.ts";
import { publishersFor } from "./publishers.ts";

export interface StageCommandOptions {
    readonly version: string;
    readonly line?: string;
    readonly tag?: string;
    readonly channel?: string;
    readonly artifacts: string;
    readonly expectedDigest?: string;
}

function resolveLine(
    config: ReleaseConfig,
    options: StageCommandOptions,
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
    if (options.channel && channel.name !== options.channel) {
        throw new Error(
            `${options.version} belongs to channel "${channel.name}", not requested --channel "${options.channel}"`,
        );
    }
    return { line, channel, tag: options.tag ?? tagName(config, line, options.version) };
}

async function artifactRef(
    artifacts: string,
    storeId: string,
    expectedDigest?: string,
): Promise<ArtifactRef> {
    const raw = JSON.parse(
        await readFile(path.join(artifacts, "hatsu.artifacts.json"), "utf8"),
    ) as { digest?: unknown; files?: unknown };
    if (typeof raw.digest !== "string" || !Array.isArray(raw.files)) {
        throw new Error("artifact manifest is missing a digest or file list");
    }
    if (expectedDigest && raw.digest !== expectedDigest) {
        throw new Error(
            `artifact manifest digest ${raw.digest} does not match expected ${expectedDigest}`,
        );
    }
    const ref: ArtifactRef = {
        digest: raw.digest,
        files: raw.files.filter((file) => typeof file === "string"),
    };
    if (ref.files.length === 0 && ref.digest === "sha256:empty") return ref;
    const store =
        storeId === "dir" ? new DirArtifactStore(artifacts) : new CiArtifactStore(artifacts);
    return await store.get(ref);
}

async function existingStaged(artifacts: string): Promise<Record<string, StagedRef>> {
    try {
        return JSON.parse(
            await readFile(path.join(artifacts, "hatsu.staged.json"), "utf8"),
        ) as Record<string, StagedRef>;
    } catch {
        return {};
    }
}

export async function runStageCommand(
    program: Command,
    options: StageCommandOptions,
): Promise<void> {
    const root = process.cwd();
    const problems: Problems = [];
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const config = lock.config;
        const { line, channel, tag } = resolveLine(config, options);
        const artifacts = path.resolve(root, options.artifacts);
        const storeId = config.publish?.artifacts?.store ?? "ci";
        const manifestCheck = await checkArtifactManifest(
            artifacts,
            options.version,
            line,
            channel,
            lock.configHash,
            storeId,
            options.expectedDigest,
        );
        if (manifestCheck.problems.length > 0) {
            throw new Error(manifestCheck.problems.join("; "));
        }
        const runner = new NodeCommandRunner();
        const context: PublishContext = {
            config,
            line,
            tag,
            version: options.version,
            channel,
            artifactsDir: artifacts,
            dryRun: program.getOptionValue("dryRun") === true,
        };
        const reference = await artifactRef(
            artifacts,
            config.publish?.artifacts?.store ?? "ci",
            options.expectedDigest,
        );
        const publishers = publishersFor(config, runner, line);
        const staged: Record<string, StagedRef> = {};
        const skipped: string[] = [];
        for (const publisher of publishers) {
            if (!publisher.capabilities.stage || !publisher.stage) {
                skipped.push(publisher.id);
                continue;
            }
            if (context.dryRun) {
                console.log(`would stage ${publisher.id}`);
                continue;
            }
            staged[publisher.id] = await publisher.stage(context, reference);
        }
        if (!context.dryRun && Object.keys(staged).length > 0) {
            const merged = { ...(await existingStaged(artifacts)), ...staged };
            await writeFile(
                path.join(artifacts, "hatsu.staged.json"),
                `${JSON.stringify(merged, null, 4)}\n`,
                "utf8",
            );
        }
        console.log(
            JSON.stringify(
                { version: options.version, line, tag, staged, skipped, problems },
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
