import path from "node:path";
import {
    GitHubActionsWorkflow,
    fetchLatestActionPins,
    setupGitHubEnvironments,
} from "@hatsu-js/adapters-github";
import { NodeCommandRunner } from "@hatsu-js/command-runner";
import { LOCK_FILE, readLock } from "@hatsu-js/config";
import type { Command } from "@commander-js/extra-typings";
import { OptimizedSystem } from "@omni-oss/system-interface";
import { publishersFor } from "./publishers.ts";

export interface CiCommandOptions {
    readonly write?: boolean;
    readonly reviewer?: readonly string[];
    readonly preventSelfReview?: boolean;
}

function supported(adapter: string): boolean {
    return adapter === "github-actions" || adapter === "builtin/github-actions";
}

export async function runCiCommand(
    program: Command,
    action: string,
    options: CiCommandOptions,
): Promise<void> {
    const root = process.cwd();
    try {
        const lock = await readLock(path.join(root, LOCK_FILE));
        const config = lock.config;
        if (!config.ci) throw new Error("ci is not configured");
        if (!supported(config.ci.adapter)) {
            throw new Error(`unsupported ci adapter: ${config.ci.adapter}`);
        }
        if (action === "check" && options.write) {
            throw new Error("--write is only valid for ci generate");
        }

        const runner = new NodeCommandRunner();
        const publishers = publishersFor(config, runner);
        const workflow = new GitHubActionsWorkflow({ publishers });
        if (action === "check") {
            const system = await OptimizedSystem.create();
            const problems = await workflow.check(config, system.fs);
            if (problems.length > 0) {
                for (const problem of problems) {
                    console.error(`${problem.path}: ${problem.message}`);
                }
                process.exitCode = 1;
                return;
            }
            console.log("generated workflows are current");
            return;
        }
        if (action === "setup") {
            const dryRun = program.getOptionValue("dryRun") === true;
            const outcomes = await setupGitHubEnvironments(config, runner, {
                dryRun,
                reviewers: options.reviewer,
                preventSelfReview: options.preventSelfReview,
                publishers,
            });
            console.log(JSON.stringify({ dryRun, environments: outcomes }, null, 4));
            return;
        }
        if (action === "update-pins") {
            const result = await fetchLatestActionPins(runner, config.ci.actions);
            console.log(JSON.stringify(result, null, 4));
            return;
        }
        if (action !== "generate") throw new Error(`unknown ci action: ${action}`);

        const files = await workflow.generate(config);
        const dryRun = program.getOptionValue("dryRun") === true;
        if (!options.write || dryRun) {
            console.log(JSON.stringify({ dryRun: dryRun || !options.write, files }, null, 4));
            return;
        }

        const system = await OptimizedSystem.create();
        for (const file of files) {
            const target = path.join(root, file.path);
            await system.fs.createDirectory(path.dirname(target), { recursive: true });
            await system.fs.writeStringToFile(target, file.content);
        }
        console.log(`wrote ${files.length} generated files`);
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    }
}
