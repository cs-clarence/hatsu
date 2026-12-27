import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Git } from "@hatsu-js/adapters-git";
import { CiArtifactStore, DirArtifactStore } from "@hatsu-js/artifact-store";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { channelOf, isScheduledChannel } from "@hatsu-js/core";
import { BuiltinManifestSync } from "@hatsu-js/manifest-sync";
import type { PublishContext } from "@hatsu-js/plugin-api";
import type { ReleaseConfig } from "@hatsu-js/schema";
import { OptimizedSystem } from "@omni-oss/system-interface";
import type { Command } from "@commander-js/extra-typings";
import { tagName } from "./github.ts";
import { driverNames, groupsForLine } from "./lines.ts";
import { publishersFor } from "./publishers.ts";

export interface BuildCommandOptions {
    readonly version: string;
    readonly line?: string;
    readonly tag?: string;
    readonly out: string;
    readonly ephemeral?: boolean;
}

interface PublisherBuild {
    readonly id: string;
    readonly order: number;
    readonly argv: string[];
}

function render(value: string, fields: Record<string, string>): string {
    return Object.entries(fields).reduce(
        (rendered, [name, replacement]) => rendered.replaceAll(`{{${name}}}`, replacement),
        value,
    );
}

function runsAdapterBuildAfterCommand(adapter: string): boolean {
    return adapter === "cloudflare-pages" || adapter === "builtin/cloudflare-pages";
}

function publisherBuilds(
    config: ReleaseConfig,
    line: string,
    fields: Record<string, string>,
): PublisherBuild[] {
    return (config.publish?.publishers ?? [])
        .filter((publisher) => !publisher.groups || publisher.groups.includes(line))
        .flatMap((publisher) => {
            const build = publisher.build;
            if (!Array.isArray(build) || !build.every((arg) => typeof arg === "string")) {
                return [];
            }
            return [
                {
                    id: publisher.id,
                    order: publisher.order ?? Number.MAX_SAFE_INTEGER,
                    argv: build.map((arg) => render(arg, fields)),
                },
            ];
        })
        .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
}

async function filesIn(root: string, directory = root): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            files.push(...(await filesIn(root, full)));
        } else if (entry.isFile()) {
            files.push(path.relative(root, full));
        }
    }
    return files.sort();
}

export async function runBuildCommand(
    program: Command,
    options: BuildCommandOptions,
): Promise<void> {
    const root = process.cwd();
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const config = lock.config;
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
        const channel = channelOf(options.version, config.channels);
        if (!channel) throw new Error(`${options.version} is not on a registered channel`);
        const ephemeral = options.ephemeral === true;
        if (ephemeral && !isScheduledChannel(channel)) {
            throw new Error(
                `--ephemeral is only allowed for scheduled channels (${channel.name} uses trigger "${channel.trigger}")`,
            );
        }

        const out = path.resolve(root, options.out);
        const tag = options.tag ?? tagName(config, line, options.version);
        const storeId = config.publish?.artifacts?.store ?? "ci";
        if (storeId !== "ci" && storeId !== "dir") {
            throw new Error(`unsupported artifact store: ${storeId}`);
        }
        const dryRun = program.getOptionValue("dryRun") === true;
        const fields = {
            outDir: out,
            version: options.version,
            tag,
            group: line,
            groupBaseName: path.posix.basename(line),
            channel: channel.name,
        };
        const builds = publisherBuilds(config, line, fields);
        const linePublishersById = new Map(
            (config.publish?.publishers ?? [])
                .filter((publisher) => !publisher.groups || publisher.groups.includes(line))
                .map((publisher) => [publisher.id, publisher]),
        );
        const adapterBuilds = [...linePublishersById.values()]
            .filter(
                (publisher) =>
                    !builds.some((build) => build.id === publisher.id) ||
                    runsAdapterBuildAfterCommand(publisher.adapter),
            )
            .map((publisher) => publisher.id);

        if (dryRun) {
            console.log(
                JSON.stringify(
                    {
                        dryRun: true,
                        version: options.version,
                        line,
                        tag,
                        channel: channel.name,
                        store: storeId,
                        out,
                        commands: builds.map((build) => build.argv),
                        adapterBuilds,
                    },
                    null,
                    4,
                ),
            );
            return;
        }

        await mkdir(out, { recursive: true });
        const runner = new NodeCommandRunner();
        const git = new Git(runner);
        const commitSha = await git.head();
        let rewrittenFiles: string[] = [];

        if (ephemeral) {
            const status = await runner.run(["git", "status", "--porcelain"], { cwd: root });
            if (status.code !== 0) {
                throw new Error(`git status failed (${status.code}): ${status.stderr.trim()}`);
            }
            if (status.stdout.trim().length > 0) {
                throw new Error(
                    "--ephemeral requires a clean git working tree so rewritten manifests can be restored safely",
                );
            }
            const groups = groupsForLine(config, line);
            if (!groups) throw new Error(`${line} is not a driver group`);
            const system = await OptimizedSystem.create();
            const manifests = new BuiltinManifestSync({ system, runner });
            rewrittenFiles.push(...(await manifests.writeAll(groups, options.version)));
        }

        const env = {
            RELEASE_ARTIFACTS_DIR: out,
            RELEASE_VERSION: options.version,
            RELEASE_TAG: tag,
            RELEASE_LINE: line,
            RELEASE_CHANNEL: channel.name,
        };
        try {
            for (const build of builds) {
                const result = await runner.run(build.argv, { cwd: root, env });
                if (result.code !== 0) {
                    throw new Error(
                        `build for ${build.id} failed (${result.code}): ${result.stderr.trim()}`,
                    );
                }
            }
            const context: PublishContext = {
                config,
                line,
                tag,
                version: options.version,
                channel,
                artifactsDir: out,
                dryRun: false,
            };
            for (const publisher of publishersFor(config, runner, line)) {
                const configured = linePublishersById.get(publisher.id);
                if (
                    builds.some((build) => build.id === publisher.id) &&
                    (!configured || !runsAdapterBuildAfterCommand(configured.adapter))
                ) {
                    continue;
                }
                if (!publisher.build || !publisher.capabilities.build) continue;
                await publisher.build(context);
            }
        } finally {
            if (rewrittenFiles.length > 0) {
                await runner.run(["git", "checkout", "--", ...rewrittenFiles], { cwd: root });
            }
        }

        const files = (await filesIn(out)).filter(
            (file) => file !== "SHA256SUMS" && file !== "hatsu.artifacts.json",
        );
        const linePublishers = (config.publish?.publishers ?? []).filter(
            (publisher) => !publisher.groups || publisher.groups.includes(line),
        );
        const allowEmpty =
            linePublishers.length > 0 &&
            linePublishers.every((publisher) => {
                const isGh =
                    publisher.adapter === "github-release" ||
                    publisher.adapter === "builtin/github-release";
                const assets = publisher.options?.assets;
                return isGh && (!Array.isArray(assets) || assets.length === 0);
            });
        if (files.length === 0 && !allowEmpty) {
            throw new Error(`no artifacts were produced in ${out}`);
        }
        const store = storeId === "ci" ? new CiArtifactStore(out) : new DirArtifactStore(out);
        const ref =
            files.length === 0
                ? { digest: "sha256:empty", files: [] as string[] }
                : await store.put(files);
        const manifest = {
            version: options.version,
            line,
            tag,
            channel: channel.name,
            configHash: lock.configHash,
            commitSha,
            ephemeral,
            store: store.id,
            digest: ref.digest,
            files: ref.files,
        };
        await writeFile(
            path.join(out, "hatsu.artifacts.json"),
            `${JSON.stringify(manifest, null, 4)}\n`,
            "utf8",
        );

        console.log(
            JSON.stringify(
                {
                    version: options.version,
                    line,
                    tag,
                    channel: channel.name,
                    store: store.id,
                    out,
                    digest: ref.digest,
                    files: ref.files,
                    commands: builds.map((build) => build.argv),
                    adapterBuilds,
                },
                null,
                4,
            ),
        );
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
