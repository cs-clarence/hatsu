export * from "./bundle.ts";

import type { CommandRunner } from "@hatsu-js/plugin-api";
import type {
    ChangedFile,
    CommitObject,
    EffectOptions,
    Git as GitPort,
} from "@hatsu-js/plugin-api";

export class GitError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "GitError";
    }
}

/** Local git plumbing through the CommandRunner port. */
export class Git implements GitPort {
    private readonly runner: CommandRunner;

    constructor(runner: CommandRunner) {
        this.runner = runner;
    }

    private async git(args: readonly string[]): Promise<string> {
        const result = await this.runner.run(["git", ...args]);
        if (result.code !== 0) {
            const detail = result.stderr.trim() || result.stdout.trim();
            throw new GitError(`git ${args.join(" ")} failed (${result.code}): ${detail}`);
        }
        return result.stdout;
    }

    async head(): Promise<string> {
        return (await this.git(["rev-parse", "HEAD"])).trim();
    }

    async revParse(ref: string): Promise<string> {
        return (await this.git(["rev-parse", ref])).trim();
    }

    async isAncestor(commit: string, ref: string): Promise<boolean> {
        const result = await this.runner.run(["git", "merge-base", "--is-ancestor", commit, ref]);
        if (result.code === 0) return true;
        if (result.code === 1) return false;
        throw new GitError(`git merge-base failed (${result.code}): ${result.stderr.trim()}`);
    }

    async tags(): Promise<string[]> {
        return (await this.git(["tag", "--list"]))
            .split("\n")
            .map((tag) => tag.trim())
            .filter(Boolean);
    }

    async commit(
        message: string,
        paths: readonly string[],
        options: EffectOptions = {},
    ): Promise<string> {
        if (options.dryRun) throw new GitError("commit is not available in dry-run");
        await this.git(["add", "--", ...paths]);
        await this.git(["commit", "-m", message]);
        return this.head();
    }

    async bundle(ref: string, out: string, options: EffectOptions = {}): Promise<void> {
        if (options.dryRun) throw new GitError("bundle is not available in dry-run");
        await this.git(["bundle", "create", out, ref]);
    }

    async readCommit(ref: string): Promise<CommitObject> {
        const output = await this.git(["show", "-s", "--format=%H%n%P%n%T%n%B", ref]);
        const [hash = "", parents = "", tree = "", ...message] = output.split("\n");
        return {
            hash: hash.trim(),
            parents: parents.split(" ").filter(Boolean),
            tree: tree.trim(),
            message: message.join("\n").trimEnd(),
        };
    }

    async changes(base: string, head: string): Promise<ChangedFile[]> {
        const output = await this.git(["diff", "--name-status", `${base}..${head}`]);
        const changes: ChangedFile[] = [];
        for (const line of output.split("\n")) {
            if (!line.trim()) continue;
            const [status = "", ...paths] = line.split("\t");
            const code = status[0];
            if (code === "R" || code === "C") {
                const path = paths.at(-1);
                if (path) changes.push({ path, status: "renamed" });
            } else if (code === "A" && paths[0]) {
                changes.push({ path: paths[0], status: "added" });
            } else if (code === "D" && paths[0]) {
                changes.push({ path: paths[0], status: "removed" });
            } else if (paths[0]) {
                changes.push({ path: paths[0], status: "modified" });
            }
        }
        return changes;
    }

    async commitCount(base: string | null, head: string): Promise<number> {
        const range = base ? `${base}..${head}` : head;
        const output = await this.git(["rev-list", "--count", range]);
        const count = Number.parseInt(output.trim(), 10);
        return Number.isNaN(count) ? 0 : count;
    }
}
