import path from "node:path";
import { Git } from "@hatsu-js/adapters-git";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { channelOf, publishTargets, type Problems } from "@hatsu-js/core";
import { BuiltinManifestSync } from "@hatsu-js/manifest-sync";
import type { CommandRunner, Git as GitPort, ManifestSync } from "@hatsu-js/plugin-api";
import type { ReleaseConfig } from "@hatsu-js/schema";
import { OptimizedSystem } from "@omni-oss/system-interface";
import type { Command } from "@commander-js/extra-typings";
import { releaseInfo, tagName } from "./github.ts";
import { publishPreflightProblems } from "./publish.ts";
import { publishersFor } from "./publishers.ts";

export interface ResolvedDependency {
    readonly line: string;
    readonly version: string;
    readonly tag: string;
}

export interface PrCheckOptions {
    readonly branch: string;
    readonly inspect?: boolean;
    readonly publish?: boolean;
}

/**
 * Verify that every `dependsOn` driver line has its current manifest version tagged
 * and reachable as an ancestor of `commit`.
 */
export async function dependencyGitProblems(
    config: ReleaseConfig,
    line: string,
    commit: string,
    git: GitPort,
    manifests: ManifestSync,
): Promise<{ problems: Problems; resolved: ResolvedDependency[] }> {
    const group = config.versioning.groups[line];
    if (!group || group.role !== "driver" || !group.dependsOn?.length) {
        return { problems: [], resolved: [] };
    }

    const problems: Problems = [];
    const resolved: ResolvedDependency[] = [];
    const tags = new Set(await git.tags());

    for (const dep of group.dependsOn) {
        const depGroup = config.versioning.groups[dep];
        if (!depGroup || depGroup.role !== "driver") {
            problems.push(`${line}: dependency ${dep} is not a driver group`);
            continue;
        }
        let depVersion: string;
        try {
            const versions = await manifests.read([depGroup]);
            depVersion = versions[depGroup.versionSource ?? ""] ?? "";
        } catch (error) {
            problems.push(
                `${line}: dependency ${dep}: ${error instanceof Error ? error.message : String(error)}`,
            );
            continue;
        }
        if (!depVersion) {
            problems.push(
                `${line}: dependency ${dep} version source ${depGroup.versionSource ?? "(none)"} was not found`,
            );
            continue;
        }

        const depTag = tagName(config, dep, depVersion);
        if (!tags.has(depTag)) {
            problems.push(
                `${line}: dependency ${dep} is at ${depVersion}, which has no release tag ${depTag}`,
            );
            continue;
        }

        let depTagCommit: string;
        try {
            depTagCommit = await git.revParse(`${depTag}^{commit}`);
        } catch {
            problems.push(`${line}: dependency tag ${depTag} does not resolve to a commit`);
            continue;
        }
        if (!(await git.isAncestor(depTagCommit, commit))) {
            problems.push(`${line}: dependency tag ${depTag} is not an ancestor of ${commit}`);
            continue;
        }

        resolved.push({ line: dep, version: depVersion, tag: depTag });
    }

    return { problems, resolved };
}

/**
 * Verify that every resolved dependency line has been published on all of its
 * inspectable publishers (npm, OCI, GitHub Release, etc.).
 */
export async function dependencyPublishProblems(
    config: ReleaseConfig,
    line: string,
    resolved: readonly ResolvedDependency[],
    runner: CommandRunner,
): Promise<Problems> {
    if (!config.publish?.enabled || resolved.length === 0) return [];
    const problems: Problems = [];

    for (const dep of resolved) {
        const depChannel = channelOf(dep.version, config.channels);
        if (!depChannel) {
            problems.push(
                `${line}: dependency ${dep.line}@${dep.version} is not on a registered channel`,
            );
            continue;
        }
        const publishers = publishersFor(config, runner, dep.line);
        for (const publisher of publishers) {
            const targets = publishTargets(dep.version, depChannel, publisher.id);
            if (targets.length === 0) continue;
            const ctx = {
                config,
                line: dep.line,
                tag: dep.tag,
                version: dep.version,
                channel: depChannel,
                dryRun: true,
            };
            try {
                if (targets.includes(dep.version)) {
                    if (!publisher.capabilities.inspect || !publisher.inspect) continue;
                    const result = await publisher.inspect(ctx, dep.version);
                    if (!result.complete) {
                        const detail = result.problems.join("; ");
                        problems.push(
                            `${line}: dependency ${dep.line}@${dep.version} is not published (${publisher.id}: ${detail})`,
                        );
                    }
                } else {
                    const states = await publisher.snapshot(ctx, targets);
                    const missing = targets.filter((target) => {
                        const state = states[target];
                        return !state?.exists || state.version !== dep.version;
                    });
                    if (missing.length > 0) {
                        problems.push(
                            `${line}: dependency ${dep.line}@${dep.version} is not published (${publisher.id}: targets not at ${dep.version}: ${missing.join(", ")})`,
                        );
                    }
                }
            } catch (error) {
                problems.push(
                    `${line}: dependency ${dep.line}@${dep.version} inspect failed (${publisher.id}: ${error instanceof Error ? error.message : String(error)})`,
                );
            }
        }
    }

    return problems;
}

export async function runPrCheckCommand(_program: Command, options: PrCheckOptions): Promise<void> {
    const root = process.cwd();
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const info = releaseInfo(lock.config, options.branch);
        if (!info) {
            console.log(
                JSON.stringify({ branch: options.branch, release: null, problems: [] }, null, 4),
            );
            return;
        }

        const group = lock.config.versioning.groups[info.line];
        if (!group || group.role !== "driver") {
            console.log(
                JSON.stringify({ branch: options.branch, release: info, problems: [] }, null, 4),
            );
            return;
        }

        const runner = new NodeCommandRunner();
        const problems: Problems = [];
        let skipped: readonly string[] = [];

        if (group.dependsOn?.length) {
            const git = new Git(runner);
            const system = await OptimizedSystem.create();
            const manifests = new BuiltinManifestSync({ system });
            const head = await git.head();

            const gitCheck = await dependencyGitProblems(
                lock.config,
                info.line,
                head,
                git,
                manifests,
            );
            problems.push(...gitCheck.problems);
            if (options.inspect && gitCheck.resolved.length > 0) {
                problems.push(
                    ...(await dependencyPublishProblems(
                        lock.config,
                        info.line,
                        gitCheck.resolved,
                        runner,
                    )),
                );
            }
        }

        if (options.publish !== false && lock.config.publish?.enabled) {
            const channel = channelOf(info.version, lock.config.channels);
            if (!channel) {
                problems.push(`${info.version} is not on a registered channel`);
            } else {
                const preflight = await publishPreflightProblems(
                    lock.config,
                    info.line,
                    info.version,
                    channel,
                    runner,
                    root,
                );
                problems.push(...preflight.problems);
                skipped = preflight.skipped;
            }
        }

        console.log(
            JSON.stringify(
                {
                    branch: options.branch,
                    release: info,
                    problems,
                    ...(skipped.length > 0 ? { skipped } : {}),
                },
                null,
                4,
            ),
        );
        if (problems.length > 0) {
            for (const problem of problems) console.error(problem);
            process.exitCode = 1;
        }
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
