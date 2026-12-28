import { readFile } from "node:fs/promises";
import path from "node:path";
import { CiArtifactStore, DirArtifactStore } from "@hatsu-js/artifact-store";
import { Git } from "@hatsu-js/adapters-git";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import {
    channelOf,
    ciVerdict,
    compareSemver,
    completeness,
    isScheduledChannel,
    isSnapshotChannel,
    isStable,
    ledgerProblems,
    planPublish,
    publishTargets,
    type AbandonedRelease,
    type Problems,
} from "@hatsu-js/core";
import { BuiltinManifestSync } from "@hatsu-js/manifest-sync";
import type { CommandRunner, PublishContext, Publisher } from "@hatsu-js/plugin-api";
import type { Channel, ReleaseConfig } from "@hatsu-js/schema";
import { OptimizedSystem } from "@omni-oss/system-interface";
import type { Command } from "@commander-js/extra-typings";
import { dependencyGitProblems, dependencyPublishProblems } from "./dependencies.ts";
import { githubForge, tagName } from "./github.ts";
import { driverNames, lineTags } from "./lines.ts";
import { publishersFor } from "./publishers.ts";

export interface PublishCommandOptions {
    readonly version: string;
    readonly line?: string;
    readonly tag?: string;
    readonly channel?: string;
    readonly artifacts: string;
    readonly publisher?: string;
    readonly expectedDigest?: string;
}

interface ArtifactManifest {
    readonly version?: unknown;
    readonly line?: unknown;
    readonly tag?: unknown;
    readonly channel?: unknown;
    readonly configHash?: unknown;
    readonly commitSha?: unknown;
    readonly ephemeral?: unknown;
    readonly store?: unknown;
    readonly digest?: unknown;
    readonly files?: unknown;
}

export interface ManifestCheckResult {
    readonly problems: Problems;
    readonly commitSha?: string;
    readonly ephemeral: boolean;
}

export async function checkArtifactManifest(
    artifacts: string,
    version: string,
    line: string,
    channel: Channel,
    configHash: string,
    storeId: string,
    expectedDigest?: string,
): Promise<ManifestCheckResult> {
    try {
        const raw = JSON.parse(
            await readFile(path.join(artifacts, "hatsu.artifacts.json"), "utf8"),
        ) as ArtifactManifest;
        const problems: Problems = [];
        if (raw.version !== version)
            problems.push(`artifact manifest is for ${String(raw.version)}`);
        if (raw.line !== line) problems.push(`artifact manifest is for line ${String(raw.line)}`);
        const scheduled = isScheduledChannel(channel);
        if (scheduled) {
            if (raw.channel !== channel.name) {
                problems.push(
                    `scheduled artifact manifest must declare channel "${channel.name}" (got ${String(raw.channel)})`,
                );
            }
            if (raw.configHash !== configHash) {
                problems.push(
                    "scheduled artifact manifest configHash is missing or does not match hatsu.config.lock.json",
                );
            }
            if (raw.ephemeral !== true) {
                problems.push("scheduled artifact manifest must set ephemeral: true");
            }
        } else {
            if (raw.channel !== undefined && raw.channel !== channel.name) {
                problems.push(`artifact manifest is for channel ${String(raw.channel)}`);
            }
            if (raw.configHash !== undefined && raw.configHash !== configHash) {
                problems.push("artifact manifest configHash does not match hatsu.config.lock.json");
            }
            if (raw.ephemeral === true) {
                problems.push(
                    `ephemeral artifact manifest is not allowed for non-scheduled channel ${channel.name}`,
                );
            }
        }
        const ephemeral = raw.ephemeral === true;
        if (
            (scheduled || ephemeral) &&
            (typeof raw.commitSha !== "string" || raw.commitSha.length === 0)
        ) {
            problems.push("ephemeral artifact manifest is missing commitSha");
        }
        if (typeof raw.digest !== "string" || raw.digest.length === 0) {
            problems.push("artifact manifest has no digest");
        } else if (expectedDigest && raw.digest !== expectedDigest) {
            problems.push(
                `artifact manifest digest ${raw.digest} does not match expected ${expectedDigest}`,
            );
        }
        if (!Array.isArray(raw.files)) {
            problems.push("artifact manifest has no files");
        } else if (raw.files.length === 0 && raw.digest !== "sha256:empty") {
            problems.push("artifact manifest has no files");
        }
        const commitSha = typeof raw.commitSha === "string" ? raw.commitSha : undefined;
        if (problems.length > 0) return { problems, commitSha, ephemeral };
        if ((raw.files as unknown[]).length === 0 && raw.digest === "sha256:empty") {
            return { problems: [], commitSha, ephemeral };
        }
        const store =
            storeId === "dir" ? new DirArtifactStore(artifacts) : new CiArtifactStore(artifacts);
        try {
            await store.get({
                digest: raw.digest as string,
                files: (raw.files as unknown[]).filter(
                    (file): file is string => typeof file === "string",
                ),
            });
        } catch (error) {
            problems.push(error instanceof Error ? error.message : String(error));
        }
        return { problems, commitSha, ephemeral };
    } catch {
        return {
            problems: ["artifact manifest hatsu.artifacts.json is missing or invalid"],
            ephemeral: false,
        };
    }
}

async function tagDate(runner: CommandRunner, tag: string, root: string): Promise<Date | null> {
    const result = await runner.run(["git", "log", "-1", "--format=%cI", tag], { cwd: root });
    if (result.code !== 0) return null;
    const value = new Date(result.stdout.trim());
    return Number.isNaN(value.getTime()) ? null : value;
}

export async function previousReleaseProblems(
    config: ReleaseConfig,
    line: string,
    version: string,
    channel: Channel,
    runner: CommandRunner,
    root = process.cwd(),
    now = new Date(),
    publishersOverride?: readonly Publisher[],
): Promise<Problems> {
    if (!config.publish?.enabled) return [];
    if (isSnapshotChannel(channel)) return [];
    if (!isStable(version)) return [];
    if (!(config.publish.checks?.previousRelease ?? true)) return [];
    const problems: Problems = [];
    const ledgerFile = config.publish.checks?.abandonmentFile;
    let ledger: AbandonedRelease[] = [];
    if (ledgerFile) {
        try {
            const raw = JSON.parse(await readFile(path.join(root, ledgerFile), "utf8")) as unknown;
            if (!Array.isArray(raw)) problems.push(`${ledgerFile} must contain an array`);
            else ledger = raw as AbandonedRelease[];
        } catch (error) {
            problems.push(
                `${ledgerFile}: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    }
    problems.push(...ledgerProblems(ledger));
    const abandoned = new Set(ledger.map((entry) => entry.version));
    const driver = config.versioning.groups[line];
    if (!driver) return problems;
    const since = config.publish.checks?.since;
    const previous = lineTags(driver, await new Git(runner).tags(), line)
        .map((entry) => entry.version)
        .filter(isStable)
        .filter((candidate) => !since || compareSemver(candidate, since) >= 0)
        .filter((candidate) => compareSemver(candidate, version) < 0)
        .filter((candidate) => !abandoned.has(candidate))
        .sort((left, right) => compareSemver(right, left))[0];
    if (!previous) return problems;

    const publishers = publishersOverride ?? publishersFor(config, runner, line);
    if (publishers.length === 0) return problems;
    const releaseProblems: string[] = [];
    for (const publisher of publishers) {
        if (!publisher.capabilities.inspect || !publisher.inspect) {
            releaseProblems.push(`${publisher.id} cannot inspect published releases`);
            continue;
        }
        const previousChannel = channelOf(previous, config.channels) ?? channel;
        const result = await publisher.inspect(
            {
                config,
                line,
                tag: tagName(config, line, previous),
                version: previous,
                channel: previousChannel,
                dryRun: true,
            },
            previous,
        );
        releaseProblems.push(...result.problems.map((problem) => `${publisher.id}: ${problem}`));
    }
    const missing = completeness(
        [
            {
                version: previous,
                complete: releaseProblems.length === 0,
                problems: releaseProblems,
            },
        ],
        ledger,
    );
    if (missing.length === 0) return problems;

    const detail = releaseProblems.length > 0 ? `: ${releaseProblems.join("; ")}` : "";
    const windowHours = config.publish.checks?.retryWindowHours ?? 48;
    const published = await tagDate(runner, tagName(config, line, previous), root);
    if (!published) {
        problems.push(
            `previous release ${previous} is incomplete${detail}; cannot determine when it was tagged`,
        );
        return problems;
    }
    const ageHours = (now.getTime() - published.getTime()) / 3_600_000;
    if (ageHours <= windowHours) {
        problems.push(
            `previous release ${previous} is incomplete${detail}; retry it within the ${windowHours}h window ending ${new Date(published.getTime() + windowHours * 3_600_000).toISOString()}`,
        );
    } else if (ledgerFile) {
        problems.push(
            `previous release ${previous} is incomplete${detail}; record { "version": "${previous}", "reason": "..." } in ${ledgerFile} to abandon it`,
        );
    } else {
        problems.push(
            `previous release ${previous} is incomplete${detail}; set publish.checks.abandonmentFile and record { "version": "${previous}", "reason": "..." } to abandon it`,
        );
    }
    return problems;
}

export interface PublishPreflightResult {
    readonly problems: Problems;
    readonly skipped: readonly string[];
}

function isCloudflarePagesAdapter(adapter: string): boolean {
    return adapter === "cloudflare-pages" || adapter === "builtin/cloudflare-pages";
}

function isNpmAdapter(adapter: string): boolean {
    return adapter === "npm" || adapter === "builtin/npm";
}

/**
 * Read-only preflight verifying that a planned release can publish before tagging.
 * Skips publishers whose read credentials are unavailable in unprivileged PR jobs.
 */
export async function publishPreflightProblems(
    config: ReleaseConfig,
    line: string,
    version: string,
    channel: Channel,
    runner: CommandRunner,
    root = process.cwd(),
    now = new Date(),
    env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<PublishPreflightResult> {
    if (!config.publish?.enabled) return { problems: [], skipped: [] };

    const configuredById = new Map(
        (config.publish.publishers ?? []).map((entry) => [entry.id, entry] as const),
    );
    const all = publishersFor(config, runner, line);
    const checkable: Publisher[] = [];
    const skipped: string[] = [];

    for (const publisher of all) {
        const entry = configuredById.get(publisher.id);
        if (
            entry &&
            isCloudflarePagesAdapter(entry.adapter) &&
            !(env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID)
        ) {
            skipped.push(
                `${publisher.id}: skipped (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID not set)`,
            );
            continue;
        }
        checkable.push(publisher);
    }

    if (checkable.length === 0) return { problems: [], skipped };

    const problems: Problems = [];
    problems.push(
        ...(await previousReleaseProblems(
            config,
            line,
            version,
            channel,
            runner,
            root,
            now,
            checkable,
        )),
    );

    const context: PublishContext = {
        config,
        line,
        tag: tagName(config, line, version),
        version,
        channel,
        dryRun: true,
    };

    for (const publisher of checkable) {
        const targets = publishTargets(version, channel, publisher.id);
        if (targets.length === 0) continue;

        try {
            const states = await publisher.snapshot(context, targets);
            const planned = planPublish({
                version,
                channel,
                publisherId: publisher.id,
                states,
            });
            problems.push(...planned.problems);
        } catch (error) {
            problems.push(
                `${publisher.id}: preflight snapshot failed (${error instanceof Error ? error.message : String(error)})`,
            );
        }

        const entry = configuredById.get(publisher.id);
        if (entry && isNpmAdapter(entry.adapter)) {
            const opts = (entry.options ?? {}) as {
                readonly provenance?: boolean;
                readonly registry?: string;
                readonly packages?: readonly { readonly name: string }[];
            };
            if (opts.provenance === true && Array.isArray(opts.packages)) {
                for (const pkg of opts.packages) {
                    const args = ["npm", "view", pkg.name, "version"];
                    if (opts.registry) args.push("--registry", opts.registry);
                    const result = await runner.run(args, { cwd: root });
                    if (result.code !== 0) {
                        const combined = `${result.stderr}\n${result.stdout}`;
                        if (/\bE404\b|\b404\b/i.test(combined)) {
                            problems.push(
                                `${publisher.id}: ${pkg.name} does not exist on npm yet; seed it with \`hatsu publisher init --publisher ${publisher.id}\` and configure Trusted Publishing before merging`,
                            );
                        } else {
                            const detail =
                                result.stderr.trim() ||
                                result.stdout.trim() ||
                                `exit ${result.code}`;
                            problems.push(
                                `${publisher.id}: failed to verify ${pkg.name} on npm (${detail})`,
                            );
                        }
                    }
                }
            }
        }
    }

    return { problems, skipped };
}

function resolveLine(
    config: ReleaseConfig,
    options: PublishCommandOptions,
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

export function commitShaProblems(commitSha: string | undefined, head: string): Problems {
    if (commitSha && commitSha !== head) {
        return [`artifact manifest commitSha ${commitSha} does not match checked-out HEAD ${head}`];
    }
    return [];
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
        const runner = new NodeCommandRunner();
        const manifestCheck = await checkArtifactManifest(
            artifacts,
            options.version,
            line,
            channel,
            lock.configHash,
            config.publish?.artifacts?.store ?? "ci",
            options.expectedDigest,
        );
        problems.push(...manifestCheck.problems);
        problems.push(
            ...(await previousReleaseProblems(config, line, options.version, channel, runner)),
        );
        const commitSha = manifestCheck.commitSha;
        if (commitSha) {
            const git = new Git(runner);
            problems.push(...commitShaProblems(commitSha, await git.head()));
        }
        if (isScheduledChannel(channel)) {
            const git = new Git(runner);
            if (commitSha) {
                const base = config.repository.baseBranch;
                let onBase = false;
                try {
                    onBase = await git.isAncestor(commitSha, `origin/${base}`);
                } catch {
                    try {
                        onBase = await git.isAncestor(commitSha, base);
                    } catch {
                        onBase = false;
                    }
                }
                if (!onBase) problems.push(`${commitSha} is not on ${base}`);
                const required = config.tagging?.requiredChecks ?? [];
                if (required.length > 0) {
                    const verdict = ciVerdict(
                        await githubForge(config, runner).checks(commitSha),
                        required,
                    );
                    if (verdict !== "passed") {
                        problems.push(`required checks are ${verdict} on ${commitSha}`);
                    }
                }
            }
            if (channel.tag !== true) {
                const ghTargets = (config.publish?.publishers ?? [])
                    .filter((publisher) => !publisher.groups || publisher.groups.includes(line))
                    .filter((publisher) => !options.publisher || publisher.id === options.publisher)
                    .filter(
                        (publisher) =>
                            (publisher.adapter === "github-release" ||
                                publisher.adapter === "builtin/github-release") &&
                            Boolean(channel.targets[publisher.id]),
                    );
                for (const publisher of ghTargets) {
                    problems.push(
                        `tagless scheduled channel "${channel.name}" cannot publish to GitHub Release publisher "${publisher.id}"; set tag: true on the channel`,
                    );
                }
            }
        }
        const driver = config.versioning.groups[line];
        if (driver?.role === "driver" && (driver.dependsOn?.length ?? 0) > 0) {
            const git = new Git(runner);
            const system = await OptimizedSystem.create();
            const manifests = new BuiltinManifestSync({ system });
            const depGit = await dependencyGitProblems(
                config,
                line,
                await git.head(),
                git,
                manifests,
            );
            problems.push(...depGit.problems);
            if (depGit.resolved.length > 0) {
                problems.push(
                    ...(await dependencyPublishProblems(config, line, depGit.resolved, runner)),
                );
            }
        }
        if (problems.length > 0) {
            console.log(
                JSON.stringify(
                    {
                        version: options.version,
                        line,
                        tag,
                        channel: channel.name,
                        publishers: [],
                        problems,
                    },
                    null,
                    4,
                ),
            );
            for (const problem of problems) console.error(problem);
            process.exitCode = 1;
            return;
        }

        const all = publishersFor(config, runner, line);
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
        if (
            isScheduledChannel(channel) &&
            channel.tag === true &&
            manifestCheck.commitSha &&
            !dryRun
        ) {
            await githubForge(config, runner).createTag(tag, manifestCheck.commitSha);
        }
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
            if (publisher.capabilities.postVerify && publisher.postVerify) {
                await publisher.postVerify(context, results);
            }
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
