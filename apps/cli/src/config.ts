import path from "node:path";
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
            const problems = configProblems(lock.config);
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
            console.log("lock is up to date");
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
            if (result.problems.length > 0) {
                for (const problem of result.problems) console.error(problem);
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
