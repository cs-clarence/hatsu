import path from "node:path";
import { BuiltinManifestSync } from "@hatsu-js/manifest-sync";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { Git } from "@hatsu-js/adapters-git";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import {
    channelOf,
    ciVerdict,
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
    readonly tag: string;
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

        const { line, version } = findLine(config, options.tag);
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

        const channel = channelOf(version, config.channels);
        if (!channel) problems.push(`${version} is not on a registered channel`);

        const head = await git.head();
        const commit = options.sha ?? head;
        if (options.sha && head !== commit) {
            problems.push(`checked-out HEAD ${head} does not match requested --sha ${commit}`);
        }
        const tagCommit = await git.revParse(`${options.tag}^{commit}`);
        if (tagCommit !== commit) {
            problems.push(`tag ${options.tag} points at ${tagCommit}, not ${commit}`);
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

        const tags = await git.tags();
        const lineVersions = lineTags(groups[0]!, tags, line).map((entry) => `v${entry.version}`);
        problems.push(...regressionProblems(version, lineVersions, config.channels));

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
                    tag: options.tag,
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
