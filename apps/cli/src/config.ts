import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkCliffConfig, cliffConfigPath, syncCliffConfig } from "@hatsu-js/adapters-git-cliff";
import { configProblems } from "@hatsu-js/core";
import {
    LOCK_FILE,
    ConfigError,
    checkLock,
    localConfigExists,
    readLock,
    resolveConfig,
    writeLock,
} from "@hatsu-js/config";
import type { Command } from "@commander-js/extra-typings";
import { validateAdapterOptions } from "./validate-options.ts";

export interface ConfigCommandOptions {
    readonly out?: string;
    readonly local?: boolean;
}

function fail(message: string): void {
    console.error(message);
    process.exitCode = 1;
}

export async function runConfigCommand(
    program: Command,
    action: string,
    options: ConfigCommandOptions,
): Promise<void> {
    const root = process.cwd();
    const lockFile = path.join(root, LOCK_FILE);

    try {
        if (action === "validate") {
            const lock = await readLock(lockFile);
            const problems = [
                ...configProblems(lock.config),
                ...validateAdapterOptions(lock.config),
            ];
            if (problems.length > 0) {
                for (const problem of problems) console.error(problem);
                process.exitCode = 1;
                return;
            }
            console.log(`lock is valid: ${path.relative(root, lockFile)}`);
            return;
        }

        if (action === "check") {
            if (await localConfigExists(root)) {
                fail("hatsu.config.local.ts is present; CI must not depend on a local override");
                return;
            }
            const result = await resolveConfig({ root, env: process.env });
            if (result.problems.length > 0) {
                for (const problem of result.problems) console.error(problem);
                process.exitCode = 1;
                return;
            }
            const problems = await checkLock(result, lockFile);
            if (problems.length > 0) {
                for (const problem of problems) console.error(problem);
                process.exitCode = 1;
                return;
            }
            const adapter = result.lock!.config.engine.adapter;
            if (adapter === "git-cliff" || adapter === "builtin/git-cliff") {
                const target = path.resolve(root, cliffConfigPath(result.lock!.config));
                let content: string | null = null;
                try {
                    content = await readFile(target, "utf8");
                } catch {
                    content = null;
                }
                const shouldCheck =
                    result.lock!.config.commits !== undefined ||
                    (content !== null && content.includes("# @@hatsu-managed:begin"));
                if (shouldCheck) {
                    const syncProblems =
                        content === null
                            ? [
                                  `${path.relative(root, target)} is missing; run \`hatsu config sync\``,
                              ]
                            : checkCliffConfig(content, result.lock!.config).map(
                                  (problem) => `${path.relative(root, target)}: ${problem}`,
                              );
                    if (syncProblems.length > 0) {
                        for (const problem of syncProblems) console.error(problem);
                        process.exitCode = 1;
                        return;
                    }
                }
            }
            console.log("lock is up to date");
            return;
        }

        if (action === "sync") {
            const lock = await readLock(lockFile);
            const adapter = lock.config.engine.adapter;
            if (adapter !== "git-cliff" && adapter !== "builtin/git-cliff") {
                console.log(`no managed external config for engine ${adapter}`);
                return;
            }
            const target = path.resolve(root, cliffConfigPath(lock.config));
            let existing = "";
            try {
                existing = await readFile(target, "utf8");
            } catch {
                existing = "";
            }
            const updated = syncCliffConfig(existing, lock.config);
            if (program.getOptionValue("dryRun") === true) {
                console.log(updated);
                return;
            }
            await writeFile(target, updated, "utf8");
            console.log(`synced ${path.relative(root, target)}`);
            return;
        }

        if (action === "resolve") {
            if (options.local && !options.out) {
                fail(
                    "--local requires --out; local overrides are never written to the committed lock",
                );
                return;
            }
            const result = await resolveConfig({ root, env: process.env, local: options.local });
            const adapterProblems = result.lock ? validateAdapterOptions(result.lock.config) : [];
            const allProblems = [...result.problems, ...adapterProblems];
            if (allProblems.length > 0) {
                for (const problem of allProblems) console.error(problem);
                process.exitCode = 1;
                return;
            }
            if (program.getOptionValue("dryRun") === true) {
                console.log(JSON.stringify(result.lock, null, 4));
                return;
            }
            const out = path.resolve(root, options.out ?? LOCK_FILE);
            await writeLock(result.lock!, out);
            console.log(`wrote ${path.relative(root, out)}`);
            return;
        }

        fail(`unknown config action: ${action}`);
    } catch (error) {
        fail(error instanceof ConfigError ? error.message : String(error));
    }
}
