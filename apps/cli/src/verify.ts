import path from "node:path";
import { BuiltinManifestSync } from "@hatsu-js/manifest-sync";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { Git } from "@hatsu-js/adapters-git";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import {
    channelOf,
    ciVerdict,
    isScheduledChannel,
    regressionProblems,
    versionAgreement,
    type Problems,
} from "@hatsu-js/core";
import { OptimizedSystem } from "@omni-oss/system-interface";
import type { ReleaseConfig } from "@hatsu-js/schema";
import type { Command } from "@commander-js/extra-typings";
import { dependencyGitProblems } from "./dependencies.ts";
import { githubForge, tagName } from "./github.ts";
import { driverNames, groupsForLine, lineTags } from "./lines.ts";

export interface VerifyCommandOptions {
    readonly tag?: string;
    readonly channel?: string;
    readonly sha?: string;
    readonly version?: string;
    readonly line?: string;
}

interface ReleaseLine {
    readonly line: string;
    readonly version: string;
}

function findLine(config: ReleaseConfig, tag: string): ReleaseLine {
    let found: ReleaseLine | null = null;
    for (const line of driverNames(config)) {
        const group = config.versioning.groups[line];
        if (!group) continue;
        const matches = lineTags(group, [tag], line);
        if (matches.length === 0) continue;
        if (found) throw new Error(`tag ${tag} matches more than one driver line`);
        found = { line, version: matches[0]!.version };
    }
    if (!found) throw new Error(`tag ${tag} does not match a driver tag template`);
    return found;
}

export async function runVerifyCommand(
    program: Command,
    options: VerifyCommandOptions,
): Promise<void> {
    const root = process.cwd();
    const problems: Problems = [];
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const config = lock.config;
        const runner = new NodeCommandRunner();
        const git = new Git(runner);
        const head = await git.head();
        const commit = options.sha ?? head;
        if (options.sha && head !== commit) {
            problems.push(`checked-out HEAD ${head} does not match requested --sha ${commit}`);
        }

        let line: string;
        let version: string | null;
        let channel: ReturnType<typeof channelOf>;
        const commitMode = !options.tag;

        if (options.tag) {
            const found = findLine(config, options.tag);
            line = found.line;
            version = found.version;
            if (options.version && options.version !== version) {
                problems.push(
                    `requested version ${options.version} does not match tag ${options.tag} (${version})`,
                );
            }
            if (options.line && options.line !== line) {
                problems.push(
                    `requested line ${options.line} does not match tag ${options.tag} (${line})`,
                );
            }
            const expected = tagName(config, line, version);
            if (expected !== options.tag) {
                problems.push(`tag ${options.tag} is not ${expected} for ${line} ${version}`);
            }
            channel = channelOf(version, config.channels);
            if (!channel) problems.push(`${version} is not on a registered channel`);
            const tagCommit = await git.revParse(`${options.tag}^{commit}`);
            if (tagCommit !== commit) {
                problems.push(`tag ${options.tag} points at ${tagCommit}, not ${commit}`);
            }
        } else {
            if (!options.channel) {
                throw new Error("specify either --tag <tag> or --channel <name>");
            }
            const drivers = driverNames(config);
            const selectedLine = options.line ?? (drivers.length === 1 ? drivers[0] : undefined);
            if (!selectedLine) {
                throw new Error(
                    `cannot choose a line; specify --line (drivers: ${drivers.join(", ") || "none"})`,
                );
            }
            line = selectedLine;
            version = options.version ?? null;
            channel = config.channels.find((entry) => entry.name === options.channel) ?? null;
            if (!channel) {
                problems.push(`unknown channel: ${options.channel}`);
            } else if (!isScheduledChannel(channel)) {
                problems.push(
                    `commit-mode verify without --tag is only allowed for scheduled channels (${channel.name} uses trigger "${channel.trigger}")`,
                );
            }
            if (version && channel) {
                const versionChannel = channelOf(version, config.channels);
                if (versionChannel?.name !== channel.name) {
                    problems.push(`${version} does not belong to channel ${channel.name}`);
                }
            }
        }

        const base = config.repository.baseBranch;
        let onBase = false;
        try {
            onBase = await git.isAncestor(commit, `origin/${base}`);
        } catch {
            try {
                onBase = await git.isAncestor(commit, base);
            } catch {
                onBase = false;
            }
        }
        if (!onBase) problems.push(`${commit} is not on ${base}`);

        const groups = groupsForLine(config, line);
        if (!groups) throw new Error(`${line} is not a driver group`);
        const system = await OptimizedSystem.create();
        const manifests = new BuiltinManifestSync({ system });
        if (!commitMode && version) {
            const versions = await manifests.read(groups);
            problems.push(
                ...versionAgreement(
                    version,
                    Object.entries(versions).map(([file, current]) => ({
                        path: file,
                        version: current,
                    })),
                ),
            );
        }

        if (version) {
            const tags = await git.tags();
            const lineVersions = lineTags(groups[0]!, tags, line).map(
                (entry) => `v${entry.version}`,
            );
            problems.push(...regressionProblems(version, lineVersions, config.channels));
        }

        const depCheck = await dependencyGitProblems(config, line, commit, git, manifests);
        problems.push(...depCheck.problems);

        const required = config.tagging?.requiredChecks ?? [];
        if (required.length > 0) {
            const verdict = ciVerdict(await githubForge(config, runner).checks(commit), required);
            if (verdict !== "passed") {
                problems.push(`required checks are ${verdict} on ${commit}`);
            }
        }

        const dryRun = program.getOptionValue("dryRun") === true;
        for (const command of config.publish?.verify ?? []) {
            if (dryRun) {
                console.log(`would run: ${command.join(" ")}`);
                continue;
            }
            const result = await runner.run(command, { cwd: root });
            if (result.code !== 0) {
                problems.push(
                    `verify command failed (${result.code}): ${command.join(" ")}: ${result.stderr.trim()}`,
                );
            }
        }

        console.log(
            JSON.stringify(
                {
                    tag: options.tag ?? null,
                    line,
                    version,
                    channel: channel?.name ?? null,
                    commit,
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
