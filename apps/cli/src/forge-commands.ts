import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { ciVerdict } from "@hatsu-js/core";
import type { Command } from "@commander-js/extra-typings";
import { readEnvelope } from "./envelope.ts";
import { branchName, githubForge, tagName } from "./github.ts";
import { driverNames } from "./lines.ts";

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
            await forge.pushRef(envelope.head, `refs/heads/${branch}`);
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
        const title = (lock.config.releasePr?.prTitle ?? "chore(release): v{{version}}").replaceAll(
            "{{version}}",
            envelope.version,
        );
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
        const tag = tagName(lock.config, line, options.version);
        const result = await forge.createTag(tag, options.sha, {
            dryRun: program.getOptionValue("dryRun") === true,
        });
        console.log(`${tag}: ${result}`);
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
