import { readFile } from "node:fs/promises";
import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { commitProblems, type Problems } from "@hatsu-js/core";
import type { Commits } from "@hatsu-js/schema";

export interface CommitVerifyOptions {
    readonly range?: string;
    readonly message?: string;
}

async function loadCommitsConfig(root: string): Promise<Commits | undefined> {
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        return lock.config.commits;
    } catch {
        return undefined;
    }
}

export function verifyCommitMessage(message: string, commits?: Commits): Problems {
    return commitProblems(message, commits);
}

export async function verifyCommitFile(file: string, commits?: Commits): Promise<Problems> {
    const content = await readFile(file, "utf8");
    return commitProblems(content, commits);
}

export async function verifyCommitRange(
    range: string,
    root: string,
    commits?: Commits,
): Promise<Problems> {
    const runner = new NodeCommandRunner();
    const result = await runner.run(["git", "log", "--no-merges", "--format=%B%x00", range], {
        cwd: root,
    });
    if (result.code !== 0) {
        return [`git log failed: ${result.stderr.trim()}`];
    }
    return result.stdout
        .split("\0")
        .map((message) => message.trim())
        .filter(Boolean)
        .flatMap((message) => commitProblems(message, commits));
}

export async function runCommitVerifyCommand(
    file: string | undefined,
    options: CommitVerifyOptions,
): Promise<void> {
    const root = process.cwd();
    try {
        if (!file && !options.range && options.message === undefined) {
            console.error(
                "usage: hatsu commit verify <message-file> | --message <text> | --range <rev>",
            );
            process.exitCode = 2;
            return;
        }
        const commits = await loadCommitsConfig(root);
        const problems =
            options.message !== undefined
                ? verifyCommitMessage(options.message, commits)
                : options.range
                  ? await verifyCommitRange(options.range, root, commits)
                  : await verifyCommitFile(path.resolve(root, file!), commits);

        for (const problem of problems) console.error(problem);
        if (problems.length > 0) process.exitCode = 1;
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
