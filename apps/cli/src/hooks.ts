import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import { removeManagedBlock, syncManagedBlock } from "@hatsu-js/core";
import type { Command } from "@commander-js/extra-typings";

export interface HooksInstallOptions {
    readonly command?: string;
}

const SECTION = "commit-msg";
const MANAGED_COMMAND = "hatsu hooks install";

async function baseBranch(root: string): Promise<string> {
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        return lock.config.repository.baseBranch;
    } catch {
        return "main";
    }
}

export function renderCommitMsgHookBody(branch: string, command?: string): string {
    const resolve = command
        ? `HATSU_CMD=${JSON.stringify(command)}`
        : `if command -v hatsu >/dev/null 2>&1; then
    HATSU_CMD="hatsu"
elif [ -x "$root/node_modules/.bin/hatsu" ]; then
    HATSU_CMD="$root/node_modules/.bin/hatsu"
else
    echo "hatsu not found on PATH or in node_modules/.bin; run with --command or install hatsu" >&2
    exit 1
fi`;

    return `root=$(git rev-parse --show-toplevel)
${resolve}
if git rev-parse --verify HEAD >/dev/null 2>&1 && git rev-parse --verify "origin/${branch}" >/dev/null 2>&1; then
    eval "$HATSU_CMD commit verify --range origin/${branch}..HEAD"
fi
eval "$HATSU_CMD commit verify \\"$1\\""`;
}

async function resolveHooksDir(root: string): Promise<string> {
    const runner = new NodeCommandRunner();
    const hooksPath = await runner.run(["git", "config", "--get", "core.hooksPath"], { cwd: root });
    if (hooksPath.code === 0) {
        const configured = hooksPath.stdout.trim();
        if (/husky|lefthook|pre-commit/i.test(configured)) {
            console.error(
                `warning: core.hooksPath is set to "${configured}"; consider calling \`hatsu commit verify "$1"\` from your hook manager instead`,
            );
        }
    }
    const result = await runner.run(["git", "rev-parse", "--git-path", "hooks"], { cwd: root });
    if (result.code !== 0) {
        throw new Error(`cannot locate git hooks directory: ${result.stderr.trim()}`);
    }
    return path.resolve(root, result.stdout.trim());
}

function isEmptyShellHook(content: string): boolean {
    const meaningful = content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith("#") && line !== "set -e");
    return meaningful.length === 0;
}

export async function runHooksInstallCommand(
    program: Command,
    options: HooksInstallOptions,
): Promise<void> {
    const root = process.cwd();
    const dryRun = program.getOptionValue("dryRun") === true;
    try {
        const hooksDir = await resolveHooksDir(root);
        const hookFile = path.join(hooksDir, "commit-msg");
        const branch = await baseBranch(root);
        const body = renderCommitMsgHookBody(branch, options.command);

        let existing = "";
        try {
            existing = await readFile(hookFile, "utf8");
        } catch {
            existing = "#!/bin/sh\nset -e\n";
        }

        const updated = syncManagedBlock(existing, SECTION, MANAGED_COMMAND, body);
        if (dryRun) {
            console.log(updated);
            return;
        }

        await mkdir(hooksDir, { recursive: true });
        await writeFile(hookFile, updated, "utf8");
        await chmod(hookFile, 0o755);
        console.log(`installed ${path.relative(root, hookFile)}`);
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}

export async function runHooksUninstallCommand(program: Command): Promise<void> {
    const root = process.cwd();
    const dryRun = program.getOptionValue("dryRun") === true;
    try {
        const hooksDir = await resolveHooksDir(root);
        const hookFile = path.join(hooksDir, "commit-msg");

        let existing: string;
        try {
            existing = await readFile(hookFile, "utf8");
        } catch {
            console.log("no commit-msg hook installed");
            return;
        }

        const { content, removed } = removeManagedBlock(existing, SECTION);
        if (!removed) {
            console.log("no Hatsu-managed block found in commit-msg");
            return;
        }

        if (dryRun) {
            console.log(isEmptyShellHook(content) ? `would remove ${hookFile}` : content);
            return;
        }

        if (isEmptyShellHook(content)) {
            await rm(hookFile, { force: true });
            console.log(`removed ${path.relative(root, hookFile)}`);
        } else {
            await writeFile(hookFile, content, "utf8");
            console.log(`updated ${path.relative(root, hookFile)}`);
        }
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
