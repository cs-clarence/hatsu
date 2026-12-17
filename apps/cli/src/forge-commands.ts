import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { Git } from "@hatsu-js/adapters-git";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { ciVerdict, syncPlan, versionOfTag } from "@hatsu-js/core";
import type { ReleaseConfig } from "@hatsu-js/schema";
import type { Command } from "@commander-js/extra-typings";
import { readEnvelope } from "./envelope.ts";
import {
    branchName,
    followerTagNames,
    githubForge,
    prTitle,
    releaseInfo,
    tagName,
} from "./github.ts";
import { driverNames, lineTags } from "./lines.ts";

export interface PushOptions {
    readonly bundle: string;
    readonly envelope: string;
}

export interface PrOpenOptions {
    readonly envelope: string;
    readonly body: string;
}

export interface TagWaitOptions {
    readonly sha: string;
    readonly timeout?: string;
}

export interface TagCreateOptions {
    readonly version: string;
    readonly sha: string;
    readonly line?: string;
}

function sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function runPushCommand(program: Command, options: PushOptions): Promise<void> {
    try {
        const lock = await readLock(path.join(process.cwd(), LOCK_FILE));
        const envelope = await readEnvelope(options.envelope);
        const branch = branchName(lock.config, envelope.line, envelope.version);
        if (program.getOptionValue("dryRun") === true) {
            console.log(JSON.stringify({ branch, head: envelope.head, dryRun: true }, null, 4));
            return;
        }

        const runner = new NodeCommandRunner();
        const temp = await mkdtemp(path.join(os.tmpdir(), "hatsu-push-"));
        try {
            const init = await runner.run(["git", "init", temp]);
            if (init.code !== 0) throw new Error(`git init failed: ${init.stderr}`);
            const unbundle = await runner.run([
                "git",
                "-C",
                temp,
                "bundle",
                "unbundle",
                path.resolve(options.bundle),
            ]);
            if (unbundle.code !== 0) throw new Error(`cannot unbundle: ${unbundle.stderr}`);
            const forge = githubForge(lock.config, runner, temp);
            await forge.pushRef(envelope.head, `refs/heads/${branch}`, { force: true });
        } finally {
            await rm(temp, { recursive: true, force: true });
        }
        console.log(`pushed ${branch}`);
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}

export async function runPrOpenCommand(program: Command, options: PrOpenOptions): Promise<void> {
    try {
        const lock = await readLock(path.join(process.cwd(), LOCK_FILE));
        const envelope = await readEnvelope(options.envelope);
        const forge = githubForge(lock.config, new NodeCommandRunner());
        const branch = branchName(lock.config, envelope.line, envelope.version);
        const title = prTitle(lock.config, envelope.line, envelope.version);
        const body = await readFile(options.body, "utf8");
        const pull = await forge.openPull(
            { branch, base: lock.config.repository.baseBranch, title, body },
            { dryRun: program.getOptionValue("dryRun") === true },
        );
        console.log(JSON.stringify(pull, null, 4));
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}

export async function runTagWaitCommand(program: Command, options: TagWaitOptions): Promise<void> {
    try {
        const lock = await readLock(path.join(process.cwd(), LOCK_FILE));
        const forge = githubForge(lock.config, new NodeCommandRunner());
        const required = lock.config.tagging?.requiredChecks ?? [];
        const timeout =
            Number(options.timeout ?? lock.config.tagging?.wait?.timeoutSeconds ?? 3600) * 1000;
        const interval = (lock.config.tagging?.wait?.intervalSeconds ?? 30) * 1000;
        const deadline = Date.now() + timeout;
        const dryRun = program.getOptionValue("dryRun") === true;

        for (;;) {
            const verdict = ciVerdict(await forge.checks(options.sha), required);
            if (verdict === "passed") break;
            if (verdict === "failed") {
                throw new Error(`required checks failed on ${options.sha}`);
            }
            if (dryRun || Date.now() >= deadline) {
                throw new Error(`required checks did not pass before timeout`);
            }
            await sleep(interval);
        }
        console.log(`checks passed on ${options.sha}`);
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}

export async function runTagCreateCommand(
    program: Command,
    options: TagCreateOptions,
): Promise<void> {
    try {
        const lock = await readLock(path.join(process.cwd(), LOCK_FILE));
        const drivers = driverNames(lock.config);
        const line = options.line ?? (drivers.length === 1 ? drivers[0]! : undefined);
        if (!line)
            throw new Error(
                `cannot choose a line; specify --line (drivers: ${drivers.join(", ")})`,
            );
        const forge = githubForge(lock.config, new NodeCommandRunner());
        const required = lock.config.tagging?.requiredChecks ?? [];
        if (required.length > 0) {
            const verdict = ciVerdict(await forge.checks(options.sha), required);
            if (verdict !== "passed") {
                throw new Error(`required checks are ${verdict} on ${options.sha}`);
            }
        }
        const dryRun = program.getOptionValue("dryRun") === true;
        const tag = tagName(lock.config, line, options.version);
        for (const follower of followerTagNames(lock.config, line, options.version)) {
            const followerResult = await forge.createTag(follower.tag, options.sha, { dryRun });
            console.log(`${follower.tag}: ${followerResult}`);
        }
        const result = await forge.createTag(tag, options.sha, { dryRun });
        console.log(`${tag}: ${result}`);
        await dispatchPublish(forge, lock.config, tag, options.version, line, dryRun);
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}

export async function runPrSyncCommand(program: Command): Promise<void> {
    try {
        const lock = await readLock(path.join(process.cwd(), LOCK_FILE));
        const runner = new NodeCommandRunner();
        const forge = githubForge(lock.config, runner);
        const git = new Git(runner);
        const dryRun = program.getOptionValue("dryRun") === true;

        const pulls = await forge.pullRequests({ state: "open" });
        const markers = await forge.markers("sync-retry/");
        const tags = (await git.tags())
            .map((tag) => versionOfTag(tag))
            .filter((version): version is string => version !== null);
        let currentBaseSha: string;
        try {
            currentBaseSha = await git.revParse(`origin/${lock.config.repository.baseBranch}`);
        } catch {
            currentBaseSha = await git.revParse(lock.config.repository.baseBranch);
        }

        const pullFacts = pulls.flatMap((pull) => {
            const info = releaseInfo(lock.config, pull.branch);
            return info
                ? [
                      {
                          id: pull.id,
                          branch: pull.branch,
                          version: info.version,
                          baseSha: pull.baseSha,
                      },
                  ]
                : [];
        });
        const markerFacts = markers.map((marker) => ({
            name: marker.name,
            version: marker.name.slice("sync-retry/".length),
            commit: marker.commit,
            pullId: marker.pullId,
        }));
        const allPulls = await forge.pullRequests({ state: "all" });
        const untaggedMergedVersions = allPulls
            .filter((pull) => pull.state === "merged")
            .flatMap((pull) => {
                const info = releaseInfo(lock.config, pull.branch);
                if (!info || tags.includes(info.version)) return [];
                return [info.version];
            });
        const actions = syncPlan({
            pulls: pullFacts,
            markers: markerFacts,
            tags,
            currentBaseSha,
            autoOpen: lock.config.releasePr?.sync?.autoOpen ?? false,
            untaggedMergedVersions,
        });

        const maxAttempts = lock.config.releasePr?.sync?.maxAttempts ?? 5;
        const attempts = (branch: string) =>
            allPulls.filter(
                (pull) =>
                    pull.branch === branch &&
                    pull.state === "closed" &&
                    pull.baseSha === currentBaseSha,
            ).length;
        const blocked = new Map(
            pulls
                .filter(
                    (pull) =>
                        pull.baseSha !== currentBaseSha && attempts(pull.branch) >= maxAttempts,
                )
                .map((pull) => [pull.id, attempts(pull.branch)] as const),
        );

        const workflow = lock.config.ci?.workflows?.releasePr;
        for (const action of actions) {
            if (action.pullId && blocked.has(action.pullId)) {
                console.error(
                    `${action.pullId}: ${blocked.get(action.pullId)} sync attempts reached maxAttempts ${maxAttempts}`,
                );
                process.exitCode = 1;
                continue;
            }
            if (action.action === "dispatch") {
                if (!workflow) throw new Error("ci.workflows.releasePr is required for PR sync");
                await forge.dispatch(
                    workflow.split("/").at(-1)!,
                    lock.config.repository.baseBranch,
                    { mode: "auto" },
                    { dryRun },
                );
                continue;
            }
            if (action.action === "skip") {
                console.log(`skip ${action.pullId ?? action.markerName}: ${action.reason}`);
                continue;
            }
            if (action.action === "close") {
                const pull = pulls.find((entry) => entry.id === action.pullId);
                const retry = actions.find(
                    (candidate) =>
                        candidate.action === "redispatch" &&
                        candidate.pullId === action.pullId &&
                        candidate.markerName,
                );
                if (pull && retry?.markerName) {
                    await forge.writeMarker(pull.id, retry.markerName, pull.headSha, { dryRun });
                }
                await forge.closePull(action.pullId!, action.reason, { dryRun });
                continue;
            }
            if (action.action === "delete") {
                const pull = pulls.find((entry) => entry.id === action.pullId);
                if (pull) await forge.deleteRef(`refs/heads/${pull.branch}`, { dryRun });
                continue;
            }
            if (action.action === "drop-marker") {
                const marker = markers.find((entry) => entry.name === action.markerName);
                if (marker?.pullId) {
                    await forge.deleteMarker(marker.pullId, marker.name, { dryRun });
                }
                continue;
            }
            if (action.action === "redispatch") {
                const pull = pulls.find((entry) => entry.id === action.pullId);
                const info = pull ? releaseInfo(lock.config, pull.branch) : null;
                const line = info?.line ?? driverNames(lock.config)[0];
                const version = info?.version ?? action.markerName?.split("/").at(-1);
                if (!line || !version) {
                    console.error(
                        `cannot resolve line/version for ${action.markerName ?? action.pullId}`,
                    );
                    process.exitCode = 1;
                    continue;
                }
                const alreadyMarked = actions.some(
                    (candidate) =>
                        candidate.action === "close" && candidate.pullId === action.pullId,
                );
                if (pull && action.markerName && !alreadyMarked) {
                    await forge.writeMarker(pull.id, action.markerName, pull.headSha, { dryRun });
                }
                if (!workflow) throw new Error("ci.workflows.releasePr is required for PR sync");
                await forge.dispatch(
                    workflow.split("/").at(-1)!,
                    lock.config.repository.baseBranch,
                    { line, version, mode: "explicit", base: currentBaseSha },
                    { dryRun },
                );
            }
        }
        console.log(JSON.stringify(actions, null, 4));
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}

async function dispatchPublish(
    forge: Pick<ReturnType<typeof githubForge>, "dispatch">,
    config: Parameters<typeof githubForge>[0],
    tag: string,
    version: string,
    line: string,
    dryRun: boolean,
): Promise<void> {
    const workflow = config.ci?.workflows?.publish;
    if (!workflow) return;
    await forge.dispatch(workflow.split("/").at(-1)!, tag, { tag, version, line }, { dryRun });
}

export interface TagReconcileDeps {
    readonly config: ReleaseConfig;
    readonly forge: Pick<
        ReturnType<typeof githubForge>,
        "pullRequests" | "checks" | "createTag" | "dispatch"
    >;
    readonly git: Pick<Git, "tags">;
    readonly dryRun: boolean;
    readonly wait?: boolean;
    readonly now?: () => number;
    readonly sleep?: (milliseconds: number) => Promise<void>;
    readonly log?: (message: string) => void;
    readonly error?: (message: string) => void;
}

export async function reconcileTags(deps: TagReconcileDeps): Promise<boolean> {
    const {
        config,
        forge,
        git,
        dryRun,
        wait = false,
        now = Date.now,
        sleep: pause = sleep,
        log = console.log,
        error = console.error,
    } = deps;
    const tags = [...(await git.tags())];
    const required = config.tagging?.requiredChecks ?? [];
    const timeout = (config.tagging?.wait?.timeoutSeconds ?? 3600) * 1000;
    const interval = (config.tagging?.wait?.intervalSeconds ?? 30) * 1000;
    const pulls = await forge.pullRequests({ state: "merged" });
    let failed = false;

    for (const pull of pulls) {
        const info = releaseInfo(config, pull.branch);
        if (!info) continue;
        const driver = config.versioning.groups[info.line];
        if (!driver || driver.role !== "driver") continue;
        const driverTagged = lineTags(driver, tags, info.line).some(
            (entry) => entry.version === info.version,
        );
        const followers = followerTagNames(config, info.line, info.version);
        const missingFollowers = followers.filter((entry) => !tags.includes(entry.tag));
        if (driverTagged && missingFollowers.length === 0) continue;
        const sha = pull.mergeSha ?? pull.headSha;
        if (!sha) {
            error(`${pull.branch}: merged PR has no commit SHA`);
            failed = true;
            continue;
        }
        let verdict = ciVerdict(await forge.checks(sha), required);
        if (verdict === "pending" && wait && !dryRun) {
            const deadline = now() + timeout;
            while (verdict === "pending" && now() < deadline) {
                await pause(interval);
                verdict = ciVerdict(await forge.checks(sha), required);
            }
        }
        if (verdict !== "passed") {
            if (dryRun) {
                log(`${pull.branch}: checks are ${verdict}`);
            } else if (verdict === "failed") {
                error(`${pull.branch}: required checks failed on ${sha}`);
                failed = true;
            } else if (wait) {
                error(`${pull.branch}: required checks did not pass before timeout on ${sha}`);
                failed = true;
            } else {
                log(`${pull.branch}: checks are ${verdict}`);
            }
            continue;
        }
        const tag = tagName(config, info.line, info.version);
        if (driverTagged) {
            await forge.createTag(tag, sha, { dryRun });
        }
        for (const follower of followers) {
            const result = await forge.createTag(follower.tag, sha, { dryRun });
            if (!tags.includes(follower.tag)) {
                log(`${follower.tag}: ${result}`);
                tags.push(follower.tag);
            }
        }
        if (!driverTagged) {
            const result = await forge.createTag(tag, sha, { dryRun });
            log(`${tag}: ${result}`);
            if (!tags.includes(tag)) tags.push(tag);
            await dispatchPublish(forge, config, tag, info.version, info.line, dryRun);
        }
    }

    return !failed;
}

export async function runTagReconcileCommand(
    program: Command,
    options: { readonly wait?: boolean } = {},
): Promise<void> {
    try {
        const lock = await readLock(path.join(process.cwd(), LOCK_FILE));
        const runner = new NodeCommandRunner();
        const ok = await reconcileTags({
            config: lock.config,
            forge: githubForge(lock.config, runner),
            git: new Git(runner),
            dryRun: program.getOptionValue("dryRun") === true,
            wait: options.wait,
        });
        if (!ok) process.exitCode = 1;
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
