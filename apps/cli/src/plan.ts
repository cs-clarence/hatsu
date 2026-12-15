import path from "node:path";
import { BuiltinManifestSync } from "@hatsu-js/manifest-sync";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { Git } from "@hatsu-js/adapters-git";
import { GitHubCiRuntime } from "@hatsu-js/adapters-github";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import {
    channelOf,
    compareSemver,
    formatPlanReport,
    isScheduledChannel,
    isSnapshotChannel,
    planVersion,
    skipLinePlan,
    triggerMatches,
    type CommitSummary,
    type PlanSkipReason,
    type Problems,
    type SkippedLinePlan,
} from "@hatsu-js/core";
import type { VersionEngine } from "@hatsu-js/plugin-api";
import type { VersionGroup } from "@hatsu-js/schema";
import { OptimizedSystem } from "@omni-oss/system-interface";
import type { Command } from "@commander-js/extra-typings";
import { engineFor } from "./engine.ts";
import { lineTags } from "./lines.ts";

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export interface PlanCommandOptions {
    readonly channel: string;
    readonly line?: string;
    readonly mode?: "auto" | "explicit";
    readonly base?: string;
    readonly timestamp?: string;
    readonly since?: string;
}

export function formatUtcTimestamp(date = new Date()): string {
    const pad = (value: number) => String(value).padStart(2, "0");
    return (
        String(date.getUTCFullYear()) +
        pad(date.getUTCMonth() + 1) +
        pad(date.getUTCDate()) +
        pad(date.getUTCHours()) +
        pad(date.getUTCMinutes()) +
        pad(date.getUTCSeconds())
    );
}

interface LinePlan {
    readonly line: string;
    readonly version: string;
    readonly base: string;
    readonly previousTag: string | null;
    readonly kind: string;
    readonly channel: string;
    readonly counter: string | null;
    readonly commitSha?: string;
}

async function tryReadCurrentVersion(
    manifests: BuiltinManifestSync,
    group: VersionGroup,
): Promise<string | null> {
    try {
        const versions = await manifests.read([group]);
        return versions[group.versionSource ?? ""] ?? null;
    } catch {
        return null;
    }
}

async function tryReadHeadCommit(git: Git): Promise<CommitSummary | null> {
    try {
        const commit = await git.readCommit("HEAD");
        const subject = commit.message.split(/\r?\n/, 1)[0]?.trim() ?? "";
        return { sha: commit.hash, subject };
    } catch {
        return null;
    }
}

async function tryCommitCount(git: Git, baseRef: string | null): Promise<number | null> {
    try {
        return await git.commitCount(baseRef, "HEAD");
    } catch {
        return null;
    }
}

export async function runPlanCommand(
    _program: Command,
    options: PlanCommandOptions,
): Promise<void> {
    const root = process.cwd();
    const lock = await readLock(path.join(root, LOCK_FILE));
    const channel = lock.config.channels.find((entry) => entry.name === options.channel);
    if (!channel) {
        console.error(`unknown channel: ${options.channel}`);
        process.exitCode = 1;
        return;
    }
    if ((options.mode ?? "auto") === "explicit" && !options.base) {
        console.error("--mode explicit requires --base <version>");
        process.exitCode = 1;
        return;
    }

    const entries = options.line
        ? (() => {
              const selected = lock.config.versioning.groups[options.line];
              if (!selected || selected.role !== "driver") {
                  console.error(`unknown driver line: ${options.line}`);
                  process.exitCode = 1;
                  return null;
              }
              return [[options.line, selected] as const];
          })()
        : Object.entries(lock.config.versioning.groups);
    if (!entries) return;

    const runner = new NodeCommandRunner();
    const git = new Git(runner);
    let engine: VersionEngine;
    try {
        engine = engineFor(lock.config, runner);
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
        return;
    }
    const system = await OptimizedSystem.create();
    const manifests = new BuiltinManifestSync({ system });
    const tags = await git.tags();
    const headCommit = await tryReadHeadCommit(git);
    const head =
        isSnapshotChannel(channel) || isScheduledChannel(channel)
            ? (headCommit?.sha ?? (await git.head()))
            : headCommit?.sha;
    const timestamp = isSnapshotChannel(channel)
        ? (options.timestamp ?? formatUtcTimestamp())
        : undefined;
    let sinceSha: string | undefined;
    if (options.since) {
        try {
            sinceSha = await git.revParse(`${options.since}^{commit}`);
        } catch {
            sinceSha = options.since;
        }
    }
    const plans: LinePlan[] = [];
    const skipped: SkippedLinePlan[] = [];
    const problems: Problems = [];

    const recordSkip = async (input: {
        readonly line: string;
        readonly group: VersionGroup;
        readonly reason: PlanSkipReason;
        readonly current?: string | null;
        readonly latestTag: string | null;
        readonly latestVersion: string | null;
        readonly baseRef: string | null;
    }): Promise<void> => {
        const current =
            input.current !== undefined
                ? input.current
                : await tryReadCurrentVersion(manifests, input.group);
        const commitsSinceBase = await tryCommitCount(git, input.baseRef);
        skipped.push(
            skipLinePlan({
                line: input.line,
                channel: channel.name,
                reason: input.reason,
                current,
                latestTag: input.latestTag,
                latestVersion: input.latestVersion,
                baseRef: input.baseRef,
                commitsSinceBase,
                lastCommit: headCommit,
            }),
        );
    };

    for (const [line, group] of entries) {
        if (group.role !== "driver") continue;
        if (!group.trigger) {
            problems.push(`${line}: a driver needs a trigger`);
            continue;
        }

        const lineTagList = lineTags(group, tags, line).sort((left, right) =>
            compareSemver(left.version, right.version),
        );
        const last = lineTagList.at(-1);
        const lastChannelTag = isScheduledChannel(channel)
            ? lineTagList
                  .filter(
                      (entry) =>
                          channelOf(entry.version, lock.config.channels)?.name === channel.name,
                  )
                  .at(-1)
            : undefined;
        let baselineSha = sinceSha;
        if (!baselineSha && lastChannelTag) {
            try {
                baselineSha = await git.revParse(`${lastChannelTag.tag}^{commit}`);
            } catch {
                baselineSha = undefined;
            }
        }
        const effectiveBaseRef = baselineSha ?? last?.tag ?? null;

        if (group.channels && !group.channels.includes(channel.name)) {
            await recordSkip({
                line,
                group,
                reason: "channel-excluded",
                latestTag: last?.tag ?? null,
                latestVersion: last?.version ?? null,
                baseRef: effectiveBaseRef,
            });
            continue;
        }

        const skipIfUnchanged = channel.skipIfUnchanged !== false;
        if (
            (options.mode ?? "auto") === "auto" &&
            isScheduledChannel(channel) &&
            skipIfUnchanged &&
            baselineSha &&
            head &&
            baselineSha === head
        ) {
            await recordSkip({
                line,
                group,
                reason: "no-commits-since-baseline",
                latestTag: last?.tag ?? null,
                latestVersion: last?.version ?? null,
                baseRef: baselineSha,
            });
            continue;
        }
        if ((options.mode ?? "auto") === "auto" && group.trigger.from === "paths") {
            if (!isScheduledChannel(channel) || skipIfUnchanged) {
                const baseRef = effectiveBaseRef ?? EMPTY_TREE;
                const changed = await git.changes(baseRef, "HEAD");
                if (
                    !triggerMatches(
                        group.trigger,
                        changed.map((file) => file.path),
                    )
                ) {
                    await recordSkip({
                        line,
                        group,
                        reason: "no-matching-changes",
                        latestTag: last?.tag ?? null,
                        latestVersion: last?.version ?? null,
                        baseRef: effectiveBaseRef,
                    });
                    continue;
                }
            }
        }
        if ((options.mode ?? "auto") === "auto" && group.trigger.from === "manual") {
            await recordSkip({
                line,
                group,
                reason: "manual-trigger",
                latestTag: last?.tag ?? null,
                latestVersion: last?.version ?? null,
                baseRef: effectiveBaseRef,
            });
            continue;
        }

        let current: string;
        try {
            const versions = await manifests.read([group]);
            current = versions[group.versionSource ?? ""] ?? "";
        } catch (error) {
            problems.push(`${line}: ${error instanceof Error ? error.message : String(error)}`);
            continue;
        }
        if (!current) {
            problems.push(
                `${line}: version source ${group.versionSource ?? "(none)"} was not found`,
            );
            continue;
        }

        const detected =
            (options.mode ?? "auto") === "explicit"
                ? null
                : await engine.detect({ config: lock.config, line }, channel);
        const result = planVersion({
            channel,
            channels: lock.config.channels,
            tags: lineTagList.map((entry) => entry.version),
            detected,
            explicit: options.mode === "explicit" ? options.base : null,
            current,
            snapshot:
                isSnapshotChannel(channel) && timestamp ? { timestamp, sha: head } : undefined,
        });
        if (!result.plan) {
            if (result.problems.length > 0) {
                problems.push(...result.problems.map((problem) => `${line}: ${problem}`));
            } else {
                await recordSkip({
                    line,
                    group,
                    reason: "no-releasable-commits",
                    current,
                    latestTag: last?.tag ?? null,
                    latestVersion: last?.version ?? null,
                    baseRef: effectiveBaseRef,
                });
            }
            continue;
        }
        plans.push({
            line,
            version: result.plan.version,
            base: result.plan.base,
            previousTag: last?.tag ?? null,
            kind: result.plan.kind,
            channel: channel.name,
            counter: result.plan.counter?.toString() ?? null,
            ...(isSnapshotChannel(channel) && head ? { commitSha: head } : {}),
        });
    }

    console.log(JSON.stringify({ plans, skipped, problems }, null, 4));
    for (const entry of skipped) {
        console.error(entry.message);
    }
    const report = formatPlanReport({ plans, skipped, problems });
    if (report) {
        await new GitHubCiRuntime().summary(report);
    }
    if (problems.length > 0) {
        for (const problem of problems) console.error(problem);
        process.exitCode = 1;
    }
}
