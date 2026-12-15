import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { renderGitHubPrNotesTemplate } from "@hatsu-js/adapters-git-cliff";
import { Git } from "@hatsu-js/adapters-git";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import {
    channelOf,
    channelProblems,
    compareSemver,
    planChangelogRange,
    prependChangelog,
    type Problems,
} from "@hatsu-js/core";
import { BuiltinManifestSync } from "@hatsu-js/manifest-sync";
import type { BundleEnvelope } from "@hatsu-js/plugin-api";
import { OptimizedSystem } from "@omni-oss/system-interface";
import type { Command } from "@commander-js/extra-typings";
import { engineFor } from "./engine.ts";
import { branchName, commitMessage as renderCommitMessage, tagName } from "./github.ts";
import { driverNames, groupsForLine, lineTags } from "./lines.ts";
import { renderReleasePrBody } from "./pr-body.ts";

export interface PrepareCommandOptions {
    readonly version: string;
    readonly line?: string;
    readonly channel?: string;
    readonly outDir?: string;
}

function sha256(content: Buffer | string): string {
    return createHash("sha256").update(content).digest("hex");
}

async function fileHash(file: string): Promise<string> {
    return sha256(await readFile(file));
}

export async function runPrepareCommand(
    program: Command,
    options: PrepareCommandOptions,
): Promise<void> {
    const root = process.cwd();
    const problems: Problems = [];
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const drivers = driverNames(lock.config);
        const line = options.line ?? (drivers.length === 1 ? drivers[0]! : undefined);
        if (!line) {
            throw new Error(
                `cannot choose a line; specify --line (drivers: ${drivers.join(", ") || "none"})`,
            );
        }
        const groups = groupsForLine(lock.config, line);
        if (!groups) throw new Error(`${line} is not a driver group`);

        const channel = options.channel
            ? lock.config.channels.find((entry) => entry.name === options.channel)
            : channelOf(options.version, lock.config.channels);
        if (!channel) {
            throw new Error(`unknown or unregistered channel for ${options.version}`);
        }
        problems.push(...channelProblems(options.version, lock.config.channels));

        const runner = new NodeCommandRunner();
        const git = new Git(runner);
        const engine = engineFor(lock.config, runner);
        const system = await OptimizedSystem.create();
        const manifests = new BuiltinManifestSync({ system, runner });
        const tags = await git.tags();
        const lineTagList = lineTags(groups[0]!, tags, line)
            .sort((left, right) => compareSemver(left.version, right.version))
            .map((entry) => entry.version);

        if (program.getOptionValue("dryRun") === true) {
            const changes: string[] = [];
            for (const group of groups) {
                changes.push(...(await manifests.check(group, options.version)));
            }
            console.log(
                JSON.stringify(
                    { line, version: options.version, channel: channel.name, changes, problems },
                    null,
                    4,
                ),
            );
            if (problems.length > 0) process.exitCode = 1;
            return;
        }

        if (problems.length > 0) {
            for (const problem of problems) console.error(problem);
            process.exitCode = 1;
            return;
        }

        const baseSha = await git.head();
        const changed: string[] = [];
        const notes: { label?: string; content: string }[] = [];
        let previousVersion: string | undefined;
        for (const group of groups) {
            changed.push(...(await manifests.write(group, options.version)));
            if (!group.changelog) continue;
            const range = planChangelogRange({
                version: options.version,
                channel,
                channels: lock.config.channels,
                tags: lineTagList,
                rollup: group.changelog.rollup,
            });
            const skipTags = range.skipVersions.map((version) =>
                tagName(lock.config, line, version),
            );
            if (!previousVersion && range.from) previousVersion = range.from;
            let content: string;
            try {
                content = await engine.changelog(
                    { config: lock.config, line, cwd: root },
                    range,
                    group.changelog.scope,
                    { skipTags },
                );
            } catch (error) {
                problems.push(
                    `${group.changelog.path}: ${error instanceof Error ? error.message : String(error)}`,
                );
                continue;
            }
            const branch = branchName(lock.config, line, options.version);
            let prNotes = content;
            const previousTag = range.from ? tagName(lock.config, line, range.from) : null;
            if (lock.config.repository.forge === "github") {
                try {
                    prNotes = await engine.changelog(
                        { config: lock.config, line, cwd: root },
                        range,
                        group.changelog.scope,
                        {
                            bodyTemplate: renderGitHubPrNotesTemplate(
                                lock.config,
                                branch,
                                previousTag,
                            ),
                            skipTags,
                        },
                    );
                } catch {
                    prNotes = content;
                }
            }
            notes.push({ label: group.changelog.path, content: prNotes });
            const targets = [group.changelog.path, ...(group.changelog.also ?? [])];
            for (const target of targets) {
                const targetPath = path.join(root, target);
                await system.fs.createDirectory(path.dirname(targetPath), {
                    recursive: true,
                });
                let existing: string | null = null;
                try {
                    existing = await system.fs.readFileAsString(targetPath);
                } catch {
                    existing = null;
                }
                await system.fs.writeStringToFile(targetPath, prependChangelog(existing, content));
                changed.push(target);
            }
        }

        if (problems.length > 0) {
            for (const problem of problems) console.error(problem);
            process.exitCode = 1;
            return;
        }
        if (changed.length === 0) throw new Error("prepare produced no changed files");

        const outDir = path.resolve(root, options.outDir ?? ".hatsu");
        await system.fs.createDirectory(outDir, { recursive: true });
        const bodyPath = path.join(outDir, "pr-body.md");
        const body = renderReleasePrBody({
            config: lock.config,
            line,
            version: options.version,
            previousVersion,
            tag: tagName(lock.config, line, options.version),
            branch: branchName(lock.config, line, options.version),
            channel,
            baseSha,
            changedFiles: changed,
            notes,
        });
        await system.fs.writeStringToFile(bodyPath, body);

        const commitMessage = renderCommitMessage(lock.config, line, options.version);
        const head = await git.commit(commitMessage, changed);
        const bundlePath = path.join(outDir, "release.bundle");
        await git.bundle("HEAD", bundlePath);

        const envelope: BundleEnvelope = {
            apiVersion: 1,
            configHash: lock.configHash,
            version: options.version,
            line,
            channel: channel.name,
            head,
            parent: baseSha,
            bodySha256: sha256(body),
            bundleSha256: await fileHash(bundlePath),
            files: changed,
        };
        const envelopePath = path.join(outDir, "hatsu.bundle.json");
        await system.fs.writeStringToFile(envelopePath, `${JSON.stringify(envelope, null, 4)}\n`);

        console.log(
            JSON.stringify(
                {
                    line,
                    version: options.version,
                    channel: channel.name,
                    head,
                    parent: baseSha,
                    changed,
                    bundle: path.relative(root, bundlePath),
                    envelope: path.relative(root, envelopePath),
                    body: path.relative(root, bodyPath),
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
