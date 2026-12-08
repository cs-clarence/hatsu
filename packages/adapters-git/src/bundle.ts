import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Bundle, BundleFile } from "@hatsu-js/core";
import type { CommandRunner } from "@hatsu-js/plugin-api";

export class BundleError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "BundleError";
    }
}

interface RawChange {
    oldMode: string;
    mode: string;
    status: string;
    path: string;
}

function parseRawChanges(output: string): RawChange[] {
    const changes: RawChange[] = [];
    for (const line of output.split("\n")) {
        if (!line.startsWith(":")) continue;
        const [meta = "", ...pathParts] = line.slice(1).split("\t");
        const [oldMode = "", mode = "", , , status = ""] = meta.split(" ");
        const filePath = pathParts.at(-1);
        if (filePath) changes.push({ oldMode, mode, status, path: filePath });
    }
    return changes;
}

function changedLines(output: string): string[] {
    return output
        .split("\n")
        .filter(
            (line) =>
                (line.startsWith("+") || line.startsWith("-")) &&
                !line.startsWith("+++") &&
                !line.startsWith("---"),
        )
        .map((line) => line.slice(1));
}

function statusOf(raw: string): BundleFile["status"] {
    switch (raw[0]) {
        case "A":
            return "added";
        case "D":
            return "deleted";
        case "R":
            return "renamed";
        default:
            return "modified";
    }
}

/**
 * Inspect a git bundle in a temporary bare repository: one ref, one commit, its parent, message,
 * changed paths, modes, and changed lines. It never checks the bundle out.
 */
export class BundleInspector {
    private readonly runner: CommandRunner;

    constructor(runner: CommandRunner) {
        this.runner = runner;
    }

    async inspect(bundleFile: string, baseSha: string): Promise<Bundle> {
        const temp = await mkdtemp(path.join(os.tmpdir(), "hatsu-bundle-"));
        const bundlePath = path.resolve(bundleFile);
        const git = (args: readonly string[]) => this.runner.run(["git", ...args]);
        try {
            const init = await git(["init", temp]);
            if (init.code !== 0) throw new BundleError(`cannot create temp repo: ${init.stderr}`);

            const heads = await git(["bundle", "list-heads", bundlePath]);
            if (heads.code !== 0) throw new BundleError(`cannot read bundle: ${heads.stderr}`);
            const headLines = heads.stdout.split("\n").filter(Boolean);
            if (headLines.length !== 1) {
                throw new BundleError(`bundle must contain one ref, found ${headLines.length}`);
            }
            const [headSha = "", ref = ""] = headLines[0]!.split(/\s+/, 2);

            const unbundle = await git(["-C", temp, "bundle", "unbundle", bundlePath]);
            if (unbundle.code !== 0) {
                throw new BundleError(`cannot unbundle: ${unbundle.stderr}`);
            }

            const shown = await git(["-C", temp, "show", "-s", "--format=%H%n%P%n%T%n%B", headSha]);
            if (shown.code !== 0) throw new BundleError(`cannot read commit: ${shown.stderr}`);
            const [hash = "", parents = "", , ...message] = shown.stdout.split("\n");

            const raw = await git([
                "-C",
                temp,
                "diff",
                "--raw",
                "--full-index",
                `${baseSha}..${headSha}`,
            ]);
            if (raw.code !== 0) throw new BundleError(`cannot diff bundle: ${raw.stderr}`);

            const files: BundleFile[] = [];
            for (const change of parseRawChanges(raw.stdout)) {
                const diff = await git([
                    "-C",
                    temp,
                    "diff",
                    "-U0",
                    `${baseSha}..${headSha}`,
                    "--",
                    change.path,
                ]);
                if (diff.code !== 0)
                    throw new BundleError(`cannot diff ${change.path}: ${diff.stderr}`);
                files.push({
                    path: change.path,
                    status: statusOf(change.status),
                    mode: change.mode,
                    oldMode: change.oldMode,
                    lines: changedLines(diff.stdout),
                });
            }

            return {
                ref,
                commit: {
                    hash: hash.trim(),
                    parents: parents.split(" ").filter(Boolean),
                    message: message.join("\n").trimEnd(),
                    files,
                },
            };
        } finally {
            await rm(temp, { recursive: true, force: true });
        }
    }
}
