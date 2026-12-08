import path from "node:path";
import { BuiltinManifestSync } from "@hatsu-js/manifest-sync";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { CocogittoEngine } from "@hatsu-js/adapters-cocogitto";
import { Git } from "@hatsu-js/adapters-git";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { compareSemver, planVersion, triggerMatches, type Problems } from "@hatsu-js/core";
import type { VersionGroup } from "@hatsu-js/schema";
import { OptimizedSystem } from "@omni-oss/system-interface";
import type { Command } from "@commander-js/extra-typings";

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export interface PlanCommandOptions {
    readonly channel: string;
    readonly mode?: "auto" | "explicit";
    readonly base?: string;
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function versionPattern(template: string): RegExp {
    const escaped = escapeRegex(template)
        .replaceAll("\\{\\{version\\}\\}", "(?<version>\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)")
        .replaceAll("\\{\\{X.Y\\}\\}", "\\d+\\.\\d+")
        .replaceAll("\\{\\{X\\}\\}", "\\d+")
        .replaceAll("\\{\\{package\\}\\}", ".*")
        .replaceAll("\\{\\{channel\\}\\}", ".*");
    return new RegExp(`^${escaped}$`);
}

function lineTags(
    group: VersionGroup,
    tags: readonly string[],
): { tag: string; version: string }[] {
    if (!group.tag) return [];
    const pattern = versionPattern(group.tag);
    return tags.flatMap((tag) => {
        const match = pattern.exec(tag);
        const version = match?.groups?.version;
        return version ? [{ tag, version }] : [];
    });
}

interface LinePlan {
    readonly line: string;
    readonly version: string;
    readonly base: string;
    readonly kind: string;
    readonly channel: string;
    readonly counter: string | null;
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

    const runner = new NodeCommandRunner();
    const git = new Git(runner);
    const engine = new CocogittoEngine(runner);
    const system = await OptimizedSystem.create();
    const manifests = new BuiltinManifestSync({ system });
    const tags = await git.tags();
    const plans: LinePlan[] = [];
    const problems: Problems = [];

    for (const [line, group] of Object.entries(lock.config.versioning.groups)) {
        if (group.role !== "driver") continue;
        if (!group.trigger) {
            problems.push(`${line}: a driver needs a trigger`);
            continue;
        }
        if (group.channels && !group.channels.includes(channel.name)) continue;

        const lineTagList = lineTags(group, tags).sort((left, right) =>
            compareSemver(left.version, right.version),
        );
        const last = lineTagList.at(-1);
        if ((options.mode ?? "auto") === "auto" && group.trigger.from === "paths") {
            const changed = await git.changes(last?.tag ?? EMPTY_TREE, "HEAD");
            if (
                !triggerMatches(
                    group.trigger,
                    changed.map((file) => file.path),
                )
            )
                continue;
        }
        if ((options.mode ?? "auto") === "auto" && group.trigger.from === "manual") continue;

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
        });
        if (!result.plan) {
            problems.push(...result.problems.map((problem) => `${line}: ${problem}`));
            continue;
        }
        plans.push({
            line,
            version: result.plan.version,
            base: result.plan.base,
            kind: result.plan.kind,
            channel: channel.name,
            counter: result.plan.counter?.toString() ?? null,
        });
    }

    console.log(JSON.stringify({ plans, problems }, null, 4));
    if (problems.length > 0) process.exitCode = 1;
}
